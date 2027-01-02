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

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from functools import cache
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import TextClause, text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.call_outcomes import outcome_lead_move
from apps.api.callbacks.service import ASKED_SQL
from apps.api.core.settings import get_settings
from apps.api.crm.goal_reached import reached_goal_sql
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
#: The same of somebody on a campaign's list (`campaign_contacts.waiting_rule`).
CAMPAIGN_RULES: Final[dict[HoldReason, str]] = {
    "their_time": "their_time_first",
    "quiet": "quiet_time",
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
    "k.refusal_reason, ce.campaign_answer ->> 'group' AS answer, "
    "coalesce(c.business_outcomes, l.business_outcomes, a.business_outcomes) AS outcomes, "
    f"{reached_goal_sql('k')} AS reached_goal "
    "FROM calls k JOIN agents a ON a.id = k.agent_id "
    "LEFT JOIN call_extractions ce ON ce.call_id = k.id "
    "LEFT JOIN campaigns c ON c.id = k.campaign_id "
    "LEFT JOIN inbound_lines l ON l.id = k.inbound_line_id WHERE k.id = :cid"
)


#: The call-back `s` they asked for is still to be made, or is being made. One whose call is over
#: reads `dialing` until the next tick, and waits for nothing any more. Nor does one that will not
#: be made: its campaign has ended, or is paused with the time they named gone by. Counted, it
#: would hold them for as long as the pause lasts.
ASKED_WAITS_SQL: Final = (
    f"({ASKED_SQL} AND (s.status = 'scheduled' OR (s.status = 'dialing' AND NOT EXISTS ("
    "SELECT 1 FROM calls k WHERE k.id = s.last_call_id "
    "AND k.status NOT IN ('queued', 'ringing', 'in_progress')))) "
    "AND NOT EXISTS (SELECT 1 FROM calls ak JOIN campaigns ac ON ac.id = ak.campaign_id "
    "WHERE ak.id = s.source_call_id AND (ac.status = 'cancelled' OR ac.archived_at IS NOT NULL "
    "OR (ac.status = 'paused' AND s.requested_at <= now()))))"
)


def another_request_sql(run: str) -> str:
    """The run `run` (its id, as SQL) began with a request of its own: an entry that came in after
    they asked for the call-back `s`, through another source than the one they had come in through
    by then. Nobody has talked with them about it yet, and the call they were promised is about the
    other one. The same form again is the same request, and so is a first entry after a call they
    made themselves."""
    return (
        f"EXISTS (SELECT 1 FROM follow_up_runs mine WHERE mine.id = {run} "
        "AND starts_with(mine.trigger_ref, 'delivery:') AND mine.created_at > s.booked_at "
        "AND split_part(mine.trigger_ref, ':', 2) <> (SELECT split_part(was.trigger_ref, ':', 2) "
        "  FROM follow_up_runs was WHERE was.phone_e164 = s.phone_e164 "
        "  AND starts_with(was.trigger_ref, 'delivery:') AND was.created_at <= s.booked_at "
        "  ORDER BY was.created_at DESC, was.id DESC LIMIT 1) "
        "AND NOT EXISTS (SELECT 1 FROM follow_up_run_events t WHERE t.run_id = mine.id "
        "  AND t.kind = 'call' AND t.result = 'answered'))"
    )


#: When the call-backs `s` they asked for are due, the first of them.
_THEIR_TIME: Final = "min(greatest(s.requested_at, coalesce(s.next_attempt_at, s.requested_at)))"


def their_time_sql(run: str, phone: str) -> str:
    """The time a run waits for: the first call-back its person asked for, but for one that is about
    another request of theirs."""
    return (
        f"(SELECT {_THEIR_TIME} FROM scheduled_callbacks s WHERE s.phone_e164 = {phone} "
        f"AND {ASKED_WAITS_SQL} AND NOT {another_request_sql(run)})"
    )


async def undecided(session: AsyncSession, call_id: UUID) -> bool:
    """They talked with the business on this call and left it open (docs/FOLLOW-UPS.md)."""
    row = (await session.execute(_UNDECIDED_SQL, {"cid": call_id})).first()
    if row is None or not row.spoke or row.ends is not None or row.reached_goal:
        return False
    if row.outcome_tag in (MISSED, "hung_up_early", "call_back_booked"):
        return False
    move = outcome_lead_move(row.outcomes, row.business_outcome)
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
#: `:mine` is the call the asking run itself made, whose own message may follow it. `:campaign` is
#: the campaign that asks, whose own calls are spaced by its own tries.
#: The events are read by all their leads at once: joined one lead at a time, a plan made without
#: fresh statistics reads the account's whole timeline for each.
LAST_HEARD_SQL: Final = (
    "WITH who AS MATERIALIZED (SELECT id, phone_e164 FROM leads WHERE phone_e164 = ANY(:phones)) "
    "SELECT heard.phone, max(heard.at) AS at FROM ("
    "SELECT k.to_e164 AS phone, coalesce(k.ended_at, k.started_at, k.created_at) AS at "
    "FROM calls k "
    "WHERE k.to_e164 = ANY(:phones) AND k.direction = 'outbound' AND k.created_at > :since "
    "AND NOT k.placed_by_person AND NOT k.trial_call AND NOT k.paid_test_call "
    "AND k.id IS DISTINCT FROM CAST(:mine AS uuid) AND (CAST(:campaign AS uuid) IS NULL "
    "  OR k.campaign_id IS DISTINCT FROM CAST(:campaign AS uuid)) "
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

_ASKED_FOR_SQL: Final = text(f"SELECT {their_time_sql('CAST(:rid AS uuid)', ':phone')}")
#: The same questions for everybody a campaign is about to call, in one read.
_CAMPAIGN_HOLDS_SQL: Final = text(
    f"SELECT 'asked' AS what, s.phone_e164 AS phone, {_THEIR_TIME} AS at "
    f"FROM scheduled_callbacks s WHERE s.phone_e164 = ANY(:phones) AND {ASKED_WAITS_SQL} "
    "GROUP BY s.phone_e164 "
    f"UNION ALL SELECT 'heard', told.phone, told.at FROM ({LAST_HEARD_SQL}) told "
    "UNION ALL SELECT 'contacting', o.phone_e164, max(e.at) FROM follow_up_runs o "
    "JOIN follow_up_run_events e ON e.run_id = o.id WHERE o.phone_e164 = ANY(:phones) "
    "AND o.status = 'running' AND e.kind = 'contacting' AND e.step_id = o.step_id "
    "AND e.at > :contacting_since GROUP BY o.phone_e164"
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
        text(LAST_HEARD_SQL),
        {"phones": list(phones), "since": since, "mine": mine, "campaign": None},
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

    A call they asked for comes first, unless this run is another request of theirs
    (`another_request_sql`). `they_came`: this is the first call to somebody who has just turned to
    the business, whom quiet time does not hold. `after_call`: the run's own last call, when this is
    the message after it."""
    asked: Any = await session.scalar(_ASKED_FOR_SQL, {"phone": phone_e164, "rid": run_id})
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


async def campaign_holds(
    session: AsyncSession,
    *,
    campaign_id: UUID,
    phones: Collection[str],
    came: Collection[str],
    now: datetime,
) -> dict[str, Hold]:
    """What comes before this campaign's next try of each of these people, by number; whoever has
    nothing is left out. `came`: those of them who have just asked for it on a form of the
    campaign's, whom quiet time does not hold.

    Somebody on a call with the business now is the dial gate's to refuse, in its own words."""
    if not phones:
        return {}
    quiet = quiet_hours()
    rows = await session.execute(
        _CAMPAIGN_HOLDS_SQL,
        {
            "phones": list(phones),
            "since": now - quiet,
            "mine": None,
            "campaign": campaign_id,
            "contacting_since": now - CONTACTING_FOR,
        },
    )
    holds: dict[str, Hold] = {}
    for what, phone, at in rows.all():
        found = (
            Hold(max(at, now) + AFTER_THEIR_TIME, "their_time")
            if what == "asked"
            else Hold(at + (quiet if what == "heard" else CONTACTING_FOR), "quiet")
        )
        if what != "asked" and (phone in came or not quiet or found.until <= now):
            continue
        held = holds.get(phone)
        # Their own time speaks first, and the later of two quiet times after it.
        if (
            held is None
            or (found.why, held.why) == ("their_time", "quiet")
            or (found.why == held.why and found.until > held.until)
        ):
            holds[phone] = found
    return holds


async def stand_aside(session: AsyncSession, callback_id: UUID, why: HoldReason) -> None:
    """Say on a call booked for after what comes first that it waits for it: the list of waiting
    calls reads it, and `let_go` finds it."""
    await session.execute(
        text(
            "UPDATE scheduled_callbacks SET last_refusal_rule = :rule, "
            "last_refusal_reason = :reason WHERE id = :id AND status = 'scheduled'"
        ),
        {"id": callback_id, "rule": HELD_RULE, "reason": HELD_REASONS[why]},
    )


# --- what it waited for is gone ---------------------------------------------------------------

#: Each of these passes over a row somebody else holds: a run is locked before its person's
#: call-backs everywhere else, and waiting for one here could deadlock with it.
_LET_RUNS_GO: Final = text(
    "UPDATE follow_up_runs SET wake_at = now(), updated_at = now() WHERE id IN ("
    "SELECT r.id FROM follow_up_runs r WHERE r.phone_e164 = ANY(:phones) AND r.status = 'waiting' "
    "AND r.waiting_call_id IS NULL AND r.wake_at > now() AND EXISTS (SELECT 1 "
    "  FROM follow_up_run_events e WHERE e.run_id = r.id AND e.step_id = r.step_id "
    "  AND e.attempt = r.attempt AND e.kind = 'held_back' AND e.result = 'their_time') "
    "AND NOT EXISTS (SELECT 1 FROM follow_up_run_events e WHERE e.run_id = r.id "
    "  AND e.step_id = r.step_id AND e.kind = 'timed') FOR UPDATE OF r SKIP LOCKED)"
)
_LET_CALLS_GO: Final = text(
    "UPDATE scheduled_callbacks SET requested_at = least(requested_at, :at), "
    "next_attempt_at = :at, grace_from = :at, last_refusal_rule = NULL, "
    "last_refusal_reason = NULL, updated_at = now() WHERE id IN (SELECT s.id "
    "FROM scheduled_callbacks s WHERE s.phone_e164 = ANY(:phones) AND s.status = 'scheduled' "
    "AND s.last_refusal_rule = :rule AND s.last_refusal_reason = :reason FOR UPDATE SKIP LOCKED)"
)
_HELD_ON_LISTS: Final = text(
    "SELECT cc.id, cc.campaign_id, cc.phone_e164, cc.form_asked_at IS NOT NULL "
    "AND cc.attempts = 0 AS came FROM campaign_contacts cc WHERE cc.phone_e164 = ANY(:phones) "
    "AND cc.status = 'pending' AND cc.waiting_rule = :rule ORDER BY cc.id FOR UPDATE SKIP LOCKED"
)


async def let_go(session: AsyncSession, callback_ids: Collection[UUID]) -> None:
    """These call-backs were called off, moved or ended: whatever waited for one somebody asked for
    waits no longer for a time nobody will call at. Call it after the row has changed, in the same
    transaction.

    Nothing is rung sooner than another rule allows: each of them was due when it was held, and is
    asked everything again before it goes."""
    found = await session.execute(
        text(
            "SELECT DISTINCT s.phone_e164 FROM scheduled_callbacks s "
            f"WHERE s.id = ANY(:ids) AND {ASKED_SQL}"
        ),
        {"ids": list(callback_ids)},
    )
    phones = [str(one) for one in found.scalars()]
    if not phones:
        return
    # Imported here: the account's hours reach this module.
    from apps.api.ingest.lead_policy import align, load_plan

    now = datetime.now(UTC)
    await session.execute(_LET_RUNS_GO, {"phones": phones})
    await session.execute(
        _LET_CALLS_GO,
        {
            "phones": phones,
            "at": align(await load_plan(session), now) or now,
            "rule": HELD_RULE,
            "reason": HELD_REASONS["their_time"],
        },
    )
    waiting = (
        await session.execute(
            _HELD_ON_LISTS, {"phones": phones, "rule": CAMPAIGN_RULES["their_time"]}
        )
    ).all()
    for campaign_id in dict.fromkeys(one.campaign_id for one in waiting):
        await _wait_for_what_is_left(
            session, campaign_id, [one for one in waiting if one.campaign_id == campaign_id], now
        )


async def _wait_for_what_is_left(
    session: AsyncSession, campaign_id: UUID, people: Sequence[Any], now: datetime
) -> None:
    """Give these people of a campaign the wait they have now: another call they asked for, the
    quiet time, or none, which for somebody never tried is their turn on the list."""
    from apps.api.campaigns.waiting import waiting_reason

    holds = await campaign_holds(
        session,
        campaign_id=campaign_id,
        phones=[one.phone_e164 for one in people],
        came=[one.phone_e164 for one in people if one.came],
        now=now,
    )
    for one in people:
        hold = holds.get(one.phone_e164)
        rule = None if hold is None else CAMPAIGN_RULES[hold.why]
        await session.execute(
            text(
                "UPDATE campaign_contacts SET next_attempt_at = coalesce(CAST(:until AS "
                "timestamptz), CASE WHEN attempts = 0 THEN NULL ELSE now() END), "
                "waiting_rule = :rule, waiting_reason = :why, updated_at = now() WHERE id = :id"
            ),
            {
                "id": one.id,
                "until": None if hold is None else hold.until,
                "rule": rule,
                "why": None if rule is None else waiting_reason(rule),
            },
        )


__all__ = [
    "AFTER_THEIR_TIME",
    "ASKED_WAITS_SQL",
    "CAMPAIGN_RULES",
    "ENDS_SQL",
    "HELD_REASONS",
    "HELD_RULE",
    "SPOKE_SQL",
    "Hold",
    "HoldReason",
    "LeaveReason",
    "another_request_sql",
    "campaign_holds",
    "ended_by_call",
    "hold_person",
    "hold_until",
    "last_heard",
    "let_go",
    "may_start_deciding",
    "quiet_hours",
    "stand_aside",
    "their_time_sql",
    "undecided",
    "why_leave_alone",
]
