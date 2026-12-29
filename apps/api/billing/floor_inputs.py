"""The moving inputs of a cost floor, resolved once per caller (D-840).

`rates.cost_floor_inr_per_min` is pure and sync; on every engine that carries real calls it is
struck at a
`rates.FloorInputs` this module reads: the fleet's measured speaking rate
(`tts_speaking_rate.fleet_speaking_rate`, the assumed top of TRD §10.1's band until enough calls
are measured), the USD->INR rate the ladder gives now (`core/fx.usd_inr_rate_now`), and the
attested gateway fee and, on Pipecat Cloud, the loop's attested minute
(`cost_attestations`). One read per screen or per
refusal, so every cell judged in it shares one basis.

And what calls are really costed at (D-1324): the attested minute of each rung, moved to the company
that hears callers and to where our loop runs as the meter moves it; the attested price of a Studio
character; and what our model cost on real calls (`own_model_prompt`). The founder read a card
struck at worst cases beside a Money board of real calls, and the two said opposite things.
"""

from __future__ import annotations

from collections.abc import Mapping
from datetime import datetime
from decimal import Decimal

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.cost_attestations import (
    GATEWAY_FEE_SUBJECT,
    LOOP_SESSION_SUBJECT,
    MAYNA_HEARING_SUBJECT,
    SARVAM_HEARING_SUBJECT,
    AttestedCost,
    attested_costs,
)
from apps.api.billing.engine_minutes import (
    ATTESTED_MINUTE_ENGINES,
    EngineMinutePrice,
    attested_minute_prices,
    clear_rate_key,
    own_voice_rate_key,
)
from apps.api.billing.own_model_prompt import floor_prompt_basis
from apps.api.billing.rates import FloorInputs
from apps.api.billing.tts_speaking_rate import fleet_speaking_rate
from apps.api.billing.tts_volume import PLAN_BILLED_VOICE
from apps.api.core.fx import UsdInrRate, usd_inr_rate_now
from apps.api.core.settings import get_settings
from apps.api.ops.model_pricing import attested_tts_prices


def _mayna_hears_calls(engine: str) -> bool:
    """Does Plivo hear every client's calls now? Test accounts alone do not change what a minute
    sold to everybody costs."""
    settings = get_settings()
    return (
        engine == "pipecat" and settings.mayna_hearing_enabled and settings.mayna_hearing_disclosed
    )


def _minute_now(
    price: EngineMinutePrice | None,
    costs: Mapping[str, AttestedCost],
    *,
    engine: str,
    hosting_inr: Decimal | None,
) -> Decimal | None:
    """The attested minute as `engine_minutes.engine_minute_cost` meters a call today: Sarvam's
    hearing comes off it and Mayna's goes on where Mayna hears, and Pipecat Cloud's minute goes on
    unless the price holds it already. None while the minute is not attested."""
    if price is None:
        return None
    minute = price.inr_per_min
    sarvam, mayna = costs.get(SARVAM_HEARING_SUBJECT), costs.get(MAYNA_HEARING_SUBJECT)
    if _mayna_hears_calls(engine) and sarvam is not None and mayna is not None:
        minute = max(Decimal(0), minute - sarvam.value) + mayna.value
    if hosting_inr is not None and not price.includes_hosting:
        minute += hosting_inr
    return minute


async def floor_inputs(
    session: AsyncSession, *, engine: str, at: datetime, fx: UsdInrRate | None = None
) -> FloorInputs:
    """The floor inputs in force at `at` for `engine`. Any session: none of the tables read
    carries a tenant. `fx` is the rate a caller already resolved for the rest of
    its response, so one screen converts at one rate."""
    costs = await attested_costs(session, at=at)
    gateway = costs.get(GATEWAY_FEE_SUBJECT)
    hosting = costs.get(LOOP_SESSION_SUBJECT)
    fx = fx or usd_inr_rate_now()
    loop_hosted = get_settings().voice_worker_runs_on == "pipecat_cloud"
    minutes = (
        await attested_minute_prices(session, engine=engine, at=at)
        if engine in ATTESTED_MINUTE_ENGINES
        else {}
    )
    hosting_inr = hosting.value * fx.rate if loop_hosted and hosting is not None else None
    studio_voice = (await attested_tts_prices(session, at=at)).get(PLAN_BILLED_VOICE)
    model = await floor_prompt_basis()
    return FloorInputs(
        speaking_rate=(await fleet_speaking_rate(session)).basis(),
        usd_inr=fx.rate,
        usd_inr_source=fx.source,
        gateway_fee=None if gateway is None else gateway.value,
        loop_hosted=loop_hosted,
        loop_session_usd_min=None if hosting is None else hosting.value,
        clear_minute_inr=_minute_now(
            minutes.get(clear_rate_key(engine)), costs, engine=engine, hosting_inr=hosting_inr
        ),
        studio_minute_inr=_minute_now(
            minutes.get(own_voice_rate_key(engine)), costs, engine=engine, hosting_inr=hosting_inr
        ),
        studio_voice_inr_per_kchar=(
            None if studio_voice is None else studio_voice.inr_per_1k_chars
        ),
        own_model_inr_per_min=None if model is None else model.inr_per_min,
    )


__all__ = ["floor_inputs"]
