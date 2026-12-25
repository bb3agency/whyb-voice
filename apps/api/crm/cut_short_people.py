"""Everybody a fault of ours cut off whom no campaign was ringing (D-1216): callers who rang in,
new leads, and people rung with a single call. A campaign's people are `campaigns/cut_short`'s.

Read from the calls, never stored: one row a person, their latest call that we broke. They leave
as a campaign's do, when somebody speaks with them on another call, either way, or the owner marks
the call handled; and when they are called again, which is the call-back door every call has
(`crm/lead_dial.place_call_back`) with its gate and its one ring a call. A call again we broke too
is their latest, so it stands here in the first one's place; one that rang nobody leaves them here.

Not here: somebody a call is booked to, because it is coming (a Follow-up's next try, a call back),
somebody who asked not to be called, for whom the button would only refuse, and somebody already
waiting on a campaign's list. A person who rang us is here like any other: whether we may ring
them is the gate's to say when the button is pressed.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns.cut_short import SHOWN, WAITING_NUMBERS_SQL, listed_days
from apps.api.compliance.caller_ref import ANONYMIZED_PREFIX
from apps.api.crm.cut_short import cut_short_sql, party_sql, spoke_sql
from apps.api.crm.lead_definition import REAL_CALL_SQL

#: The call `k` came after the call `c` (with its other party as `party`) and was with the same
#: person. The number columns first, which have indexes.
_LATER_WITH: Final = (
    "k.created_at > c.created_at "
    "AND (k.to_e164 = c.party OR k.from_e164 = c.party OR k.caller_id_hidden) "
    f"AND {party_sql('k')} = c.party"
)

#: A campaign's own dial is left to the campaign, also once its person has left that list.
_NO_CAMPAIGNS: Final = "(c.campaign_id IS NULL OR c.direction = 'inbound')"

_WAITING: Final = (
    f"FROM (SELECT c.*, {party_sql('c')} AS party FROM calls c "
    "  WHERE c.created_at > now() - make_interval(days => :days) "
    f"  AND {cut_short_sql('c')} AND {REAL_CALL_SQL} AND {_NO_CAMPAIGNS} "
    "  AND c.follow_up_state IS DISTINCT FROM 'resolved') c "
    # A number an erasure or the clean-up emptied is nobody's.
    f"WHERE c.party IS NOT NULL AND NOT starts_with(c.party, '{ANONYMIZED_PREFIX}') "
    "AND NOT EXISTS (SELECT 1 FROM dnc_list d WHERE d.phone_e164 = c.party) "
    "AND NOT EXISTS (SELECT 1 FROM scheduled_callbacks s WHERE s.phone_e164 = c.party "
    "  AND s.status IN ('scheduled', 'dialing')) "
    "AND NOT EXISTS (SELECT 1 FROM calls k WHERE k.callback_of_call_id = c.id "
    "  AND k.not_placed_reason IS NULL) "
    f"AND NOT EXISTS (SELECT 1 FROM calls k WHERE {_LATER_WITH} "
    f"  AND ({spoke_sql('k')} OR {cut_short_sql('k')})) "
    f"AND c.party NOT IN ({WAITING_NUMBERS_SQL})"
)

#: The calls listed, for the lists that would otherwise name the same person a second time. Takes
#: `:days` (`campaigns.cut_short.listed_days`).
WAITING_OTHERS_SQL: Final = f"SELECT c.id {_WAITING}"

_LIST_SQL: Final = (
    "SELECT w.id, w.direction, (SELECT l.name FROM leads l WHERE l.id = w.lead_id "
    "  AND l.deleted_at IS NULL), COALESCE(w.started_at, w.created_at), count(*) OVER () "
    f"FROM (SELECT c.* {_WAITING}) w ORDER BY w.created_at DESC, w.id DESC LIMIT :limit"
)

#: Has somebody spoken with the person of the call `:cid` since, where no campaign keeps that?
SPOKEN_SINCE_SQL: Final = (
    f"SELECT EXISTS (SELECT 1 FROM (SELECT c.*, {party_sql('c')} AS party FROM calls c "
    f"  WHERE c.id = :cid AND {_NO_CAMPAIGNS}) c JOIN calls k ON {_LATER_WITH} "
    f"  WHERE {spoke_sql('k')})"
)


@dataclass(frozen=True, slots=True)
class CutOffPerson:
    call_id: UUID
    name: str | None
    #: They rang the business; otherwise the business's agent rang them.
    they_rang: bool
    at: datetime


async def people(session: AsyncSession, *, limit: int = SHOWN) -> tuple[int, list[CutOffPerson]]:
    """(how many there are, the latest of them)."""
    rows = (await session.execute(text(_LIST_SQL), {"days": listed_days(), "limit": limit})).all()
    return (int(rows[0][4]) if rows else 0), [
        CutOffPerson(
            call_id=UUID(str(r[0])),
            name=" ".join(str(r[2]).split()) or None if r[2] else None,
            they_rang=r[1] == "inbound",
            at=r[3],
        )
        for r in rows
    ]


__all__ = ["SPOKEN_SINCE_SQL", "WAITING_OTHERS_SQL", "CutOffPerson", "people"]
