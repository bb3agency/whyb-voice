"""Was this call cut short by a fault of ours (D-1149)? One answer, for the call page, the
campaign's people, its figures and the owner's lists.

Two facts make it. The engine adapter says a fault of ours ended the conversation while the person
was there (`whyb_shared.events.CallEnding.cut_short`, kept in `calls.ending`). And nothing we
stored says the conversation had already come to what it was for: its goal was not reached, no
call-back was booked, nobody of the business took it over, the person did not say no or ask to
be left alone, and the reading did not find everything dealt with. `needs_you` and `hung_up_early`
are not such outcomes: the first says something is open, and the second is how any short call
reads.
"""

from __future__ import annotations

from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.extraction import OutcomeTag

from apps.api.compliance.optout import OPTOUT_PURPOSE
from apps.api.crm.outcomes import said_no_sql

#: The outcomes after which nothing is owed to the person for the break.
REACHED_OUTCOMES: Final[tuple[OutcomeTag, ...]] = ("answered", "transferred", "call_back_booked")


def cut_short_sql(alias: str) -> str:
    """True or false, never NULL, for the `calls` row `alias`."""
    reached = ", ".join(f"'{tag}'" for tag in REACHED_OUTCOMES)
    return (
        f"({alias}.status = 'completed' "
        f"AND COALESCE({alias}.ending ->> 'cut_short', 'false') = 'true' "
        f"AND {alias}.goal_reached IS DISTINCT FROM 'yes' "
        f"AND COALESCE({alias}.outcome_tag, '') NOT IN ({reached}) "
        f"AND NOT {said_no_sql(alias)} "
        f"AND NOT EXISTS (SELECT 1 FROM consent_ledger said_stop WHERE said_stop.call_id = "
        f"{alias}.id AND said_stop.status = 'withdrawn' "
        f"AND said_stop.purpose = '{OPTOUT_PURPOSE}'))"
    )


def party_sql(alias: str) -> str:
    """The other party's number on the `calls` row `alias`. A forwarded call that showed the
    business's own number is the call-back number its caller gave (D-746), or nobody's."""
    return (
        f"(CASE WHEN {alias}.direction = 'outbound' THEN {alias}.to_e164 "
        f"WHEN {alias}.caller_id_hidden THEN "
        f"(SELECT l.phone_e164 FROM leads l WHERE l.id = {alias}.lead_id) "
        f"ELSE {alias}.from_e164 END)"
    )


def spoke_sql(alias: str) -> str:
    """The `calls` row `alias` was a conversation: somebody stayed on it, we did not break it
    too, and an agent was on it and not a message."""
    return (
        f"{alias}.status = 'completed' AND {alias}.played_s IS NULL "
        f"AND ({alias}.outcome_tag IS DISTINCT FROM 'hung_up_early' "
        f"OR {said_no_sql(alias)}) "
        f"AND NOT {alias}.trial_call AND NOT {alias}.paid_test_call AND NOT {cut_short_sql(alias)}"
    )


async def was_cut_short(session: AsyncSession, call_id: UUID) -> bool:
    found = await session.scalar(
        text(f"SELECT {cut_short_sql('c')} FROM calls c WHERE c.id = :id"), {"id": call_id}
    )
    return bool(found)


__all__ = ["REACHED_OUTCOMES", "cut_short_sql", "party_sql", "spoke_sql", "was_cut_short"]
