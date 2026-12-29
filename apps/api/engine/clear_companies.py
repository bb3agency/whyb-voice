"""The companies whose voices are Clear beside Sarvam's, on our own call loop only: Gnani, and
Plivo's Koyal.

They are treated alike. Each has an account of its own, a switch, accounts that may use it first, a
limit on calls at once and a price per character apart from the minute; `ClearCompany` names where
each of those is kept, and everything that asks about one goes through here.

A CALL NEVER DEPENDS ON ONE OF THEM. Every session on one of these voices carries a Sarvam voice of
the same gender (`stand_in_for`), which speaks from the first word when the company cannot be used
and takes over when it fails (`voice_worker/gnani.py`).
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from types import MappingProxyType
from typing import Final, Literal
from uuid import UUID

from whyb_shared import koyal_speech, voice_lines

from apps.api.billing.cost_attestations import CostSubject
from apps.api.core.settings import get_settings, tenant_id_list
from apps.api.engine.own_stack import (
    GNANI_PROVIDER,
    KOYAL_PROVIDER,
    clear_voice_id,
    gnani_voice_of,
    koyal_parts,
    koyal_voice_of,
)


@dataclass(frozen=True, slots=True, kw_only=True)
class SpeechCompany:
    """A company that speaks or hears on our calls with Sarvam standing in, by the names of the
    settings that hold what we know of it."""

    #: As `platform_voice_catalog.provider` and a call's record spell it.
    provider: str
    #: As an operator knows it. Never shown to a client (D-679).
    name: str
    #: What it does on a call.
    does: Literal["speak", "hear"] = "speak"
    #: Its count of live calls. Plivo's voices and its hearing have a limit each.
    counted_as: str
    #: What our account needs to be saved, the last of them a secret.
    keys: tuple[str, ...]
    enabled: str
    disclosed: str
    test_accounts: str
    connection_limit: str
    connections_spare: str
    #: Its price, a voice's per thousand characters (`billing/cost_attestations`).
    subject: CostSubject
    short_code: str
    stood_in_code: str
    #: How the first of `keys` must begin.
    account_prefix: str = ""

    def key_saved(self) -> bool:
        """Saved, and ours to use. An account of the wrong kind counts as none: the console refuses
        one, and a server's environment file does not."""
        settings = get_settings()
        held = [str(getattr(settings, key) or "").strip() for key in self.keys]
        return all(held) and held[0].startswith(self.account_prefix)

    def switched_on(self) -> bool:
        return bool(getattr(get_settings(), self.enabled))

    def allowed_to_test(self) -> frozenset[UUID]:
        """The accounts an operator lets use it before it is on for every client."""
        return tenant_id_list(
            getattr(get_settings(), self.test_accounts),
            unreadable=f"{self.test_accounts}_unparseable",
        )

    def ready(self, tenant_id: UUID | None) -> bool:
        """May this account's calls use it? THE one question: our account is saved, and an operator
        switched it on for every client or for this one. None asks for clients at large."""
        return self.key_saved() and (self.switched_on() or tenant_id in self.allowed_to_test())


@dataclass(frozen=True, slots=True, kw_only=True)
class ClearCompany(SpeechCompany):
    """One whose voices clients choose."""

    #: How our ids of its voices begin.
    id_prefix: str
    #: Who we have the account with, which is how an operator looks for it.
    owner: str


GNANI: Final = ClearCompany(
    provider=GNANI_PROVIDER,
    name="Gnani",
    counted_as=GNANI_PROVIDER,
    id_prefix="gnani-",
    owner="Gnani",
    keys=("gnani_api_key",),
    enabled="gnani_voices_enabled",
    disclosed="gnani_disclosed",
    test_accounts="gnani_test_tenant_ids",
    connection_limit="gnani_connection_limit",
    connections_spare="gnani_connections_spare",
    subject="gnani_voice_inr_kchar",
    short_code="gnani_places_short",
    stood_in_code="gnani_voice_stood_in",
)
KOYAL: Final = ClearCompany(
    provider=KOYAL_PROVIDER,
    name="Koyal",
    counted_as=KOYAL_PROVIDER,
    id_prefix="koyal-",
    owner="Plivo",
    keys=("plivo_speech_auth_id", "plivo_speech_auth_token"),
    enabled="koyal_voices_enabled",
    disclosed="koyal_disclosed",
    test_accounts="koyal_test_tenant_ids",
    connection_limit="koyal_connection_limit",
    connections_spare="koyal_connections_spare",
    subject="koyal_voice_inr_kchar",
    short_code="koyal_places_short",
    stood_in_code="koyal_voice_stood_in",
    account_prefix=koyal_speech.SUBACCOUNT_PREFIX,
)
COMPANIES: Final[Mapping[str, ClearCompany]] = MappingProxyType(
    {company.provider: company for company in (GNANI, KOYAL)}
)


def company_of(voice_id: str | None) -> ClearCompany | None:
    """Whose voice one of our ids names; None for Sarvam's, Cartesia's and any other."""
    if gnani_voice_of(voice_id) is not None:
        return GNANI
    return KOYAL if koyal_voice_of(voice_id) is not None else None


def gender_of(voice_id: str | None) -> str | None:
    from apps.api.engine.gnani_voices import catalogue

    parts = koyal_parts(voice_id)
    if parts is not None:
        return parts.gender
    held = catalogue().get(voice_id or "")
    return held.gender if held is not None else None


def speaks_language(voice_id: str | None, language: str) -> bool:
    """Every voice but a Koyal one speaks every language we offer."""
    parts = koyal_parts(voice_id)
    return parts is None or koyal_speech.speaks(parts.language, language)


@dataclass(frozen=True, slots=True)
class StandIn:
    """The Sarvam voice that speaks for one of these."""

    model: str
    speaker: str


def stand_in_for(voice_id: str | None) -> StandIn:
    """Of the same gender, so a call that changes voice does not change who is speaking, and the
    agent's AI sentence, which is worded for its voice's gender, stays right."""
    return StandIn(*voice_lines.stand_in_voice(gender_of(voice_id)))


def heard_voice_id(
    voice_id: str, tenant_id: UUID | None, language: str | None = None, *, on_our_loop: bool = True
) -> str:
    """The voice this account's callers hear for `voice_id`, by our id: its Sarvam stand-in while
    the account may not use the company, for an agent whose `language` the voice does not speak, or
    on another engine, which speaks none of these."""
    company = company_of(voice_id)
    if company is None or (
        on_our_loop
        and company.ready(tenant_id)
        and (language is None or speaks_language(voice_id, language))
    ):
        return voice_id
    stand_in = stand_in_for(voice_id)
    return clear_voice_id(stand_in.model, stand_in.speaker) or voice_id


__all__ = [
    "COMPANIES",
    "GNANI",
    "KOYAL",
    "ClearCompany",
    "SpeechCompany",
    "StandIn",
    "company_of",
    "gender_of",
    "heard_voice_id",
    "speaks_language",
    "stand_in_for",
]
