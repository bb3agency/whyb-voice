"""Callers hear that the business is closed on its holidays.

The account keeps ONE holiday list (Sources and hours, `ingest/lead_policy.business_holidays`):
nobody is called on those days. The agents that answer knew only the weekly hours, so on Sankranti
a caller asking "are you open today?" was read an ordinary Thursday's hours and might have come.

Not every business that stops its outgoing calls is shut: a temple or a restaurant is open on a
festival. So the owner says it, with one switch beside the list, and what the agents then say is
one of the business's own facts (`business_profile.BusinessFact`, slot `closed_days`): it reaches
every agent the way every fact does, and the owner reads it under Business details as it is said.
**The fact IS the switch.** There is no second setting that could disagree with it.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from datetime import UTC, date, datetime
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST

from apps.api.tenancy.business_profile import MAX_FACTS, BusinessFact, load_profile

SLOT: Final = "closed_days"
LABEL: Final = "Closed on"
#: What one line of the prompt holds; the later ones are said once the earlier have passed and
#: the list is saved again.
MOST_SAID: Final = 25

_SAID: Final = (
    "SELECT EXISTS (SELECT 1 FROM business_profiles "
    "WHERE facts @> jsonb_build_array(jsonb_build_object('slot', CAST(:slot AS text))))"
)


def words(holidays: Collection[date], *, today: date) -> str | None:
    """ "Thu 14 Jan 2027, Fri 15 Jan 2027", or None when none is still to come. With the year
    and the weekday, because the agent is told today's date the same way."""
    ahead = sorted(day for day in holidays if day >= today)[:MOST_SAID]
    return ", ".join(f"{day:%a} {day.day} {day:%b %Y}" for day in ahead) or None


async def callers_are_told(session: AsyncSession) -> bool:
    """On the tenant's own session."""
    return bool(await session.scalar(text(_SAID), {"slot": SLOT}))


async def closed_on(session: AsyncSession) -> frozenset[date]:
    """The days this business is shut besides its weekly hours: its holidays, once callers are
    told so. Empty while they are not, because then nobody has said it is shut."""
    if not await callers_are_told(session):
        return frozenset()
    from apps.api.ingest.lead_policy import business_holidays

    return frozenset(await business_holidays(session))


def hours_in_force(
    hours: Mapping[str, Any] | None, closed: Collection[date], *, at: datetime
) -> dict[str, Any] | None:
    """The weekly hours as they stand at `at`: a holiday, and the evening before it that would
    run past midnight, read as days recorded closed."""
    if not hours or not closed:
        return None if hours is None else dict(hours)
    from apps.api.agents.business_hours import DAYS

    today = at.astimezone(IST).date()
    shut = {DAYS[day.weekday()] for day in closed if 0 <= (today - day).days <= 1}
    return {**hours, **dict.fromkeys(shut)}


async def tell_callers(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    holidays: Sequence[date],
    tell: bool | None,
    user_id: UUID | None,
    now: datetime | None = None,
) -> bool:
    """Make the fact say `holidays`, or take it away. `tell` None leaves the choice as it is and
    only follows the list. Returns whether callers are told now.

    The caller holds the tenant's knowledge lock (`kb/service.lock_tenant_knowledge`) and took it
    before any other of the tenant's locks, as every save that reaches the agents does.
    """
    from apps.api.core.errors import ProblemError
    from apps.api.tenancy.profile_service import ProfilePatch, save_profile

    facts = (await load_profile(session, tenant_id=tenant_id)).facts
    said = next((fact for fact in facts if fact.slot == SLOT), None)
    wanted = said is not None if tell is None else tell
    today = (now or datetime.now(UTC)).astimezone(IST).date()
    value = words(holidays, today=today) if wanted else None
    if value == (said.value if said else None):
        return value is not None
    others = [fact for fact in facts if fact.slot != SLOT]
    if value is None:
        kept = others
    else:
        if len(others) >= MAX_FACTS:
            raise ProblemError.business_rule(
                "business_facts_full",
                "Your business details hold as many facts as they can.",
                remediation="Take one out under Business details, then save again.",
            )
        taken = {" ".join(fact.label.split()).casefold() for fact in others}
        label = LABEL if LABEL.casefold() not in taken else "Closed for holidays on"
        kept = [*others, BusinessFact(slot=SLOT, label=label, value=value)]
    await save_profile(
        session, tenant_id=tenant_id, patch=ProfilePatch(facts=kept), user_id=user_id
    )
    return value is not None


__all__ = [
    "LABEL",
    "SLOT",
    "callers_are_told",
    "closed_on",
    "hours_in_force",
    "tell_callers",
    "words",
]
