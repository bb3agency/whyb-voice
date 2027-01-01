"""The people a member has to call from one campaign, in the order to call them (D-1413).

Who waits longest for a promise comes first: a time they asked for that is today, then one that has
passed; then the interested, then somebody undecided whose question nobody answered, then the
rest. A day still to come is last, because that is when they asked to be called. Each person
carries the reason for the place.

Somebody may have gone on the do-not-call list, booked, or be on a call with an agent since they
were given out, so that is asked again at every read: they are left out and counted.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns.sorted_people import CALL_ON, PEOPLE_SQL, Campaign
from apps.api.crm.note_language import quote, quotes_shown, shown_note
from apps.api.crm.service import redacted_summary
from apps.api.crm.why_call import SENTENCE_END

Place = Literal["asked", "overdue", "interested", "question", "rest", "later"]

#: The sentences of the last call one person is shown with.
POINTS: Final = 3

_TODAY: Final = "(now() AT TIME ZONE 'Asia/Kolkata')::date"
_BOOKED_SINCE: Final = (
    "EXISTS (SELECT 1 FROM appointments ap WHERE ap.phone_e164 = p.phone_e164 "
    "AND ap.state <> 'cancelled' AND ap.starts_at > now())"
)
_ON_A_CALL: Final = (
    "(p.status = 'dialing' OR EXISTS (SELECT 1 FROM scheduled_callbacks d "
    "WHERE d.phone_e164 = p.phone_e164 AND d.status = 'dialing'))"
)
_MINE: Final = "p.held AND p.assigned_to = CAST(:me AS uuid) AND NOT p.stopped"
_LIST_SQL: Final = f"""
{PEOPLE_SQL}, mine AS (
  SELECT p.*, {CALL_ON} AS call_on, q.topic_key, q.question,
         (p.never OR p.done OR {_BOOKED_SINCE} OR {_ON_A_CALL}) AS hidden
  FROM people p LEFT JOIN LATERAL (
    SELECT o.topic_key, o.question_redacted AS question FROM knowledge_gap_occurrences o
    WHERE o.call_id = p.call_id ORDER BY o.created_at, o.id LIMIT 1) q ON true
  WHERE {_MINE}),
placed AS (
  SELECT m.*, CASE WHEN m.call_on = {_TODAY} THEN 1 WHEN m.call_on < {_TODAY} THEN 2
    WHEN m.call_on > {_TODAY} THEN 6 WHEN m.grp = 'interested' THEN 3
    WHEN m.question IS NOT NULL THEN 4 ELSE 5 END AS place
  FROM mine m)
SELECT m.id, m.lead_id, m.name, m.phone_e164, m.place, m.call_on, m.call_back_at, m.call_id, m.at,
       COALESCE(w.question, m.question) AS question, {shown_note("k", "summary")} AS summary,
       (SELECT count(*) FROM placed h WHERE NOT h.hidden) AS waiting,
       (SELECT count(*) FROM placed h WHERE h.hidden) AS hidden
FROM placed m LEFT JOIN calls k ON k.id = m.call_id
LEFT JOIN teach_questions w ON w.question_key = m.topic_key
WHERE NOT m.hidden
ORDER BY m.place, m.call_on NULLS LAST, m.call_back_at NULLS LAST, m.at DESC NULLS LAST, m.id
LIMIT :limit
"""
#: How many of this campaign's people the member has written a result for.
_DONE_SQL: Final = text(
    "SELECT count(DISTINCT m.contact_id) FROM campaign_people_marks m WHERE m.campaign_id = :cid "
    "AND m.kind = 'result' AND m.undone_at IS NULL AND m.by_user_id = CAST(:me AS uuid)"
)
_PLACES: Final[dict[int, Place]] = {
    1: "asked",
    2: "overdue",
    3: "interested",
    4: "question",
    5: "rest",
    6: "later",
}


@dataclass(frozen=True, slots=True)
class MyPerson:
    id: UUID
    lead_id: UUID | None
    name: str | None
    phone_e164: str
    place: Place
    #: The day and, where they gave one, the time they asked for.
    call_on: date | None
    call_at: datetime | None
    #: What they asked that nobody answered; to be answered first.
    question: str | None
    points: list[str]
    call_id: UUID | None
    called_at: datetime | None


@dataclass(frozen=True, slots=True)
class MyCalls:
    done: int
    #: Still to call, `people` being the first of them.
    waiting: int
    #: Given to them and left out now: on the do-not-call list, booked, or on a call.
    left_out: int
    people: list[MyPerson]


async def read(session: AsyncSession, campaign: Campaign, *, me: UUID, limit: int) -> MyCalls:
    given = {**campaign.params, "me": me, "limit": limit}
    rows: list[Any] = list((await session.execute(text(_LIST_SQL), given)).all())
    done = int(await session.scalar(_DONE_SQL, {"cid": campaign.id, "me": me}) or 0)
    questions = await quotes_shown(session, [r.question for r in rows])
    return MyCalls(
        done=done,
        waiting=int(rows[0].waiting) if rows else 0,
        left_out=int(rows[0].hidden) if rows else await _hidden(session, given),
        people=[
            MyPerson(
                id=r.id,
                lead_id=r.lead_id,
                name=" ".join(str(r.name).split()) if r.name else None,
                phone_e164=str(r.phone_e164),
                place=_PLACES[int(r.place)],
                call_on=r.call_on,
                call_at=r.call_back_at,
                question=quote(questions, r.question),
                points=_points(r.summary),
                call_id=r.call_id,
                called_at=r.at,
            )
            for r in rows
        ],
    )


async def _hidden(session: AsyncSession, given: dict[str, Any]) -> int:
    """Everybody given to them is left out now, so no row carried the count."""
    return int(
        await session.scalar(
            text(f"{PEOPLE_SQL} SELECT count(*) FROM people p WHERE {_MINE}"), given
        )
        or 0
    )


def _points(summary: str | None) -> list[str]:
    said = " ".join((redacted_summary(summary) or "").split())
    return [line for line in SENTENCE_END.split(said) if line][:POINTS]


__all__ = ["POINTS", "MyCalls", "MyPerson", "Place", "read"]
