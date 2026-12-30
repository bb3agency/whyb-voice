"""The call back a caller asked for, booked after the call when the call itself booked none.

In a call the agent books a call back through its call-back action, which reads the time
back to the caller and books it (`apps/api/worker/in_call_tools.book_callback_for`). A caller
who says "I'll talk to you later" and hangs up never reaches that action, so the request was
read (`calls.callback_requested`), turned into "Needs you", and nothing rang them back
(4 Nov 2026 call review). This books it, once per call, after the reading.

WHEN, in this order:

1. the time the caller named, as the reading resolved it against the call's date and
   `calling_window.resolve_slot` accepts it; a named time outside the calling window moves to
   the next lawful one, as the in-call action offers it;
2. otherwise the business's call-back day (`CallbackPolicy.default_days`, the next day
   unless it set another) at the hour of this call, because they answered at that hour,
   clamped into the business's calling hours (`default_bounds`) so the call-back's grace
   still falls inside them, and moved past the business's days off and holidays.

Dialers configure this rather than share one fixed default: JustCall's "Callback
Requested" disposition sets a reminder call two days out
(https://justcall.io/product/call-disposition/), and Genesys schedules callbacks per
disposition with a configured delay, none by default
(help.genesys.com/cic/.../auto_scheduled_callbacks.htm). Next day at the hour they answered
is our choice, not an industry rule: soon enough that the conversation is remembered, and
at an hour this person has already shown they pick up.

THE TIME A CALL BOOKED CAN BE CORRECTED HERE. On 20 Dec 2026 the agent booked 4:10 PM for "in ten
minutes", was told 2:10 three times, agreed each time and never booked again; and this kept what
was booked, because a call that had one was left alone. When the caller's own words after the
booking name another time and the reading agrees, the booking is moved (`corrected_booking`).

What it does NOT do:

- book when the same reading says only the caller has something to do (`next_step_by`
  is `caller`), or when the caller's own words say they will ring us (`caller_will_call`):
  they said they would call, not that they want to be called;
- move a call back a person or a later change has touched since the call ended;
- book for an account that can ring nobody back (`compliance/call_backs`), to a number that may
  never be rung (`compliance.service.number_never_dialled`), on a call whose caller opted out,
  or where a call back of this call already exists in any state (a cancelled one is the caller's
  own "don't ring me back");
- write a consent row. The in-call booking writes one because the caller confirmed a time
  read back to them (`record_callback_request_consent`); this is a model's reading of the
  conversation, so the dial gate decides on what is already on file when the time comes.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.announcements import without_recordings
from whyb_shared.call_clock import on_the_dial, read_when
from whyb_shared.call_moments import in_letters, will_call_us
from whyb_shared.calling_window import (
    IST,
    MIN_LEAD,
    Slot,
    SlotRefusal,
    resolve_slot,
)
from whyb_shared.ends_call import asks_another_call, asks_to_end_call
from whyb_shared.events import TranscriptTurn
from whyb_shared.extraction import (
    ExtractionOutput,
    NextStepBy,
    said_no,
    speaks_of_another_call,
)
from whyb_shared.spoken_moves import offers_call_back
from whyb_shared.turn_checks import (
    asks_our_call,
    asks_when_to_call,
    names_an_hour,
    plainly_will_call_us,
    says_they_will_call,
    wants_no_call_of_ours,
)

from apps.api.callbacks import service as callbacks
from apps.api.campaigns.business_window import effective_hours_sql
from apps.api.campaigns.scheduling import first_dial_not_before
from apps.api.compliance.call_backs import call_backs_off
from apps.api.compliance.optout import OptOutSignal, detect_opt_out
from apps.api.compliance.service import number_never_dialled
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.ingest.lead_policy import (
    DEFAULT_CALLBACK_POLICY,
    DEFAULT_PLAN,
    CallbackPolicy,
    LeadCallPlan,
    load_callback_policy,
    load_plan,
    open_day,
)
from apps.api.ingest.service import normalize_phone
from apps.api.insights.detection import detect_gaps
from apps.workers.extraction import OfflineExtractor

log = get_logger(__name__)


#: A default call-back is not placed in the business's first hour after it opens. With the
#: default hours (09:00-21:00) and grace (two hours) the bounds are 10:00 to 19:00.
OPENING_HOUR: Final = timedelta(hours=1)
#: How long after the call a person who said "later today" and no time is rung.
LATER_TODAY: Final = timedelta(hours=2)
#: How far ahead an open day is looked for; the CHECKs keep at least one calling day.
_SEARCH_DAYS: Final = 400


def _shift(clock: time, by: timedelta) -> time:
    minutes = clock.hour * 60 + clock.minute + int(by.total_seconds() // 60)
    minutes = max(0, min(minutes, 23 * 60 + 59))
    return time(minutes // 60, minutes % 60)


def default_bounds(plan: LeadCallPlan, policy: CallbackPolicy) -> tuple[time, time]:
    """The earliest and latest IST clock a call-back nobody named a time for is booked at:
    an hour after the business opens, and its grace before it closes. A day too short for
    both keeps the opening as the earliest."""
    earliest = _shift(plan.hours_start, OPENING_HOUR)
    latest = _shift(plan.hours_end, -timedelta(minutes=policy.grace_minutes))
    latest = max(latest, plan.hours_start)
    return min(earliest, latest), latest


#: What the agent is told the call back is about when it rings. No caller words: the reading
#: holds no note of its own, and a note goes into the agent's instructions.
AFTER_CALL_NOTE: Final = "They asked to continue the conversation on another call."

#: The next step of a call whose caller said they will ring us.
CALLER_WILL_CALL_STEP: Final = "They will call when they need to."

TimeFrom = Literal["caller", "default"]


@dataclass(frozen=True, slots=True)
class Booked:
    callback_id: UUID
    at: datetime
    time_from: TimeFrom


def _first_open_day(plan: LeadCallPlan, day: date) -> date:
    for offset in range(_SEARCH_DAYS):
        candidate = day + timedelta(days=offset)
        if open_day(plan, candidate):
            return candidate
    return day


def default_slot(
    call_at: datetime,
    *,
    now: datetime,
    plan: LeadCallPlan = DEFAULT_PLAN,
    policy: CallbackPolicy = DEFAULT_CALLBACK_POLICY,
) -> datetime:
    """`policy.default_days` after the call, at the hour of the call inside `default_bounds`,
    on the business's first open day from then.

    Never earlier than `now + MIN_LEAD`, for a call re-read long after it ended.
    """
    earliest, latest = default_bounds(plan, policy)
    at_ist = call_at.astimezone(IST)
    clock = min(max(at_ist.time().replace(second=0, microsecond=0), earliest), latest)
    after = timedelta(days=policy.default_days)
    day = _first_open_day(plan, at_ist.date() + after)
    slot = datetime.combine(day, clock, tzinfo=IST)
    floor = now + MIN_LEAD
    if slot < floor:
        day = _first_open_day(plan, floor.astimezone(IST).date() + after)
        slot = datetime.combine(day, clock, tzinfo=IST)
    return slot.astimezone(UTC)


def _later_today(
    call_ist: datetime, *, now: datetime, bounds: tuple[time, time]
) -> datetime | None:
    """`LATER_TODAY` after the call, inside the business's default bounds; None once what is left
    of that day is past them."""
    earliest, latest = (datetime.combine(call_ist.date(), at, tzinfo=IST) for at in bounds)
    wanted = (call_ist + LATER_TODAY).replace(second=0, microsecond=0)
    slot = max(min(max(wanted, earliest), latest), now.astimezone(IST) + MIN_LEAD)
    return slot.astimezone(UTC) if slot <= latest else None


def caller_slot(
    extraction: ExtractionOutput,
    call_at: datetime,
    *,
    now: datetime,
    plan: LeadCallPlan = DEFAULT_PLAN,
    policy: CallbackPolicy = DEFAULT_CALLBACK_POLICY,
) -> datetime | None:
    """The time the caller named, as a bookable instant; None when they named none or it
    cannot be booked (gone by, more than 30 days out, unreadable).

    A time with no day is the next such time after the call; a day with no time is that day
    at the call's own hour, inside the business's default bounds, and for the day of the call
    itself, when that hour has gone, later the same day (`_later_today`). A day and time the
    caller named are kept as they named them: the business's days off do not move a
    promise the caller asked for.
    """
    day, clock = extraction.requested_callback_date, extraction.requested_callback_time
    if day is None and clock is None:
        return None
    call_ist = call_at.astimezone(IST)
    if clock is None and day == call_ist.date().isoformat():
        return _later_today(call_ist, now=now, bounds=default_bounds(plan, policy))
    if clock is None:
        earliest, latest = default_bounds(plan, policy)
        hour = min(max(call_ist.time(), earliest), latest)
        clock = f"{hour.hour:02d}:{hour.minute:02d}"
    if day is None:
        candidate = datetime.combine(call_ist.date(), time.fromisoformat(clock), tzinfo=IST)
        day = (
            (candidate if candidate > call_ist else candidate + timedelta(days=1))
            .date()
            .isoformat()
        )
    answer: Slot | SlotRefusal = resolve_slot(day, clock, now=now)
    if isinstance(answer, Slot):
        return answer.at_utc
    if answer.alternative is not None:
        return answer.alternative.at_utc
    return None


def caller_will_call(turns: Sequence[TranscriptTurn]) -> bool:
    """The last the caller said of another call is that THEY will make it. The reading is told so
    and still read "I will phone you again when I need to" as a call back asked for (19 Dec 2026),
    so their words decide. One they then took when the agent offered it is theirs all the same.

    A call back that stands (they asked for it, or the agent said it again after their answer) is
    undone only by words that plainly mean us: "I'll ring my husband" is said of somebody else, and
    a promised call that never comes costs more than one they did not need."""
    theirs = stands = offered = answered_offer = False
    before = ""
    for turn in turns:
        said = in_letters(turn.text)
        if turn.speaker == "agent":
            before = f"{before} {said}"
            if offers_call_back(said) or asks_when_to_call(said):
                stands = stands or (answered_offer and not theirs)
                offered = True
        elif turn.speaker == "caller" and said.strip():
            rings = says_they_will_call(said)
            # "I will do it myself", said to our offer, can mean nobody but us.
            myself = not rings and will_call_us(said, before)
            if asks_our_call(said):
                theirs, stands = False, True
            elif plainly_will_call_us(said) or myself or (rings and not stands):
                theirs, stands = True, False
            elif theirs and offered:
                theirs, stands = False, True
            answered_offer, offered = offered, False
            before = ""
    return theirs


def as_the_caller_said(
    extraction: ExtractionOutput, turns: Sequence[TranscriptTurn]
) -> ExtractionOutput:
    """The reading without a call back nobody asked for: what is left is the caller's to do, or
    nobody's."""
    turns = without_recordings(turns)
    if not extraction.callback_requested:
        # "Call them back" with no call back asked for, beside a no or a caller who had us end the
        # call, is nobody's to do; beside "I will ring you" it is theirs.
        if extraction.next_step_by == "caller" or not speaks_of_another_call(extraction.next_step):
            return extraction
        unanswered = extraction.out_of_scope or bool(detect_gaps(turns))
        if caller_will_call(turns) and not unanswered:
            return _without_call_back(extraction, step=CALLER_WILL_CALL_STEP, owner="caller")
        # A no undoes what was owed; having the call ended does not.
        owed = not said_no(extraction.refusal_reason) and (unanswered or _offered_one(turns))
        if refused_another_call(extraction, turns) and not owed:
            return _without_call_back(extraction, step="", owner="nobody")
        return extraction
    if caller_will_call(turns):
        return _without_call_back(extraction, step=CALLER_WILL_CALL_STEP, owner="caller")
    if refused_another_call(extraction, turns):
        return _without_call_back(extraction, step="", owner="nobody")
    return extraction


def _offered_one(turns: Sequence[TranscriptTurn]) -> bool:
    """The agent spoke of ringing them again."""
    return any(turn.speaker == "agent" and offers_call_back(turn.text) for turn in turns)


def _without_call_back(
    extraction: ExtractionOutput, *, step: str, owner: NextStepBy
) -> ExtractionOutput:
    return extraction.model_copy(
        update={
            "callback_requested": False,
            "requested_callback_date": None,
            "requested_callback_time": None,
            "next_step": step,
            "next_step_by": owner,
            "moments": [m for m in extraction.moments if m.kind != "callback_agreed"],
        }
    )


def refused_another_call(extraction: ExtractionOutput, turns: Sequence[TranscriptTurn]) -> bool:
    """The reading says a call back was asked for, and the caller said no, asked for the call to be
    ended, or told us not to ring, and never asked to be rung (D-1172). "Not now, call me tomorrow"
    asked, and so did anybody the reading took a day or a time from. Putting it off (`busy_now`) is
    no refusal."""
    said = [turn for turn in turns if turn.speaker == "caller" and turn.text.strip()]
    if extraction.requested_callback_date or extraction.requested_callback_time:
        return False
    if any(asks_another_call(turn.text) and detect_opt_out([turn]) is None for turn in said):
        return False
    if said_no(extraction.refusal_reason):
        return True
    return extraction.refusal_reason != "busy_now" and (
        _told_not_to_ring(turns) or any(asks_to_end_call(turn.text) for turn in said)
    )


def _told_not_to_ring(turns: Sequence[TranscriptTurn]) -> bool:
    """ "Do not call me", and nothing after it that asks for a call or takes the one we offered.
    An offer they answered with a second no, or with nothing, was not taken."""
    told = offered = False
    for turn in turns:
        said = in_letters(turn.text)
        if turn.speaker == "agent":
            offered = offered or offers_call_back(said) or asks_when_to_call(said)
        elif turn.speaker == "caller" and said.strip():
            if wants_no_call_of_ours(said):
                told = True
            elif asks_our_call(said) or (offered and not OfflineExtractor.denies(turn.text)):
                told = False
            offered = False
    return told


async def _already_has_one(
    session: AsyncSession, call_id: UUID, engine_call_id: str | None
) -> bool:
    return bool(
        (
            await session.execute(
                text(
                    "SELECT EXISTS (SELECT 1 FROM scheduled_callbacks "
                    "WHERE source_call_id = :cid OR (CAST(:ecid AS text) IS NOT NULL "
                    "AND source_execution_id = :ecid))"
                ),
                {"cid": call_id, "ecid": engine_call_id},
            )
        ).scalar()
    )


def callback_number(data: dict[str, Any]) -> str | None:
    """The call-back number a caller gave (the core `other_number` field), as E.164."""
    from apps.api.forwarding.service import normalize_india

    raw = data.get("other_number")
    return normalize_india(raw) if isinstance(raw, str) and raw.strip() else None


async def number_to_ring(
    session: AsyncSession, call_id: UUID, network_number: str | None, data: dict[str, Any]
) -> str | None:
    """Whom the call back rings: the number the network showed, except on our own forwarding
    test and on the owner's own test call (nobody: there is no caller to follow up, the
    same rule `crm.service.plan_callback` applies), and on a forwarded call that showed the
    business's own number (D-746), where it is the call-back number the caller gave, or
    nobody. Ringing the network's number there would dial the business itself and never
    reach the caller who asked."""
    row = (
        await session.execute(
            text(
                "SELECT caller_id_hidden, forwarding_test_id IS NOT NULL "
                "  OR trial_call OR paid_test_call "
                "FROM calls WHERE id = :cid"
            ),
            {"cid": call_id},
        )
    ).first()
    if row is not None and row[1]:
        return None
    if row is not None and row[0]:
        return callback_number(data)
    # A withheld or malformed number rings nobody, so no call back is promised to it.
    return normalize_phone(network_number) if network_number else None


async def _campaign_hours(session: AsyncSession, call_id: UUID) -> dict[str, object] | None:
    hours = (
        await session.execute(
            text(
                f"SELECT {effective_hours_sql('g')} FROM calls c "
                "JOIN campaigns g ON g.id = c.campaign_id WHERE c.id = :cid"
            ),
            {"cid": call_id},
        )
    ).scalar()
    return hours if isinstance(hours, dict) else None


def named_another_time(
    turns: Sequence[TranscriptTurn], *, booked: datetime, named: datetime, after_ms: int
) -> bool:
    """The caller's own words say the call back booked for `booked` is to be at `named`: they said
    that clock time after the agent last said the booked one, or spoke of a time at all once it was
    booked (`after_ms` on the transcript's clock). A model's reading alone does not move a time the
    caller agreed to."""
    was, now = (on_the_dial(at.hour, at.minute) for at in (_ist(booked), _ist(named)))
    usual = set(get_settings().parts_of_day.values())
    said_new = False
    for turn in turns:
        said = read_when(turn.text)
        if turn.speaker == "agent":
            said_new = said_new and was not in said.clocks
        elif turn.speaker == "caller":
            said_new = said_new or now in said.clocks
            later = turn.start_ms is not None and turn.start_ms >= after_ms
            if later and (said.clocks or said.wait is not None):
                return True
            # "Okay, evening then" names no other time; the reading gives it the usual hour.
            if later and names_an_hour(turn.text) and _ist(named).time() not in usual:
                return True
    return said_new


def _ist(at: datetime) -> datetime:
    return at.astimezone(IST)


async def corrected_booking(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    call_id: UUID,
    engine_call_id: str | None,
    call_at: datetime,
    extraction: ExtractionOutput,
    turns: Sequence[TranscriptTurn],
    now: datetime,
) -> Booked | None:
    """Move the call back this call booked to the time the caller last agreed to; None when it
    stands. The same row moves, so there is never a second one."""
    if engine_call_id is None or extraction.requested_callback_time is None:
        return None
    row = (
        await session.execute(
            text(
                "SELECT k.requested_at, k.booked_at, k.note, k.language, k.agent_id, "
                "  k.phone_e164, k.source_call_id FROM scheduled_callbacks k "
                "JOIN calls c ON c.id = :cid "
                "WHERE k.source_execution_id = :ecid AND k.status = 'scheduled' "
                "AND k.updated_at <= c.ended_at FOR UPDATE OF k"
            ),
            {"cid": call_id, "ecid": engine_call_id},
        )
    ).first()
    if row is None:
        return None
    booked = row[0]
    if extraction.requested_callback_date is None:
        # "At 2:10, not 4:10": the day they agreed to has not changed.
        day = _ist(booked).date().isoformat()
        extraction = extraction.model_copy(update={"requested_callback_date": day})
    # Against the call and not this reading of it, which may come after the time they named.
    named = caller_slot(extraction, call_at, now=call_at)
    if named is None or named == booked or now - named >= callbacks.GRACE:
        return None
    after_ms = int((row[1] - call_at).total_seconds() * 1000)
    if not named_another_time(turns, booked=booked, named=named, after_ms=after_ms):
        return None
    if await callbacks.over_the_cap(session, tenant_id=tenant_id, phone_e164=row[5], at=named):
        return None
    moved = await callbacks.book(
        session,
        callback_id=uuid7(),
        tenant_id=tenant_id,
        agent_id=row[4],
        source_call_id=row[6],
        source_execution_id=engine_call_id,
        lead_id=None,
        phone_e164=row[5],
        requested_at=named,
        booked_at=now,
        note=row[2],
        language=row[3],
    )
    if moved is None:
        return None
    log.info(
        "after_call_callback_corrected",
        extra={
            "tenant_id": str(tenant_id),
            "call_id": str(call_id),
            "callback_id": str(moved[0]),
        },
    )
    return Booked(callback_id=moved[0], at=moved[1], time_from="caller")


@dataclass(frozen=True, slots=True)
class RefusedOnTheCall:
    """The caller refused another call on the call this call back was promised on."""

    call_id: UUID
    #: They said it for good ("never call me"); None for a refusal of this one call back.
    never: OptOutSignal | None


async def refused_on_its_call(
    session: AsyncSession, callback: callbacks.DueCallback
) -> RefusedOnTheCall | None:
    """The words of the call a call back was promised on, held against today's rules just before
    it is rung: until 27 Dec 2026 "do not call" in Telugu and Hindi was heard as "call me" and
    kept one (D-1262). None where they did not refuse, where the words are gone, and for a call
    back no words of a caller's asked for: one a person scheduled, a Follow-up's, a new lead's.

    One read by the call's own index, only for a call back about to be rung."""
    key = callback.source_execution_id
    after_call = callbacks.booked_by(key) == "after_call"
    held = await session.execute(
        text(
            "SELECT c.id, c.refusal_reason, t.idx, t.speaker, t.text FROM calls c "
            "JOIN transcript_turns t ON t.call_id = c.id AND t.tenant_id = c.tenant_id "
            f"WHERE {'c.id = :source' if after_call else 'c.engine_call_id = :key'} "
            "AND c.erased_subject_ref IS NULL ORDER BY t.idx"
        ),
        {"source": callback.source_call_id} if after_call else {"key": key},
    )
    rows = held.all()
    turns = without_recordings(
        [
            TranscriptTurn(call_id=str(row[0]), idx=row[2], speaker=row[3], text=row[4] or "")
            for row in rows
        ]
    )
    if not turns:
        return None
    call_id = UUID(str(rows[0][0]))
    never = detect_opt_out(turns)
    if never is not None:
        return RefusedOnTheCall(call_id, never)
    # A day or a time the reading took from them, and "I am busy", are no refusal, as in
    # `refused_another_call`.
    named = callbacks.time_from(key) == "caller"
    if named or rows[0][1] == "busy_now" or not _told_not_to_ring(turns):
        return None
    return RefusedOnTheCall(call_id, None)


async def book_requested_callback(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID,
    call_id: UUID,
    engine_call_id: str | None,
    phone_e164: str | None,
    call_at: datetime,
    extraction: ExtractionOutput,
    opted_out: bool,
    turns: Sequence[TranscriptTurn] = (),
    now: datetime | None = None,
) -> Booked | None:
    """Book the call back this reading says the caller wants, or move the one the call booked to
    the time they corrected it to; None when neither."""
    if not extraction.callback_requested or opted_out:
        return None
    if extraction.next_step_by == "caller":
        # The same reading says only the caller has something left to do: "I'll call you"
        # read as "call me back" (L5-17). An unwanted outbound call costs more than a
        # missed one the owner still sees as "Needs you".
        return None
    phone_e164 = await number_to_ring(session, call_id, phone_e164, extraction.data)
    if phone_e164 is None:
        return None
    if await call_backs_off(session, tenant_id=tenant_id) is not None:
        return None
    if await number_never_dialled(session, tenant_id=tenant_id, phone_e164=phone_e164) is not None:
        # Promised, it would be refused at its time and the call would read as dealt with. Not
        # promised, the owner sees that they asked, and may ring them from their own phone.
        return None
    moment = now or datetime.now(UTC)
    if await _already_has_one(session, call_id, engine_call_id):
        return await corrected_booking(
            session,
            tenant_id=tenant_id,
            call_id=call_id,
            engine_call_id=engine_call_id,
            call_at=call_at,
            extraction=extraction,
            turns=turns,
            now=moment,
        )
    plan = await load_plan(session)
    policy = await load_callback_policy(session)
    named = caller_slot(extraction, call_at, now=moment, plan=plan, policy=policy)
    of = callbacks.PromisedTo(call_id=call_id, agent_id=agent_id, phone_e164=phone_e164)
    if await callbacks.promise_on_another_call(session, of, later=True) is not None:
        # An old call read again: they have asked since, and that promise stands.
        return None
    # They gave no new time, so the one they already have is kept, on this call: booking our
    # default beside it would ring them twice.
    kept = (
        None
        if named is not None
        else await callbacks.promise_on_another_call(session, of, later=False)
    )
    if kept is not None:
        at, booked_by = kept
        time_from: TimeFrom = callbacks.time_from(booked_by) or "caller"
    else:
        at = named or default_slot(call_at, now=moment, plan=plan, policy=policy)
        # A campaign's own hours may be narrower than the platform's window.
        at = first_dial_not_before(at, await _campaign_hours(session, call_id))
        time_from = "caller" if named is not None else "default"
    if await callbacks.over_the_cap(session, tenant_id=tenant_id, phone_e164=phone_e164, at=at):
        # As above: they have had their calls of the day, so it would ring nobody.
        return None
    prefix = (
        callbacks.AFTER_CALL_PREFIX
        if time_from == "caller"
        else callbacks.AFTER_CALL_DEFAULT_PREFIX
    )
    booked = await callbacks.book(
        session,
        callback_id=uuid7(),
        tenant_id=tenant_id,
        agent_id=agent_id,
        source_call_id=call_id,
        source_execution_id=f"{prefix}{call_id}",
        lead_id=None,
        phone_e164=phone_e164,
        requested_at=at,
        booked_at=moment,
        note=AFTER_CALL_NOTE,
        language=None,
    )
    if booked is None:
        return None
    await callbacks.replace_earlier_promises(session, of, callback_id=booked[0])
    log.info(
        "after_call_callback_booked",
        extra={
            "tenant_id": str(tenant_id),
            "call_id": str(call_id),
            "callback_id": str(booked[0]),
            "time_from": time_from,
        },
    )
    return Booked(callback_id=booked[0], at=booked[1], time_from=time_from)


__all__ = [
    "AFTER_CALL_NOTE",
    "CALLER_WILL_CALL_STEP",
    "Booked",
    "RefusedOnTheCall",
    "as_the_caller_said",
    "book_requested_callback",
    "callback_number",
    "caller_slot",
    "caller_will_call",
    "corrected_booking",
    "default_bounds",
    "default_slot",
    "named_another_time",
    "number_to_ring",
    "refused_on_its_call",
]
