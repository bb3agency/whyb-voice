"""Is everything our calls need in place: each step of an engine's set-up, and what is missing.

The set-up page (`engine_setup_routes`) and the healer read it (`healer/board`). Every step names
the keys and settings it is made of, so the page draws the controls that finish it.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Final, Literal

from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.config import OWN_KEY_ENGINES, EngineName, Settings

from apps.api.agents.hosted_voices import offered_hosted_voices
from apps.api.agents.llm_models import (
    NO_ATTESTED_PRICE_REASON,
    NO_CREDENTIAL_REASON,
    unofferable_reason,
)
from apps.api.agents.own_model import OWN_MODEL_PROVIDER, own_model_label
from apps.api.billing.engine_minutes import (
    ATTESTED_MINUTE_ENGINES,
    CARRIER_RATE_KEY,
    attested_minute_prices,
    clear_rate_key,
)
from apps.api.core.settings import get_settings, is_public_callback_base
from apps.api.engine import engine_named, on_engine
from apps.api.engine.own_stack import missing_own_keys
from apps.api.ops.model_pricing import in_call_permitted_providers
from apps.api.retrieval.embedding import embedding_leg, embedding_price_is_billable

#: An operator's name for each engine. Never on a client's screen (D-679).
ENGINE_LABELS: Final[dict[str, str]] = {"pipecat": "Our own call loop"} | {"fake": "Test engine"}

CheckCode = Literal[
    "engine_key",
    "own_keys",
    "speech_data_use",
    "language_model",
    "carrier",
    "stream_address",
    "callback_address",
    "meaning_search",
    "price",
    "voices",
]
#: A check whose fix is more than keys and settings, with a panel of its own on the set-up page.
CheckPanel = Literal["data_use", "meaning_search", "model_price", "price", "voices"]


@dataclass(frozen=True, slots=True)
class Check:
    """One thing the engine cannot carry calls without, and everything that fixes it."""

    code: CheckCode
    label: str
    ok: bool
    #: What is missing, in plain words; None when it is there.
    missing: str | None = None
    #: The stored keys and the settings this step is made of, by field name, in the order an
    #: operator fills them in.
    credentials: tuple[str, ...] = ()
    settings: tuple[str, ...] = ()
    panel: CheckPanel | None = None
    #: The model a `model_price` panel prices.
    model: str | None = None
    #: The phone carrier needs our answer address pasted into its own console.
    gives_address: bool = False
    #: Worth doing and never in the way: the engine runs calls without it.
    optional: bool = False


@dataclass(frozen=True, slots=True)
class EngineReadiness:
    engine: EngineName
    label: str
    checks: tuple[Check, ...]

    @property
    def ready(self) -> bool:
        return all(check.ok or check.optional for check in self.checks)


_CARRIER_FIELDS: Final[dict[str, tuple[str, ...]]] = {
    "plivo": ("plivo_auth_id", "plivo_auth_token"),
    "exotel": ("exotel_account_sid", "exotel_api_key", "exotel_api_token", "exotel_flow_id"),
}
#: Settings an operator reads by a plain name on this screen.
_FIELD_WORDS: Final[dict[str, str]] = {
    "sarvam_voice_api_key": "the Sarvam key",
    "gemini_api_key": "the Gemini key",
    "cartesia_api_key": "the Cartesia key",
    "gnani_api_key": "the Gnani key",
    "plivo_speech_auth_token": "the Plivo speech token",
    "plivo_auth_id": "the Plivo account id",
    "plivo_auth_token": "the Plivo token",
    "exotel_account_sid": "the Exotel account id",
    "exotel_api_key": "the Exotel key",
    "exotel_api_token": "the Exotel token",
    "exotel_flow_id": "the Exotel answering flow",
    "voice_worker_stream_url": "the call loop's address",
    "voice_worker_api_token": "the call loop's shared secret",
    "voice_worker_service_host": "the call loop's Pipecat Cloud name",
    "pipecat_cloud_private_key": "the Pipecat Cloud private key",
}


def loop_fields(cfg: Settings) -> tuple[str, ...]:
    """What the loop cannot take a call without, where the console says it runs.

    Not Pipecat Cloud's private key: calls run without it, and only the capacity and the ops
    panel go unread, which `pipecat_cloud_key_missing` reports on its own (DEPLOYMENT.md §4f)."""
    if cfg.voice_worker_runs_on == "pipecat_cloud":
        return ("voice_worker_stream_url", "voice_worker_api_token", "voice_worker_service_host")
    return ("voice_worker_stream_url", "voice_worker_api_token")


def _unset(cfg: Settings, fields: Sequence[str]) -> list[str]:
    return [name for name in fields if not str(getattr(cfg, name) or "").strip()]


def _named(fields: Sequence[str]) -> str | None:
    words = [_FIELD_WORDS.get(name, name) for name in fields]
    if not words:
        return None
    if len(words) == 1:
        return f"Missing {words[0]}."
    return f"Missing {', '.join(words[:-1])} and {words[-1]}."


#: What each carrier's step is made of. The carrier itself is chosen first.
_CARRIER_STEP: Final[dict[str, tuple[tuple[str, ...], tuple[str, ...]]]] = {
    "plivo": (
        ("plivo_auth_token",),
        (
            "carrier",
            "plivo_auth_id",
            "plivo_balance_currency",
            "plivo_charge_currency",
            "plivo_rent_currency",
            "plivo_inr_per_usd",
            "plivo_tax_pct",
            "plivo_balance_warning",
            "plivo_balance_critical",
            "carrier_charge_tolerance_pct",
        ),
    ),
    "exotel": (
        ("exotel_api_key", "exotel_api_token"),
        (
            "carrier",
            "exotel_account_sid",
            "exotel_api_host",
            "exotel_flow_id",
            "exotel_flow_transfers",
        ),
    ),
}


def gives_address(cfg: Settings, engine: EngineName) -> bool:
    """Must an operator paste our answer address into the carrier's console? Plivo is told it
    through its API; Exotel's answering flow is made by hand (`runbooks/carriers.md`)."""
    return engine == "pipecat" and cfg.carrier == "exotel"


def _model_check(cfg: Settings) -> Check:
    """Can the model agents answer with run a call? Publishing refuses one that cannot
    (`own_model.refuse_unofferable_own_model`), so no agent could be put live."""
    model = cfg.in_call_model_default
    reason = unofferable_reason(model, own_model_call=True)
    name = own_model_label(model).removesuffix(" (our key)")
    missing: str | None = None
    if reason == NO_ATTESTED_PRICE_REASON:
        missing = f"The price of {name} is not recorded yet."
    elif reason == NO_CREDENTIAL_REASON:
        # Only a key saved in the console is read here (`model_pricing.installed_llm_legs`).
        missing = (
            f"{name} needs the Gemini key saved in this console. The server's own does not count."
            if cfg.gemini_api_key
            else f"{name} needs the Gemini key."
        )
    elif reason is not None:
        missing = f"{name} cannot answer calls. Choose another model."
    return Check(
        "language_model",
        "Language model",
        ok=reason is None,
        missing=missing,
        settings=("in_call_model_default",),
        panel="model_price",
        model=model,
    )


def _meaning_check(cfg: Settings) -> Check:
    """Can an agent find an answer said in other words, or in another language? Optional: without
    it a call's search goes by words alone (`worker/in_call_knowledge`), so the
    engine is ready all the same, and it is named here because nothing else would say so."""
    priced = embedding_price_is_billable()
    ok = priced and embedding_leg() is not None
    missing = None
    if not ok:
        missing = (
            "The price of Gemini embeddings is not recorded yet, so agents search by words alone."
            if not priced
            else "Searching by meaning needs the Gemini key and the dashboard data use confirmed, "
            "so agents search by words alone."
        )
    return Check(
        "meaning_search",
        "Agents find answers by meaning",
        ok=ok,
        missing=missing,
        panel="meaning_search",
        optional=True,
    )


async def readiness(session: AsyncSession, engine: EngineName) -> EngineReadiness:
    """Everything calls on `engine` need, each thing named whether or not it is there."""
    cfg = get_settings()
    checks: list[Check] = []

    if engine == "pipecat":
        carrier = _unset(cfg, _CARRIER_FIELDS[cfg.carrier])
        keys_of, settings_of = _CARRIER_STEP[cfg.carrier]
        checks.append(
            Check(
                "carrier",
                "Phone carrier",
                ok=not carrier,
                missing=_named(carrier),
                credentials=keys_of,
                settings=settings_of,
                gives_address=gives_address(cfg, engine),
            )
        )
        stream = _unset(cfg, loop_fields(cfg))
        checks.append(
            Check(
                "stream_address",
                "Where our call loop runs",
                ok=not stream,
                missing=_named(stream),
                credentials=("voice_worker_api_token", "pipecat_cloud_private_key"),
                settings=(
                    "voice_worker_runs_on",
                    "voice_worker_stream_url",
                    "voice_worker_service_host",
                    "voice_worker_standby_url",
                    "voice_worker_stand_in",
                    "pipecat_cloud_env_set",
                    "pipecat_max_concurrent_calls",
                    "own_loop_places_per_business_pct",
                    "hand_over_max_minutes",
                    "voice_server_disk_percent",
                    "voice_server_steal_percent",
                    "voice_server_certificate_days",
                ),
            )
        )
    else:
        held = engine_named(engine).holds_credentials()
        checks.append(
            Check(
                "engine_key",
                "Account key",
                ok=held,
                missing=None if held else f"Missing the {ENGINE_LABELS[engine]} key.",
            )
        )

    if engine in OWN_KEY_ENGINES:
        keys = [*missing_own_keys(), *_unset(cfg, ("cartesia_api_key",))]
        checks.append(
            Check(
                "own_keys",
                "Hearing, thinking and voice keys",
                ok=not keys,
                missing=_named(keys),
                credentials=(
                    "sarvam_voice_api_key",
                    "gemini_api_key",
                    "cartesia_api_key",
                    # Optional, so never named as missing: only our own loop speaks with these.
                    *(("gnani_api_key", "plivo_speech_auth_token") if engine == "pipecat" else ()),
                ),
            )
        )

    if engine in OWN_KEY_ENGINES:
        # Every call there sends what the caller says to our Google account (D-839).
        permitted = OWN_MODEL_PROVIDER in await in_call_permitted_providers(session)
        checks.append(
            Check(
                "speech_data_use",
                "What Google may do with callers' speech",
                ok=permitted,
                missing=None
                if permitted
                else "Nobody has confirmed that our Google account does not train on it.",
                panel="data_use",
            )
        )
        checks.append(_model_check(cfg))
        checks.append(_meaning_check(cfg))

    addresses_ok = cfg.app_env == "local" or (
        is_public_callback_base(cfg.webhook_base_url)
        and is_public_callback_base(cfg.engine_actions_base_url)
    )
    checks.append(
        Check(
            "callback_address",
            "Our address for call results",
            ok=addresses_ok,
            missing=None if addresses_ok else "The addresses calls report to are not public yet.",
            settings=("webhook_base_url", "engine_actions_base_url"),
        )
    )

    with on_engine(engine):
        voices = await offered_hosted_voices(session, tenant_id=None)
    has_clear = any(row.source == "engine" for row in voices)
    if engine != "fake":
        # Clear is sold on every engine, so its price is wanted before any voice is on offer.
        wanted: set[str] = {clear_rate_key(engine)} | {row.rate_key for row in voices}
        attested = (
            set(await attested_minute_prices(session, engine=engine, at=datetime.now(UTC)))
            if engine in ATTESTED_MINUTE_ENGINES
            else set()
        )
        minute_priced = wanted <= attested
        # On our own keys a call put through to a person holds our phone line after the agent
        # left, and without the line's price that call is metered with no cost at all
        # (`engine_minutes.engine_minute_cost`, `transferred`).
        line_priced = engine not in OWN_KEY_ENGINES or CARRIER_RATE_KEY in attested
        priced = minute_priced and line_priced
        checks.append(
            Check(
                "price",
                "Price per minute",
                ok=priced,
                missing=None
                if priced
                else "The price we pay per minute is not recorded yet."
                if not minute_priced
                else "The phone line's own price per minute is not recorded yet.",
                panel="price",
            )
        )
        checks.append(
            Check(
                "voices",
                "Clear voices switched on",
                ok=has_clear,
                missing=None if has_clear else "No Clear voice is switched on for it.",
                panel="voices",
            )
        )
    return EngineReadiness(engine=engine, label=ENGINE_LABELS[engine], checks=tuple(checks))


__all__ = [
    "ENGINE_LABELS",
    "Check",
    "CheckCode",
    "CheckPanel",
    "EngineReadiness",
    "gives_address",
    "readiness",
]
