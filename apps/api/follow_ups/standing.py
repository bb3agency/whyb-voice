"""Where one person stands with the business, asked before a Follow-up calls or writes to them
(D-1418, docs/FOLLOW-UPS.md "People first").

Two questions, both answered at the moment and never remembered:

* `why_leave_alone`: has something ended it? They booked, said no or asked for a person since the
  run began, or a colleague has them. The run ends.
* `hold_until`: does something come first? A call they asked for, or a contact of ours a short while
  ago. The step is taken again then.

What a call meant is read from facts about it and from how far its outcome moves somebody, never
from an outcome's name, as `campaigns/sorted_people` reads a campaign's calls.
"""

from __future__ import annotations

from collections.abc import Collection
from dataclasses import dataclass
from datetime import datetime, timedelta
from functools import cache
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import TextClause, text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.call_outcomes import outcome_lead_move
from apps.api.callbacks.service import ASKED_SQL
from apps.api.core.settings import get_settings
from apps.api.crm.outcomes import said_no_sql, unserved_sql
from apps.api.follow_ups.models import MISSED

LeaveReason = Literal["booked", "said_no", "asked_for_person", "with_colleague"]
HoldReason = Literal["their_time", "quiet"]

#: How soon a step held behind a call they asked for is asked about again once its time has come.
AFTER_THEIR_TIME: Final = timedelta(minutes=30)
#: How long a message being sent holds back another of the same person.
CONTACTING_FOR: Final = timedelta(minutes=5)
#: How long a call nobody has closed is taken to be on still.
_ON_FOR: Final = timedelta(minutes=30)

#: What a waiting call says while it stands aside (`scheduled_callbacks.last_refusal_*`).
HELD_RULE: Final = "stood_aside"
HELD_REASONS: Final[dict[HoldReason, str]] = {
    "their_time": "They asked for a call at another time, so this one waits for that.",
    "quiet": "They heard from you a short while ago, so this call waits a little.",
}


@dataclass(frozen=True, slots=True)
class Hold:
    until: datetime
    why: HoldReason


# --- what a call meant -----------------------------------------------------------------------

#: The call `k` was a conversation with a real person: no test, no played message, no fault of ours.
SPOKE_SQL: Final = (
    "(k.status = 'completed' AND k.played_s IS NULL AND NOT k.trial_call AND NOT k.paid_test_call "
    f"AND NOT {unserved_sql('k')})"
)
#: What the call `k` ended for a Follow-up, its reading `ce` beside it; NULL when it ended nothing.
ENDS_SQL: Final = (
    f"CASE WHEN NOT {SPOKE_SQL} THEN NULL "
    f"WHEN {said_no_sql('k')} OR ce.campaign_answer ->> 'group' = 'not_interested' THEN 'said_no' "
    "WHEN k.refusal_reason = 'wants_person' OR EXISTS (SELECT 1 FROM handoff_attempts h "
    "WHERE h.source_call_id = k.id) THEN 'asked_for_person' END"
)


async def ended_by_call(session: AsyncSession, call_id: UUID) -> LeaveReason | None:
    """What this finished call ends for its person's Follow-ups."""
    found: LeaveReason | None = await session.scalar(
        text(
            f"SELECT {ENDS_SQL} FROM calls k LEFT JOIN call_extractions ce ON ce.call_id = k.id "
            "WHERE k.id = :cid"
        ),
        {"cid": call_id},
    )
    return found


_UNDECIDED_SQL: Final = text(
    f"SELECT {SPOKE_SQL} AS spoke, {ENDS_SQL} AS ends, k.outcome_tag, k.business_outcome, "
    "k.goal_reached, k.refusal_reason, ce.campaign_answer ->> 'group' AS answer, "
    "coalesce(c.business_outcomes, l.business_outcomes, a.business_outcomes) AS outcomes, "
    "EXISTS (SELECT 1 FROM appointments ap WHERE ap.source_call_id = k.id "
    "  AND ap.state <> 'cancelled') AS booked_on_it "
    "FROM calls k JOIN agents a ON a.id = k.agent_id "
    "LEFT JOIN call_extractions ce ON ce.call_id = k.id "
    "LEFT JOIN campaigns c ON c.id = k.campaign_id "
    "LEFT JOIN inbound_lines l ON l.id = k.inbound_line_id WHERE k.id = :cid"
)


#: The call-back `s` they asked for is still to be made, or is being made. One whose call is over
#: reads `dialing` until the next tick, and waits for nothing any more.
ASKED_WAITS_SQL: Final = (
    f"({ASKED_SQL} AND (s.status = 'scheduled' OR (s.status = 'dialing' AND NOT EXISTS ("
    "SELECT 1 FROM calls k WHERE k.id = s.last_call_id "
    "AND k.status NOT IN ('queued', 'ringing', 'in_progress')))))"
)


async def undecided(session: AsyncSession, call_id: UUID) -> bool:
    """They talked with the business on this call and left it open (docs/FOLLOW-UPS.md)."""
    row = (await session.execute(_UNDECIDED_SQL, {"cid": call_id})).first()
    if row is None or not row.spoke or row.ends is not None or row.booked_on_it:
        return False
    if row.outcome_tag in (MISSED, "hung_up_early", "call_back_booked"):
        return False
    move = outcome_lead_move(row.outcomes, row.business_outcome)
    met = row.goal_reached == "yes" or (move == "hot" and row.goal_reached != "no")
    if met:
        return False
    if row.answer is not None:
        return bool(row.answer == "undecided")
    return move == "interested" or row.refusal_reason == "busy_now"


async def may_start_deciding(
    session: AsyncSession, *, tenant_id: UUID, phone_e164: str, now: datetime
) -> bool:
    """Whether "Still deciding" has anything to do for them: they agreed to WhatsApp, and no booking
    or call they asked for lies ahead, which would decide it first."""
    # Imported here: taking a lead in reaches this module.
    from apps.api.compliance.consent import read_messaging_consent

    ahead = await session.scalar(
        text(
            "SELECT EXISTS (SELECT 1 FROM appointments WHERE phone_e164 = :phone "
            "AND state NOT IN ('cancelled', 'arrived') AND starts_at > :now) OR EXISTS ("
            "SELECT 1 FROM scheduled_callbacks s WHERE s.phone_e164 = :phone "
            f"AND {ASKED_WAITS_SQL})"
        ),
        {"phone": phone_e164, "now": now},
    )
    if ahead:
        return False
    consent = await read_messaging_consent(session, tenant_id=tenant_id, raw_phone=phone_e164)
    return consent.messageable


# --- has something ended it ------------------------------------------------------------------


@cache
def _leave_sql() -> TextClause:
    # Imported here: giving somebody to a colleague reaches the CRM, which reaches this module.
    from apps.api.crm.handing import with_somebody_sql

    return text(
        "SELECT CASE "
        f"WHEN {with_somebody_sql('r.phone_e164')} THEN 'with_colleague' "
        "WHEN EXISTS (SELECT 1 FROM appointments ap WHERE ap.phone_e164 = r.phone_e164 "
        "  AND ap.state <> 'cancelled' AND (ap.created_at >= r.created_at "
        "    OR (NOT :named AND ap.source_call_id = r.last_call_id))) THEN 'booked' "
        "ELSE (SELECT said.ends FROM (SELECT "
        f"{ENDS_SQL} AS ends, {SPOKE_SQL} AND k.outcome_tag IS NOT NULL "
        "    AND k.outcome_tag <> 'hung_up_early' AS talked, k.created_at, k.id FROM calls k "
        "  LEFT JOIN call_extractions ce ON ce.call_id = k.id "
        "  WHERE (k.to_e164 = r.phone_e164 OR k.from_e164 = r.phone_e164 OR k.lead_id = r.lead_id) "
        "  AND (k.created_at >= r.created_at OR (NOT :named AND k.id = r.last_call_id))) said "
        "  WHERE said.ends IS NOT NULL OR said.talked "
        "  ORDER BY said.created_at DESC, said.id DESC LIMIT 1) END "
        "FROM follow_up_runs r WHERE r.id = :rid"
    )


async def why_leave_alone(
    session: AsyncSession, run_id: UUID, *, for_a_result: bool
) -> LeaveReason | None:
    """What ended it for this run's person since it began, or None.

    The latest call that said anything speaks: somebody who said no and then rang to go on has not
    said no any more. `for_a_result`: its owner made this Follow-up for calls with a named result,
    so the very call that started it does not end it."""
    found: LeaveReason | None = await session.scalar(
        _leave_sql(), {"rid": run_id, "named": for_a_result}
    )
    return found


# --- does something come first ----------------------------------------------------------------

#: When each of these people last heard from the business without asking: a call of ours they picked
#: up, and a message that went. Calls a person pressed for are not automatic.
#: `:mine` is the call the asking run itself made, whose own message may follow it.
#: The events are read by all their leads at once: joined one lead at a time, a plan made without
#: fresh statistics reads the account's whole timeline for each.
LAST_HEARD_SQL: Final = (
    "WITH who AS MATERIALIZED (SELECT id, phone_e164 FROM leads WHERE phone_e164 = ANY(:phones)) "
    "SELECT heard.phone, max(heard.at) AS at FROM ("
    "SELECT k.to_e164 AS phone, coalesce(k.ended_at, k.started_at, k.created_at) AS at "
    "FROM calls k "
    "WHERE k.to_e164 = ANY(:phones) AND k.direction = 'outbound' AND k.created_at > :since "
    "AND NOT k.placed_by_person AND NOT k.trial_call AND NOT k.paid_test_call "
    "AND k.id IS DISTINCT FROM CAST(:mine AS uuid) "
    f"AND k.status = 'completed' AND NOT {unserved_sql('k')} "
    "UNION ALL SELECT who.phone_e164, told.created_at FROM (SELECT e.lead_id, e.created_at "
    "FROM lead_events e WHERE e.lead_id = ANY(ARRAY(SELECT id FROM who)) "
    "AND e.type = 'notification' AND e.created_at > :since "
    "AND e.payload ->> 'channel' = 'whatsapp' AND e.payload ->> 'status' = 'sent' "
    "AND (left(e.actor, 10) = 'follow-up:' OR e.payload ->> 'kind' <> 'client_follow_up') "
    "OFFSET 0) told JOIN who ON who.id = told.lead_id "
    "UNION ALL SELECT a.phone_e164, m.sent_at FROM appointments a "
    "JOIN appointment_messages m ON m.appointment_id = a.id WHERE a.phone_e164 = ANY(:phones) "
    "AND m.status = 'sent' AND m.sent_at > :since) heard GROUP BY heard.phone"
)

_ASKED_FOR_SQL: Final = text(
    "SELECT min(greatest(s.requested_at, coalesce(s.next_attempt_at, s.requested_at))) "
    f"FROM scheduled_callbacks s WHERE s.phone_e164 = :phone AND {ASKED_WAITS_SQL}"
)

#: A call with this person is on, or a message to them from another run is leaving, right now.
_CONTACTING_SQL: Final = text(
    "SELECT EXISTS (SELECT 1 FROM follow_up_runs o JOIN follow_up_run_events e ON e.run_id = o.id "
    "WHERE o.phone_e164 = :phone AND o.id <> :rid AND o.status = 'running' "
    "AND e.kind = 'contacting' AND e.step_id = o.step_id AND e.at > :since) "
    "OR EXISTS (SELECT 1 FROM calls k WHERE (k.to_e164 = :phone OR k.from_e164 = :phone) "
    "AND k.status IN ('queued', 'ringing', 'in_progress') AND k.created_at > :on_since)"
)


async def hold_person(session: AsyncSession, phone_e164: str) -> None:
    """One contact of a person is decided at a time, until the transaction ends. Taken before their
    run is locked, never after: the call-back tick holds it while it dials."""
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
        {"key": f"follow-up-contact:{phone_e164}"},
    )


def quiet_hours() -> timedelta:
    return timedelta(hours=get_settings().follow_up_quiet_hours)


async def last_heard(
    session: AsyncSession, phones: Collection[str], *, since: datetime, mine: UUID | None = None
) -> dict[str, datetime]:
    if not phones:
        return {}
    rows = await session.execute(
        text(LAST_HEARD_SQL), {"phones": list(phones), "since": since, "mine": mine}
    )
    return {str(phone): at for phone, at in rows.all()}


async def hold_until(
    session: AsyncSession,
    *,
    run_id: UUID,
    phone_e164: str,
    now: datetime,
    they_came: bool,
    after_call: UUID | None = None,
) -> Hold | None:
    """What comes before this run's next call or message, or None when it may go now.

    `they_came`: this is the first call to somebody who has just turned to the business, whom quiet
    time does not hold. `after_call`: the run's own last call, when this is the message after it."""
    asked: Any = await session.scalar(_ASKED_FOR_SQL, {"phone": phone_e164})
    if asked is not None:
        return Hold(max(asked, now) + AFTER_THEIR_TIME, "their_time")
    if they_came or not quiet_hours():
        return None
    if await session.scalar(
        _CONTACTING_SQL,
        {
            "phone": phone_e164,
            "rid": run_id,
            "since": now - CONTACTING_FOR,
            "on_since": now - _ON_FOR,
        },
    ):
        return Hold(now + CONTACTING_FOR, "quiet")
    heard = await last_heard(session, [phone_e164], since=now - quiet_hours(), mine=after_call)
    at = heard.get(phone_e164)
    if at is None or at + quiet_hours() <= now:
        return None
    return Hold(at + quiet_hours(), "quiet")


__all__ = [
    "AFTER_THEIR_TIME",
    "ASKED_WAITS_SQL",
    "ENDS_SQL",
    "HELD_REASONS",
    "HELD_RULE",
    "SPOKE_SQL",
    "Hold",
    "HoldReason",
    "LeaveReason",
    "ended_by_call",
    "hold_person",
    "hold_until",
    "last_heard",
    "may_start_deciding",
    "quiet_hours",
    "undecided",
    "why_leave_alone",
]
