"""What is still to do before clients can be given Gnani's or Koyal's voices or be heard by Mayna,
and the gate of each switch (`engine/clear_companies.SpeechCompany`).

Five things come first for a voice, and saving it on is refused
while one is missing, because each failure is one nobody would see on a screen: without the key or a
voice nothing is offered; without a price a call is costed wrong (hard rule 7); and without the
clients having been told, a company they never heard of is sent what their agents say (DPA clause
5). Mayna needs no voice, and both prices of hearing: Sarvam's comes off the minute when Mayna's
is charged beside it. Switching either off is never refused.

A setting of each company names accounts that may use it first, so that it can be judged on a
phone. It asks for the same things and not for the clients having been told:
only our own accounts, or ones that agreed, may be named.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.hosted_voices import clear_company, list_hosted_voices
from apps.api.billing.cost_attestations import SARVAM_HEARING_SUBJECT, attested_costs
from apps.api.billing.engine_minutes import (
    attested_rate_keys,
    clear_rate_key,
    own_voice_rate_key,
)
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.session import admin_session
from apps.api.engine.clear_companies import ClearCompany, SpeechCompany
from apps.api.engine.mayna_calls import MAYNA

#: The one engine that speaks them (`hosted_voices.speaks_here`).
_ENGINE = "pipecat"


@dataclass(frozen=True, slots=True)
class CompanyReadiness:
    company: ClearCompany
    enabled: bool
    key_saved: bool
    price_inr_per_kchar: Decimal | None
    #: The Clear minute, which a call in the stand-in's voice costs, and the minute without a
    #: voice, which a call in the company's does.
    minutes_attested: bool
    voices_on: int
    disclosed: bool

    @property
    def missing(self) -> list[str]:
        """What an operator still has to do before every client may have them, in order."""
        told = f"Tell clients about {self.company.name}, then record it in Platform configuration."
        return [*self.missing_to_test, *([] if self.disclosed else [told])]

    @property
    def missing_to_test(self) -> list[str]:
        """What an operator still has to do before an account they name may, in order."""
        name = self.company.name
        steps = [
            (self.key_saved, f"Save our {name} account."),
            (self.price_inr_per_kchar is not None, f"Attest what {name}'s voice costs."),
            (self.minutes_attested, "Attest the Clear and the Studio minute of our own call loop."),
            (self.voices_on > 0, f"Add a {name} voice and switch it on."),
        ]
        return [step for done, step in steps if not done]

    @property
    def ready(self) -> bool:
        return not self.missing


async def company_readiness(session: AsyncSession, company: ClearCompany) -> CompanyReadiness:
    now = datetime.now(UTC)
    price = (await attested_costs(session, at=now)).get(company.subject)
    attested = await attested_rate_keys(session, engine=_ENGINE, at=now)
    rows = await list_hosted_voices(session)
    return CompanyReadiness(
        company=company,
        enabled=company.switched_on(),
        key_saved=company.key_saved(),
        price_inr_per_kchar=None if price is None else price.value,
        minutes_attested={clear_rate_key(_ENGINE), own_voice_rate_key(_ENGINE)} <= attested,
        voices_on=sum(
            clear_company(row.voice_id) is company
            and row.state == "enabled"
            and row.withdrawn_at is None
            for row in rows
        ),
        disclosed=bool(getattr(get_settings(), company.disclosed)),
    )


@dataclass(frozen=True, slots=True)
class HearingReadiness:
    enabled: bool
    key_saved: bool
    mayna_inr_per_min: Decimal | None
    sarvam_inr_per_min: Decimal | None
    disclosed: bool

    @property
    def missing(self) -> list[str]:
        told = f"Tell clients that {MAYNA.name} hears calls, then record it below."
        return [*self.missing_to_test, *([] if self.disclosed else [told])]

    @property
    def missing_to_test(self) -> list[str]:
        steps = [
            (self.key_saved, "Save our Plivo speech account."),
            (self.mayna_inr_per_min is not None, "Attest what Mayna's hearing costs."),
            (
                self.sarvam_inr_per_min is not None,
                "Attest what Sarvam's hearing costs.",
            ),
        ]
        return [step for done, step in steps if not done]


async def hearing_readiness(session: AsyncSession) -> HearingReadiness:
    prices = await attested_costs(session, at=datetime.now(UTC))
    mayna, sarvam = prices.get(MAYNA.subject), prices.get(SARVAM_HEARING_SUBJECT)
    return HearingReadiness(
        enabled=MAYNA.switched_on(),
        key_saved=MAYNA.key_saved(),
        mayna_inr_per_min=None if mayna is None else mayna.value,
        sarvam_inr_per_min=None if sarvam is None else sarvam.value,
        disclosed=bool(getattr(get_settings(), MAYNA.disclosed)),
    )


async def _readiness(
    session: AsyncSession, company: SpeechCompany
) -> CompanyReadiness | HearingReadiness:
    if isinstance(company, ClearCompany):
        return await company_readiness(session, company)
    return await hearing_readiness(session)


def _called(company: SpeechCompany) -> str:
    return f"{company.name} voices" if isinstance(company, ClearCompany) else company.name


def _not_ready(missing: list[str], what: str) -> ProblemError:
    return ProblemError.business_rule(
        "clear_company_not_ready", what, remediation=" ".join(missing)
    )


async def _accounts(wanted: set[UUID]) -> dict[UUID, str]:
    async with admin_session() as directory:
        rows = await directory.execute(
            text("SELECT id, name FROM organizations WHERE id = ANY(:ids) AND deleted_at IS NULL"),
            {"ids": list(wanted)},
        )
        return {row[0]: str(row[1]) for row in rows.all()}


async def named_test_accounts(company: SpeechCompany) -> list[tuple[UUID, str]]:
    """The accounts named for testing, by name. One closed since is left out."""
    named = company.allowed_to_test()
    found = await _accounts(set(named)) if named else {}
    return sorted(found.items(), key=lambda row: row[1].lower())


async def assert_may_be_tested(
    session: AsyncSession, company: SpeechCompany, stored: object
) -> None:
    """Refuse naming an account that is not a client's, or one more before its calls could be
    spoken and costed. Taking accounts off is never refused."""
    entries = [part.strip() for part in str(stored or "").split(",") if part.strip()]
    try:
        wanted = {UUID(entry) for entry in entries}
    except ValueError:
        wanted = None
    added = wanted - company.allowed_to_test() if wanted is not None else set()
    if wanted is None or added - (await _accounts(added)).keys():
        raise ProblemError.business_rule(
            "clear_company_test_account_unknown",
            "One of these is not a client account.",
            remediation=f"Pick the accounts by name on the {company.name} card of the Voices page.",
        )
    missing = (await _readiness(session, company)).missing_to_test if added else []
    if missing:
        raise _not_ready(missing, f"{_called(company)} cannot be tested yet.")


async def assert_may_switch_on(
    session: AsyncSession, company: SpeechCompany, stored: object
) -> None:
    if stored is not True:
        return
    missing = (await _readiness(session, company)).missing
    if missing:
        raise _not_ready(missing, f"{_called(company)} cannot be switched on yet.")


__all__ = [
    "CompanyReadiness",
    "HearingReadiness",
    "assert_may_be_tested",
    "assert_may_switch_on",
    "company_readiness",
    "hearing_readiness",
    "named_test_accounts",
]
