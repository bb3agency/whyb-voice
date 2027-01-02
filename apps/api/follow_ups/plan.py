"""One person's plan: what is next and why, what has happened, what follows, and the changes the
business makes to it by hand (D-1418, docs/FOLLOW-UPS.md "People first").

What is next comes from `people.read` for their number alone, so this page and the list say the
same. A change goes through what already makes it: a call back is moved by `swipe.change_callback`,
a call now is `lead_dial.place_lead_call`, and stopping is the runner's own.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST, within_window

from apps.api.appointments import service as bookings
from apps.api.appointments import settings as booking_settings
from apps.api.appointments.rules import next_open
from apps.api.callbacks import on_call
from apps.api.callbacks import service as callbacks
from apps.api.callbacks.service import ASKED_SQL, NOT_A_BOOKINGS_SQL
from apps.api.campaigns import controls
from apps.api.campaigns.forms import note_on_lead
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.crm import swipe
from apps.api.crm.lead_definition import REAL_CALL_SQL
from apps.api.crm.note_language import shown_line, shown_note
from apps.api.crm.notes import SEEN_TO_KIND
from apps.api.crm.outcomes import unserved_sql
from apps.api.crm.service import lead_phone
from apps.api.db.session import session_tenant
from apps.api.follow_ups import deciding, people, runner, service, upcoming
from apps.api.follow_ups import definition as d
from apps.api.follow_ups.models import DECIDING_STARTER
from apps.api.follow_ups.people import Row, Thing
from apps.api.ingest import lead_policy
from apps.workers.redaction import redact

#: What the client reads on a call this page called off.
STOPPED_HERE: Final = "You stopped everything for this person."
CALLED_NOW: Final = "You had them called at once instead."
#: The most of what has happened that one plan shows, the latest.
HAPPENED_MAX: Final = 20

HappenedKind = Literal["arrived", "called", "rang", "message", "asked", "booking", "ended"]
AfterWhen = Literal["books", "undecided", "no_answer", "wants_person", "says_no"]
AfterDoes = Literal["message", "call", "remind", "try_again", "tell_you", "stop", "nothing"]


@dataclass(frozen=True, slots=True)
class Happened:
    kind: HappenedKind
    at: datetime
    call_id: UUID | None = None
    by_name: str | None = None
    #: They talked; False for a call nobody picked up, or a message that did not go.
    reached: bool | None = None
    seconds: int | None = None
    words: str | None = None
    message: str | None = None
    #: The time a call was asked for, or a booking is for.
    for_at: datetime | None = None
    #: What was done to the booking (`appointment_steps.kind`), or why a follow-up ended.
    what: str | None = None
    follow_up: str | None = None


@dataclass(frozen=True, slots=True)
class Said:
    words: str
    call_id: UUID
    at_ms: int | None


@dataclass(frozen=True, slots=True)
class AfterLine:
    does: AfterDoes
    by: upcoming.By | None = None
    at: datetime | None = None
    #: Before a booking's time, or after the call.
    minutes: int | None = None
    days: int | None = None
    message: str | None = None
    #: The booking's message says where to come.
    address: bool = False


@dataclass(frozen=True, slots=True)
class After:
    when: AfterWhen
    does: tuple[AfterLine, ...]


@dataclass(frozen=True, slots=True)
class Plan:
    row: Row
    lead_id: UUID
    #: Planned as well, and behind what is next.
    held: tuple[Thing, ...]
    said: Said | None
    happened: tuple[Happened, ...]
    after: tuple[After, ...]
    world: upcoming.World


async def read(
    session: AsyncSession, *, tenant_id: UUID, lead_id: UUID, now: datetime | None = None
) -> Plan:
    moment = now or datetime.now(UTC)
    phone, name = await lead_phone(session, lead_id)
    found = await people.read(session, tenant_id=tenant_id, now=moment, phone=phone)
    row = next((one for one in found.rows if one.phone_e164 == phone), None)
    if row is None:
        row, _facts = await people.stranger(
            session, tenant_id=tenant_id, now=moment, phone=phone, world=found.world
        )
    row.name = row.name or (" ".join((name or "").split()) or None)
    await people.with_last_talk(session, [row])
    thing = row.next
    return Plan(
        row=row,
        lead_id=lead_id,
        held=tuple(row.things[1:]),
        said=await _said(session, thing),
        happened=await _happened(session, phone=phone, lead_id=lead_id),
        after=await _after(session, thing, found.world, tenant_id=tenant_id),
        world=found.world,
    )


# --- their own words -----------------------------------------------------------------------------


async def _said(session: AsyncSession, thing: Thing | None) -> Said | None:
    """The line in which they asked for the call that is next, redacted, where the reading of that
    call marked one."""
    if thing is None or thing.purpose != "asked" or thing.source_call_id is None:
        return None
    row = (
        await session.execute(
            text(
                f"SELECT {shown_line('t')} AS words, t.start_ms FROM call_extractions ce "
                "JOIN LATERAL jsonb_array_elements(CASE WHEN jsonb_typeof(ce.moments) = 'array' "
                "  THEN ce.moments ELSE '[]'::jsonb END) m ON m ->> 'kind' = 'callback_agreed' "
                "JOIN transcript_turns t ON t.call_id = ce.call_id AND t.speaker = 'caller' "
                "  AND t.idx = (m ->> 'turn_idx')::int "
                "WHERE ce.call_id = :cid AND btrim(coalesce(t.text_redacted, '')) <> '' "
                "ORDER BY t.idx DESC LIMIT 1"
            ),
            {"cid": thing.source_call_id},
        )
    ).first()
    return None if row is None else Said(str(row.words), thing.source_call_id, row.start_ms)


# --- what has happened ---------------------------------------------------------------------------

_HAPPENED_SQL: Final = f"""
SELECT * FROM (
  SELECT 'arrived' AS kind, l.created_at AS at, NULL::uuid AS call_id, NULL AS by_name,
         NULL::boolean AS reached, NULL::int AS seconds, l.source AS words, NULL AS message,
         NULL::timestamptz AS for_at, NULL AS what, NULL AS follow_up
  FROM leads l WHERE l.id = :lid
  UNION ALL
  SELECT CASE WHEN c.direction = 'outbound' THEN 'called' ELSE 'rang' END, c.created_at, c.id,
         a.name, c.status = 'completed' AND NOT {unserved_sql("c")}, c.duration_s,
         coalesce(ce.campaign_answer ->> 'why', {shown_note("c", "next_step")}), NULL, NULL, NULL,
         NULL
  FROM calls c JOIN agents a ON a.id = c.agent_id
  LEFT JOIN call_extractions ce ON ce.call_id = c.id
  WHERE (c.to_e164 = :phone OR c.from_e164 = :phone) AND {REAL_CALL_SQL}
    AND c.not_placed_reason IS NULL AND c.status NOT IN ('queued', 'ringing', 'in_progress')
  UNION ALL
  SELECT 'message', e.created_at, NULL, NULL, e.payload ->> 'status' = 'sent', NULL, NULL,
         e.payload ->> 'template', NULL, e.payload ->> 'rule', NULL
  FROM lead_events e JOIN leads l ON l.id = e.lead_id
  WHERE l.phone_e164 = :phone AND e.type = 'notification'
    AND e.payload ->> 'channel' = 'whatsapp' AND e.payload ->> 'kind' = 'client_follow_up'
  UNION ALL
  SELECT 'message', m.sent_at, NULL, NULL, true, NULL, NULL, NULL, ap.starts_at,
         'booking_' || m.kind, NULL
  FROM appointments ap JOIN appointment_messages m ON m.appointment_id = ap.id
  WHERE ap.phone_e164 = :phone AND m.status = 'sent' AND m.told_by IS NULL
  UNION ALL
  SELECT 'asked', s.booked_at, s.source_call_id, NULL, NULL, NULL, s.note, NULL, s.requested_at,
         NULL, NULL
  FROM scheduled_callbacks s WHERE s.phone_e164 = :phone AND {ASKED_SQL}
    AND left(s.source_execution_id, 12) <> 'asked-again:'
  UNION ALL
  SELECT 'booking', st.at, st.call_id, NULL, NULL, NULL, NULL, NULL,
         coalesce(st.to_at, ap.starts_at), st.kind, NULL
  FROM appointments ap JOIN appointment_steps st ON st.appointment_id = ap.id
  WHERE ap.phone_e164 = :phone AND st.kind IN ('booked', 'moved', 'cancelled', 'arrived', 'coming')
  UNION ALL
  SELECT 'ended', r.ended_at, NULL, NULL, NULL, NULL, NULL, NULL, NULL, r.end_reason, f.name
  FROM follow_up_runs r JOIN follow_ups f ON f.id = r.follow_up_id
  WHERE r.phone_e164 = :phone AND r.status IN ('done', 'stopped')
) all_of_it WHERE at IS NOT NULL ORDER BY at DESC, kind LIMIT :most
"""


async def _happened(session: AsyncSession, *, phone: str, lead_id: UUID) -> tuple[Happened, ...]:
    rows = await session.execute(
        text(_HAPPENED_SQL), {"phone": phone, "lid": lead_id, "most": HAPPENED_MAX}
    )
    found = [
        Happened(
            kind=row.kind,
            at=row.at,
            call_id=row.call_id,
            by_name=row.by_name,
            reached=row.reached,
            seconds=row.seconds,
            words=(redact(str(row.words)).text.strip() or None) if row.words else None,
            message=row.message,
            for_at=row.for_at,
            what=row.what,
            follow_up=row.follow_up,
        )
        for row in rows
    ]
    return tuple(reversed(found))


# --- what follows --------------------------------------------------------------------------------


async def _after(
    session: AsyncSession, thing: Thing | None, world: upcoming.World, *, tenant_id: UUID
) -> tuple[After, ...]:
    """What follows the call that is next, from the rules in force. Nothing for a message, whose
    answer is a tap or words, and nothing for a booking's own call, which Appointments tells."""
    if thing is None or thing.by != "call" or thing.source in ("booking", "campaign"):
        return ()
    found = [
        await _if_they_book(session, tenant_id=tenant_id),
        await _if_undecided(session, thing),
        await _if_no_answer(session, thing, world),
        After("wants_person", (AfterLine("tell_you"), AfterLine("stop"))),
        After("says_no", (AfterLine("stop"),)),
    ]
    return tuple(one for one in found if one is not None)


async def _if_they_book(session: AsyncSession, *, tenant_id: UUID) -> After | None:
    """None for a business that keeps no bookings here."""
    resolved = await booking_settings.resolve(session, tenant_id=tenant_id)
    if not resolved.shown:
        return None
    figures = resolved.figures
    does = []
    if resolved.booked_message_on:
        does.append(AfterLine("message", by="whatsapp", address=resolved.booked_message_address))
    if figures.reminder_on:
        does.append(
            AfterLine(
                "remind",
                by="call" if figures.reminder_by == "call" else "whatsapp",
                minutes=figures.reminder_minutes,
            )
        )
    return After("books", (*does, AfterLine("stop")))


async def _if_undecided(session: AsyncSession, thing: Thing) -> After:
    live = next(
        (
            one
            for one in await runner.live_follow_ups(session, "call_ended")
            if one.starter == DECIDING_STARTER
        ),
        None,
    )
    if live is None:
        return After("undecided", (AfterLine("nothing"),))
    names = (await service.names(session)).templates
    told = (
        (AfterLine("tell_you"),) if any(isinstance(s, d.TellTeamStep) for s in live.steps) else ()
    )
    return After(
        "undecided",
        (
            *(
                AfterLine("message", by="whatsapp", days=day, message=names.get(step.template_id))
                for day, step in deciding.messages_of(live.steps)
            ),
            *told,
        ),
    )


async def _if_no_answer(session: AsyncSession, thing: Thing, world: upcoming.World) -> After:
    platform = get_settings()
    if thing.purpose == "asked":
        tries, minutes, made = platform.asked_call_retries, platform.asked_call_retry_minutes, 0
        key = await session.scalar(
            text("SELECT source_execution_id FROM scheduled_callbacks WHERE id = :id"),
            {"id": thing.callback_id},
        )
        if key is not None and str(key).startswith(callbacks.ASKED_AGAIN_PREFIX):
            made = int(str(key).split(":")[1])
    elif thing.run_id is not None and (run := await runner.load_run(session, thing.run_id)):
        version = await runner.version(session, run.version_id)
        step = d.step_by_id(version.steps, thing.step_id or "")
        if not isinstance(step, d.CallStep):
            return After("no_answer", (AfterLine("nothing"),))
        new = isinstance(version.trigger, d.NewLeadTrigger)
        tries = 0 if new and not world.new_people_again else step.retries
        minutes, made = step.retry_minutes, run.attempt
    else:
        return After("no_answer", (AfterLine("nothing"),))
    at, lines = thing.at, []
    for _ in range(max(tries - made, 0)):
        following = lead_policy.align(world.hours, at + timedelta(minutes=minutes))
        if following is None:
            break
        at = following
        lines.append(AfterLine("try_again", by="call", at=at))
    return After("no_answer", tuple(lines) or (AfterLine("nothing"),))


# --- changing it by hand -------------------------------------------------------------------------


def _changed() -> ProblemError:
    return ProblemError.conflict(
        "next_changed",
        "What comes next for them has changed since you opened this.",
        remediation="Look at it again, then make your change.",
    )


def _nothing_next() -> ProblemError:
    return ProblemError.conflict("nothing_next", "Nothing is planned for them now.")


def _fixed(detail: str) -> ProblemError:
    return ProblemError(
        kind="validation",
        code="next_time_fixed",
        title="This one cannot be changed here",
        detail=detail,
    )


def may_take_a_time(thing: Thing) -> bool:
    """A booking's word follows its booking, and a campaign's call its campaign."""
    return thing.source in ("follow_up", "call_back")


async def _next_as_seen(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    lead_id: UUID,
    token: str | None,
    now: datetime,
    hold: bool = True,
) -> Thing:
    phone, _name = await lead_phone(session, lead_id)
    if hold:
        await runner.hold_for_phones(session, phones=[phone])
    found = await people.read(session, tenant_id=tenant_id, now=now, phone=phone)
    thing = next((row.next for row in found.rows if row.phone_e164 == phone), None)
    if thing is None:
        raise _nothing_next()
    if token is not None and token != thing.token:
        raise _changed()
    return thing


async def change_next(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    lead_id: UUID,
    token: str,
    at: datetime | None,
    call_instead: bool,
    now: datetime | None = None,
) -> None:
    """Give what is next another time, or make a call of a message."""
    moment = now or datetime.now(UTC)
    thing = await _next_as_seen(
        session, tenant_id=tenant_id, lead_id=lead_id, token=token, now=moment
    )
    if not may_take_a_time(thing):
        raise _fixed("Move the booking, or change the campaign.")
    when = at or thing.at
    swipe.check_schedule_time(
        max(when, moment + swipe.MIN_LEAD_TIME) if at is None else when, now=moment
    )
    if call_instead:
        if thing.by == "call":
            raise _fixed("This is a call already.")
        await _call_instead(session, thing, tenant_id=tenant_id, lead_id=lead_id, at=when)
        return
    if thing.callback_id is not None:
        answer = await swipe.change_callback(
            session, tenant_id=tenant_id, callback_id=thing.callback_id, change="move", at=when
        )
        if answer.status == "blocked":
            raise _fixed(answer.reason or "The calling rules do not allow that time.")
        if answer.status != "moved":
            raise _changed()
        return
    await _wake_then(session, thing, when)


async def _wake_then(session: AsyncSession, thing: Thing, at: datetime) -> None:
    """A message of a Follow-up, sent at another time: its run wakes then, at the message itself or
    at the wait that leads to it."""
    step_id = await _wakes_at(session, thing)
    done = await session.execute(
        text(
            "UPDATE follow_up_runs SET step_id = :step, wake_at = :at, updated_at = now() "
            "WHERE id = :rid AND status = 'waiting' AND waiting_call_id IS NULL "
            "AND :at < started_at + make_interval(days => coalesce((SELECT (v.settings "
            "->> 'max_days')::int FROM follow_up_versions v WHERE v.id = version_id), 14)) "
            "RETURNING id"
        ),
        {"rid": thing.run_id, "step": step_id, "at": at},
    )
    if done.first() is None:
        raise _fixed("The follow-up is over by then. Choose an earlier time.")
    # Somebody chose this time, so a call-back called off later does not bring it forward
    # (`standing.let_go`).
    run = None if thing.run_id is None else await runner.load_run(session, thing.run_id)
    if run is not None:
        await runner.record(session, run, step_id=run.step_id, kind="timed", result="by_hand")


async def _wakes_at(session: AsyncSession, thing: Thing) -> str | None:
    """The message, but where the team is told, a colleague given them or a stage set on the way to
    it: moved straight to the message, the run would leave those out without a word."""
    run = None if thing.run_id is None else await runner.load_run(session, thing.run_id)
    if run is None or run.step_id == thing.step_id:
        return thing.step_id
    steps = (await runner.version(session, run.version_id)).steps
    step = d.step_by_id(steps, run.step_id)
    if not isinstance(step, d.WaitStep) or step.until_field is not None:
        return thing.step_id
    on_the_way = step.next
    while on_the_way is not None and on_the_way != thing.step_id:
        following = d.step_by_id(steps, on_the_way)
        if not isinstance(following, d.TellTeamStep | d.AssignStep | d.SetStatusStep):
            return thing.step_id
        on_the_way = following.next
    return run.step_id


async def _call_instead(
    session: AsyncSession, thing: Thing, *, tenant_id: UUID, lead_id: UUID, at: datetime
) -> None:
    """A call in place of a message: booked as any call a person sets up, and the run goes on as if
    that message had not gone."""
    booked = await swipe.schedule_lead_callback(
        session, tenant_id=tenant_id, lead_id=lead_id, at=at, note=None
    )
    if booked.status == "blocked":
        raise _fixed(booked.blocked_reason or "The calling rules do not allow this call.")
    run = None if thing.run_id is None else await runner.load_run(session, thing.run_id, lock=True)
    if run is None or run.status != "waiting" or thing.step_id is None:
        raise _changed()
    await session.execute(
        text("UPDATE follow_up_runs SET step_id = :step WHERE id = :rid"),
        {"rid": run.id, "step": thing.step_id},
    )
    at_message = await runner.load_run(session, run.id)
    assert at_message is not None
    await runner.record(
        session,
        at_message,
        step_id=thing.step_id,
        kind="whatsapp",
        result="not_sent:called_instead",
    )
    version = await runner.version(session, run.version_id)
    await runner.advance(session, at_message, version.steps, exit_name="not_sent")


@dataclass(frozen=True, slots=True)
class CalledNow:
    status: Literal["moved", "queued", "blocked"]
    reason: str | None = None
    call_id: UUID | None = None


async def call_now(
    session: AsyncSession,
    *,
    principal: Principal,
    lead_id: UUID,
    token: str | None,
    idempotency_key: str,
    ip: str | None = None,
    now: datetime | None = None,
) -> CalledNow:
    """Have them called at once. A call they asked for, or one a person set up, is moved to now: the
    same call, which knows what it is for and is tried again as it would be. Any other is placed by
    the button's own path, and a Follow-up's own call is this one."""
    from apps.api.crm.lead_dial import place_lead_call

    assert principal.tenant_id is not None
    tenant_id, moment = principal.tenant_id, now or datetime.now(UTC)
    try:
        # Not held: the dial links the run to its call in a transaction of its own.
        thing = await _next_as_seen(
            session, tenant_id=tenant_id, lead_id=lead_id, token=token, now=moment, hold=False
        )
    except ProblemError as nothing:
        if nothing.code != "nothing_next":
            raise
        thing = None
    if thing is not None and thing.source == "call_back" and thing.callback_id is not None:
        return await _ring_now(session, thing, tenant_id=tenant_id, now=moment)
    agent_id = await swipe.contact_agent(session, lead_id, None)
    ref = None
    if thing is not None and thing.source == "follow_up" and thing.callback_id is not None:
        held = await session.scalar(
            text("SELECT source_execution_id FROM scheduled_callbacks WHERE id = :id"),
            {"id": thing.callback_id},
        )
        ref = runner.parse_callback_key(held)
    answer = await place_lead_call(
        session,
        principal=principal,
        lead_id=lead_id,
        agent_id=agent_id,
        context_note=None,
        idempotency_key=idempotency_key,
        ip=ip,
        audit_extra={"from": "follow_ups"},
    )
    if answer.status == "blocked":
        return CalledNow("blocked", answer.blocked_reason)
    if ref is not None and thing is not None and thing.callback_id is not None:
        await _this_is_its_call(
            session, ref, callback_id=thing.callback_id, call_id=answer.call_id, agent_id=agent_id
        )
    return CalledNow("queued", call_id=answer.call_id)


async def _ring_now(
    session: AsyncSession, thing: Thing, *, tenant_id: UUID, now: datetime
) -> CalledNow:
    row = (
        await session.execute(
            text(
                "SELECT agent_id, phone_e164 FROM scheduled_callbacks "
                "WHERE id = :id AND status = 'scheduled' FOR UPDATE"
            ),
            {"id": thing.callback_id},
        )
    ).first()
    if row is None:
        raise _changed()
    if not within_window(now.astimezone(IST)):
        opens = next_open(now)
        return CalledNow("blocked", f"Calls can be made from {opens.astimezone(IST):%-I %p}.")
    refused = await swipe.standing_refusal(
        session,
        tenant_id=tenant_id,
        agent_id=UUID(str(row.agent_id)),
        phone=str(row.phone_e164),
        at=now,
    )
    if refused is not None:
        return CalledNow("blocked", refused.reason)
    await session.execute(
        text(
            "UPDATE scheduled_callbacks SET requested_at = :now, booked_at = :now, "
            "next_attempt_at = NULL, grace_from = NULL, updated_at = now() WHERE id = :id"
        ),
        {"id": thing.callback_id, "now": now},
    )
    await on_call.restate(session, [thing.callback_id] if thing.callback_id else [])
    return CalledNow("moved")


async def _this_is_its_call(
    session: AsyncSession,
    ref: runner.CallbackRef,
    *,
    callback_id: UUID,
    call_id: UUID | None,
    agent_id: UUID,
) -> None:
    """The Follow-up's planned call has been made by hand: its run waits on this one, which is tried
    again as its own would be."""
    run = await runner.load_run(session, ref.run_id, lock=True)
    if run is None or run.status != "waiting" or run.step_id != ref.step_id:
        return
    if not await callbacks.cancel_one(session, callback_id, reason=CALLED_NOW):
        return
    await runner.wait_on_call(session, run.id, call_id=call_id, attempt=ref.attempt)
    await runner.book_next_try(
        session, ref, agent_id=agent_id, lead_id=run.lead_id, phone_e164=run.phone_e164
    )


@dataclass(frozen=True, slots=True)
class Stopped:
    follow_ups: int
    calls: int
    #: Bookings nothing more is called or sent about. None of them is cancelled.
    bookings: int
    #: Campaigns they were left out of.
    campaigns: int


async def stop_all(
    session: AsyncSession, *, tenant_id: UUID, lead_id: UUID, user_id: UUID | None
) -> Stopped:
    """Nothing more goes out to this person by itself: every Follow-up ends, every waiting call is
    called off, every campaign still to try them leaves them out, and their bookings stand with
    nothing more said about them."""
    phone, _name = await lead_phone(session, lead_id)
    runs = await runner.stop_everywhere(session, phone_e164=phone, reason="stopped_by_client")
    gone = (
        await session.execute(
            text(
                "UPDATE scheduled_callbacks s SET status = 'cancelled', settled_at = now(), "
                "last_refusal_reason = :why, updated_at = now() WHERE s.status = 'scheduled' "
                f"AND s.phone_e164 = :phone RETURNING s.id, {NOT_A_BOOKINGS_SQL} AS theirs"
            ),
            {"phone": phone, "why": STOPPED_HERE},
        )
    ).all()
    await on_call.restate(session, [one.id for one in gone])
    by = bookings.Actor("person" if user_id is not None else "system", user_id=user_id)
    quiet = await bookings.stop_contact(
        session, phone_e164=phone, tenant_id=tenant_id, by=by, now=datetime.now(UTC)
    )
    return Stopped(
        follow_ups=runs,
        calls=sum(bool(one.theirs) for one in gone),
        bookings=quiet,
        campaigns=await _leave_out_of_campaigns(session, tenant_id=tenant_id, phone=phone),
    )


async def _leave_out_of_campaigns(session: AsyncSession, *, tenant_id: UUID, phone: str) -> int:
    """Leave them out of every campaign that may still try them, as its own page does, where the
    owner can put them back. One being rung now has its next try taken away."""
    waiting = (
        await session.execute(
            text(
                "SELECT c.id FROM campaign_contacts cc JOIN campaigns c ON c.id = cc.campaign_id "
                "WHERE cc.phone_e164 = :phone AND cc.status IN ('pending', 'dialing') "
                "AND cc.included AND cc.left_out IS NULL "
                "AND c.status NOT IN ('cancelled', 'completed') ORDER BY c.id"
            ),
            {"phone": phone},
        )
    ).scalars()
    left = 0
    for campaign_id in waiting.all():
        done = await controls.leave_out(
            session, tenant_id=tenant_id, campaign_id=campaign_id, phones=[phone]
        )
        left += done["left_out"]
    return left


async def calls_to_see_to(
    session: AsyncSession, *, phone: str, lead_id: UUID, now: datetime
) -> list[UUID]:
    """The calls with this person that still ask for somebody: what `handled` marks seen to."""
    calls = await session.execute(
        text(
            "SELECT c.id FROM calls c WHERE (c.to_e164 = :phone OR c.from_e164 = :phone "
            "OR c.lead_id = :lid) AND c.follow_up_state IS DISTINCT FROM 'resolved' "
            "AND (c.outcome_tag = 'needs_you' OR c.follow_up_state = 'needs_you' OR EXISTS ("
            "SELECT 1 FROM scheduled_callbacks s WHERE s.source_call_id = c.id "
            "AND s.status = 'completed')) AND c.created_at > :since ORDER BY c.id"
        ),
        {"phone": phone, "lid": lead_id, "since": now - timedelta(days=people.FINISHED_DAYS)},
    )
    return [UUID(str(one)) for one in calls.scalars()]


async def handled(
    session: AsyncSession, *, lead_id: UUID, user_id: UUID | None, now: datetime | None = None
) -> None:
    """Somebody of the business has seen to them: off "Needs you". Calls are marked as the call page
    marks them, a Follow-up that ended has it written on it."""
    moment = now or datetime.now(UTC)
    phone, _name = await lead_phone(session, lead_id)
    for call_id in await calls_to_see_to(session, phone=phone, lead_id=lead_id, now=moment):
        await swipe.set_call_follow_up(
            session, call_id, state="resolved", expected=(False, None), user_id=user_id
        )
    ended = await session.execute(
        text(
            "SELECT id FROM follow_up_runs WHERE phone_e164 = :phone AND ended_at > :since "
            "ORDER BY id"
        ),
        {"phone": phone, "since": moment - timedelta(days=people.FINISHED_DAYS)},
    )
    for run_id in [UUID(str(one)) for one in ended.scalars()]:
        run = await runner.load_run(session, run_id)
        if run is not None:
            await runner.record(session, run, step_id=run.step_id, kind="handled", result="handled")
    if await people.still_not_reached(session, phone, now=moment):
        # The call came from a tap on a message of the team's own, so no call and no Follow-up is
        # there to carry the mark.
        await note_on_lead(
            session, tenant_id=await session_tenant(session), lead_id=lead_id, kind=SEEN_TO_KIND
        )


# --- try it --------------------------------------------------------------------------------------

StartsNot = Literal[
    "already_in",
    "not_again",
    "not_matched",
    "with_colleague",
    "stands_in_the_way",
    "a_campaigns",
]


@dataclass(frozen=True, slots=True)
class Trial:
    row: Row
    #: Why it would not start for them today; None when it would.
    starts_not: StartsNot | None
    moments: list[upcoming.Moment]
    #: The words of each message it would send, by step.
    words: dict[str, str] = field(default_factory=dict)


async def try_it(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    follow_up_id: UUID,
    lead_id: UUID,
    now: datetime | None = None,
) -> Trial:
    """What this Follow-up would do to this person were it to start now: the steps on the page, the
    draft where there is one. Reads and works out; sends, books and writes nothing."""
    moment = now or datetime.now(UTC)
    follow_up = await service.get(session, follow_up_id)
    phone, name = await lead_phone(session, lead_id)
    found = await people.read(session, tenant_id=tenant_id, now=moment, phone=phone)
    world = found.world
    row = next((one for one in found.rows if one.phone_e164 == phone), None)
    facts = None if row is None else row.facts
    if row is None or facts is None:
        # Nobody the page speaks of: their standing is read all the same.
        row, facts = await people.stranger(
            session, tenant_id=tenant_id, now=moment, phone=phone, world=world
        )
    row.name = row.name or (" ".join((name or "").split()) or None)
    first = d.first_step(follow_up.steps)
    if first is None:
        return Trial(row, None, [])
    came = people.came(follow_up.trigger, contacted=False)
    journey = upcoming.Journey(
        steps=follow_up.steps,
        trigger=follow_up.trigger,
        settings=follow_up.settings,
        started_at=moment,
        step_id=first.id,
        at=moment,
        they_came=came,
        follows_call=isinstance(follow_up.trigger, d.CallEndedTrigger),
        once_only=follow_up.starter == DECIDING_STARTER,
    )
    moments = list(upcoming.walk(world, facts, journey))
    return Trial(
        row,
        await _starts_not(session, follow_up, row, facts, lead_id=lead_id),
        moments,
        await _words(session, moments, tenant_id=tenant_id, lead_id=lead_id),
    )


#: They last came in through a form that is linked to a campaign, which alone calls them for it
#: (D-1416): no Follow-up for new people starts.
_A_CAMPAIGNS_SQL: Final = text(
    "SELECT EXISTS (SELECT 1 FROM campaign_contacts cc "
    "JOIN inbound_webhooks w ON w.id = cc.form_id AND w.campaign_id = cc.campaign_id "
    "WHERE cc.phone_e164 = :phone "
    "AND cc.form_asked_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM follow_up_runs r "
    "  WHERE r.phone_e164 = cc.phone_e164 AND starts_with(r.trigger_ref, 'delivery:') "
    "  AND r.created_at > cc.form_asked_at))"
)


async def _starts_not(
    session: AsyncSession,
    follow_up: service.Row,
    row: Row,
    facts: upcoming.Person,
    *,
    lead_id: UUID,
) -> StartsNot | None:
    if follow_up.id in row.follow_ups:
        return "already_in"
    if row.colleague is not None:
        return "with_colleague"
    if isinstance(follow_up.trigger, d.NewLeadTrigger) and await session.scalar(
        _A_CAMPAIGNS_SQL, {"phone": row.phone_e164}
    ):
        return "a_campaigns"
    if await runner.again_refused(session, follow_up.id, lead_id, follow_up.settings.again):
        return "not_again"
    if not await runner.matches_only_if(session, follow_up.trigger.only_if, lead_id, None):
        return "not_matched"
    waits_for_more = isinstance(follow_up.trigger, d.CallEndedTrigger) and (
        follow_up.trigger.answers is not None
    )
    if waits_for_more and (
        facts.asked_at is not None or row.booking_at is not None or not facts.agreed_to_whatsapp
    ):
        return "stands_in_the_way"
    return None


async def _words(
    session: AsyncSession,
    moments: Sequence[upcoming.Moment],
    *,
    tenant_id: UUID,
    lead_id: UUID,
) -> dict[str, str]:
    """Each message as they would read it, filled as its sender fills it."""
    steps = [one.step for one in moments if isinstance(one.step, d.WhatsAppStep)]
    if not steps:
        return {}
    bodies: dict[UUID, Any] = {
        row.id: row
        for row in await session.execute(
            text(
                "SELECT id, body, jsonb_array_length(variables) AS places FROM whatsapp_templates "
                "WHERE id = ANY(:ids)"
            ),
            {"ids": [step.template_id for step in steps]},
        )
    }
    out = {}
    for step in steps:
        held = bodies.get(step.template_id)
        if held is None:
            continue
        values = await runner.template_values(session, step, tenant_id=tenant_id, lead_id=lead_id)
        out[step.id] = filled(str(held.body), int(held.places), values)
    return out


def filled(body: str, places: int, values: Sequence[str]) -> str:
    from apps.api.whatsapp import template_users

    fitted = template_users.fit(body, places, values)
    if fitted is None:
        return body
    for number, place in enumerate(template_users.in_use(body)):
        body = body.replace("{{" + str(place) + "}}", fitted[number] or "")
    return body


__all__ = [
    "HAPPENED_MAX",
    "STOPPED_HERE",
    "After",
    "AfterLine",
    "CalledNow",
    "Happened",
    "Plan",
    "Said",
    "StartsNot",
    "Stopped",
    "Trial",
    "call_now",
    "change_next",
    "filled",
    "handled",
    "may_take_a_time",
    "read",
    "stop_all",
    "try_it",
]
