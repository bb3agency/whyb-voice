"""The writes behind the platform's in-call tools: opt-out, call-back, call-back cancel, hand-over.

An agent must be able to honour a caller's opt-out, book or cancel a call-back, and ask for
a person. The opt-out half is a COMPLIANCE obligation and not a feature: hard rule 5 and
SECURITY-COMPLIANCE §2.3 require a caller's opt-out to be honoured and DNC additions to
propagate before the next dispatch tick. `worker/engine_actions.py` authenticates the
engine's action request and resolves the call; every function here then reaches the one
service function that owns its write:

    opt-out           -> `compliance/optout.record_call_optout` (which calls
                         `compliance/service.add_to_dnc` — the one single-number writer)
    call-back         -> `callbacks/service.book`
    call-back cancel  -> `callbacks/service.cancel_for_phones`
    hand-over         -> nothing to reach: no engine of ours carries a second leg

Two implementations of "add this caller to the DNC list" is the defect this arrangement
exists to prevent, and the repository already owns exactly one of each.

THE WRITE HAPPENS INSIDE THE REQUEST, under the tenant's RLS, so the truthful word is
`recorded` / `booked` / `cancelled`; a weaker "accepted" would be under-claiming in a
sentence an agent reads out loud. These run in `apps/api`, not in `voice-runtime`: they
write `dnc_list`, `consent_ledger` and `callbacks` and reach the compliance module, which
are exactly the imports hard rule 3 forbids there.

HARD RULE 6. Ids, states and outcome words. No phone number and no caller speech reaches a
log line here; `CallerIdentityIn.state` is authored by our own code, never built from wire
data, so it is safe to log and the number beside it never is.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import dataclass
from datetime import UTC, datetime, time, timedelta
from typing import Final
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_clock import on_the_dial, read_when
from whyb_shared.calling_window import (
    Slot,
    SlotRefusal,
    clock_words,
    next_day_at,
    offer_in_part,
    offer_on_day,
    parse_clock,
    parse_day,
    resolve_slot,
    slot_after,
)
from whyb_shared.spoken_numbers import said_at, said_when
from whyb_shared.spoken_style import has_spoken_dates
from whyb_shared.turn_checks import names_an_hour
from whyb_shared.worker_api import (
    CallbackBookIn,
    CallbackCancelIn,
    CallbackCancelOut,
    CallbackToolOut,
    CallerIdentityIn,
    HandoffToolIn,
    HandoffToolOut,
    OptOutToolIn,
    OptOutToolOut,
)

from apps.api.actions.execution import spoken_time
from apps.api.agents.handoff import HANDOFF_DEGRADED_SAY
from apps.api.agents.transfer_providers import NOT_OUR_CARRIER_LEG
from apps.api.callbacks import service as callbacks
from apps.api.compliance.call_backs import call_backs_off
from apps.api.compliance.consent import reask_locked_until, record_callback_request_consent
from apps.api.compliance.models import CALLBACK_PURPOSE
from apps.api.compliance.optout import DETECTED_IN_CALL, record_call_optout
from apps.api.compliance.service import number_never_dialled
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.ingest.lead_policy import DEFAULT_PLAN, LeadCallPlan, load_plan, open_day
from apps.api.ingest.service import normalize_phone
from apps.workers.callbacks import CANCELLED_BY_CALLER_REASON
from apps.workers.optout import tool_signal

log = get_logger(__name__)


@dataclass(frozen=True, slots=True)
class ToolCall:
    """The call row a tool acts on, resolved once per request."""

    id: UUID
    agent_id: UUID
    direction: str
    from_e164: str | None
    to_e164: str | None
    #: A forwarded call that showed the client's own published number instead of the
    #: caller's (D-746): `from_e164` is then the business, never the person on the line.
    caller_hidden: bool = False


#: How a tool finds its call row inside the tenant session it writes in. The engine's
#: action route resolves the call (`worker/engine_actions.call_locator`) and hands the row
#: in, so the write each tool makes stays in one function.
CallLocator = Callable[[AsyncSession], Awaitable[ToolCall]]


def _subject(call: ToolCall, caller: CallerIdentityIn) -> tuple[str | None, str]:
    """The OTHER party's number and, when there is none, the ground in machine words.

    THE DIRECTION CHOOSES: on an inbound call the person is `from_e164`; on an outbound one
    they are `to_e164` (`workers/optout.py`, `workers/callbacks._subject`). Getting this
    backwards suppresses our own header.

    THE STORED ROW WINS OVER THE BODY. The column is what every downstream reader uses —
    the lead, caller memory, a DPDP erasure. `CallerIdentityIn` is the fallback, believed
    only when it says `known`, the one state that means a number was really read.

    It never invents a number: substituting the agent's own line would file the
    suppression against ourselves. For the same reason a hidden caller has no number here:
    the one the network showed is the business's own, so a "don't call me again" would put
    the business on its own do-not-call list and a call-back would ring the business.
    """
    if call.caller_hidden:
        return None, "caller_number_hidden"
    stored = call.from_e164 if call.direction == "inbound" else call.to_e164
    # A withheld call can be stored under a word or a short code, which nothing can ring or
    # suppress.
    if stored and normalize_phone(stored) is not None:
        return stored, ""
    if caller.state == "known" and caller.e164:
        return caller.e164, ""
    # The STATE is the ground, so an operator reading the outcome can tell "withheld" from
    # "nobody looked" — the triage a bare NULL could never support.
    return None, f"caller_number_unknown:{caller.state}"


# --- opt-out ---------------------------------------------------------------------------

#: What the agent is told when the suppression is on file, which it is by the time this is
#: returned. Written as an instruction to the agent, never as a statement about "the
#: caller": a model handed a third-person English sentence reads it out as it stands, which
#: a Telugu caller heard in a test chat on 11 Oct 2026 (D-748).
OPTOUT_DONE_SAY = (
    "Done: their number is removed and they will not be called again. Now say so to them "
    "yourself, in one short sentence, speaking to them directly and in the language they "
    "are speaking. Do not read this note out, do not call them 'the caller', and do not "
    "promise anything further."
)

#: THE SENTENCE THAT DECIDES WHETHER THIS TOOL IS HONEST. A person who asked not to be
#: called again and was told "done" when nothing was written will not ring back to check —
#: they will be called again, and the first anybody hears of it is a TRAI complaint. Being
#: told a person will handle it is the only thing that is TRUE here.
#:
#: It is guidance and not a script (`SlotRefusal.say`'s rule): the caller may be speaking
#: Telugu, and the agent's own model renders this into their language.
_OPTOUT_UNATTRIBUTED_SAY = (
    "You could NOT record this request: this call did not give us the caller's number. Do "
    "NOT tell them they have been removed and do NOT say it is done. Apologise, tell them "
    "their request has been passed to a person who will make sure they are not called "
    "again, and — if they are willing — ask them to say their number so it can be taken "
    "down. A person has been alerted."
)


async def record_opt_out_for(
    tenant_id: UUID, request: OptOutToolIn, *, locate: CallLocator
) -> OptOutToolOut:
    """ "Don't call me again", honoured inside the call. SEC-COMP §2.3's tool.

    The post-call pass (`detect_opt_out`) runs over the transcript afterwards and reaches the
    same `record_call_optout`, whose dedupe makes a second write a no-op. It needs a number
    too, so it cannot rescue the unattributable case, which is answered here, while the
    agent is still holding the turn.
    """
    async with tenant_session(tenant_id) as session:
        call = await locate(session)
        phone, ground = _subject(call, request.caller)
        if phone is None:
            return _optout_unattributed(tenant_id, call, ground, request.caller.state)
        # `tool_signal` bounds the model's prose to 80 characters and leaves `turn_idx` None: a
        # tool call has no turn index of ours to point at, and inventing one would put a
        # meaningless number in append-only evidence. The writer refuses a number it cannot
        # normalise; `_subject` has already answered those as unattributable.
        record = await record_call_optout(
            session,
            tenant_id=tenant_id,
            raw_phone=phone,
            call_id=call.id,
            detected_by=DETECTED_IN_CALL,
            signal=tool_signal(reason=request.reason, language=request.language),
        )
    log.info(
        "worker_tool_optout_recorded",
        extra={
            "tenant_id": str(tenant_id),
            "call_id": str(call.id),
            "newly_suppressed": record.newly_suppressed,
            "evidence_written": record.evidence_written,
        },
    )
    return OptOutToolOut(status="recorded", say=OPTOUT_DONE_SAY)


def _optout_unattributed(tenant_id: UUID, call: ToolCall, ground: str, state: str) -> OptOutToolOut:
    """Alert, then tell the agent what it may and may not claim. Never a success."""
    alert(
        "WORKER_TERMINAL",
        # The post-call pass's code: same condition, same operator action, same rung in
        # `core/alarm_severity`.
        "in_call_optout_unattributable",
        detail=(
            "A caller asked not to be called again on a call whose number we do not hold "
            f"({ground}). No suppression could be written; the number must be added by hand "
            "from the call recording."
        ),
        tenant_id=str(tenant_id),
        call_id=str(call.id),
        caller_identity=state,
    )
    return OptOutToolOut(status="not_recorded", say=_OPTOUT_UNATTRIBUTED_SAY, reason=ground)


# --- call-back: book ---------------------------------------------------------------------

_CALLBACK_NO_NUMBER_SAY = (
    "You could NOT book a call-back: this call did not give us the caller's number, so "
    "there is nothing to ring. Tell them that plainly and ask them to say the number they "
    "would like us to call, or to ring back themselves."
)
#: D-943's 90-day lockout on asking for permission to call. The agent offers call-backs,
#: so inside the window the tool books nothing and the agent is told not to offer again.
CALLBACK_REASK_LOCKED_RULE = "consent_reask_locked"
_CALLBACK_REASK_LOCKED_SAY = (
    "That call-back was NOT booked. This caller asked recently not to be called, so do NOT "
    "offer a call-back again on this call. Tell them they are welcome to call the business "
    "whenever suits them."
)
#: The number may never be rung (`compliance.service.number_never_dialled`): it is on the
#: do-not-call list, or not an Indian one.
_CALLBACK_NEVER_DIALLED_SAY: Final = (
    "That call-back was NOT booked: we cannot ring the number they are calling from. Tell them "
    "that plainly, do NOT promise that anyone will call them, and say they are welcome to call "
    "the business whenever suits them."
)
#: They have had their calls of the day, so that time would ring nobody.
_CALLBACK_CAPPED_GAVE: Final = (
    "That call-back was NOT booked: we have called them as often as we may in one day, so nobody "
    "can ring them at that time."
)
CALLBACK_NOT_BOOKABLE_RULE: Final = "not_bookable_now"
CALLBACK_NOT_BOOKABLE_SAY: Final = (
    "That time was NOT saved. Do NOT tell the caller it is booked, and do NOT promise that "
    "anyone will call or confirm. Tell them you were unable to save that time and that any "
    "call-back they have already agreed to still stands."
)


async def callback_before_booking(
    tenant_id: UUID, request: CallbackBookIn
) -> CallbackToolOut | Slot:
    """Every answer a call-back gets before anything is written, else the slot to book.

    The test chat answers through this too (`worker/engine_actions`), so an owner testing
    the agent hears the trial refusal and the read-back a caller would, never a bare
    "booked".

    A FREE-TRIAL ACCOUNT BOOKS NOTHING (founder decision 1): nothing can ring a caller back
    until the account pays, so the agent is told to say the business will follow up rather
    than promise a call that would never come. Asked first, before the time is parsed.

    THE REFUSAL HAS TO REACH THE CALLER WHILE THEY ARE STILL ON THE PHONE, which is why
    `resolve_slot` runs before any write and why an unbookable time is a 200 with
    `not_booked`. A time outside 09:00-21:00 IST is unlawful to dial (TCCCPR; SEC-COMP §3).

    A WAIT IS WORKED OUT HERE ("in ten minutes"), from our clock, and the time the model gives is
    held against the caller's own words (`_held_to_their_words`).

    CONFIRM-BEFORE-COMMIT IS A SERVER-SIDE CONTROL, NOT A LINE IN A PROMPT. We cannot see
    the conversation in which the model resolved "Tuesday at four", so the tool refuses to
    book without `confirmed` and hands back the unambiguous spoken form to read out.
    """
    async with tenant_session(tenant_id) as session:
        off = await call_backs_off(session, tenant_id=tenant_id)
        plan = DEFAULT_PLAN if off is not None else await load_plan(session)
    if off is not None:
        log.info("worker_tool_callback_off", extra={"tenant_id": str(tenant_id), "rule": off.rule})
        return CallbackToolOut(status="not_booked", reason=off.rule, say=off.say)
    now = datetime.now(UTC)
    clock = (request.callback_time or "").strip()
    if request.wait_minutes is not None:
        slot = slot_after(request.wait_minutes, now=now, round_minutes=_wait_round())
    elif (part := get_settings().parts_of_day.get(clock.lower())) is not None:
        return _offer_in_part(request, part, plan, now=now)
    elif request.callback_date and not clock:
        return _offer_for_day(request.callback_date, request.language)
    else:
        day_text = request.callback_date
        if not day_text and (at := parse_clock(clock)) is not None:
            day_text = next_day_at(at, now).isoformat()
        slot = resolve_slot(day_text, clock, now=now)
    held = _held_to_their_words(slot, request.said_when or "", now=now)
    if isinstance(held, CallbackToolOut):
        return held
    agreed = request.confirmed and held is slot
    slot = held
    if isinstance(slot, SlotRefusal):
        return CallbackToolOut(
            status="not_booked",
            reason=slot.code,
            say=slot.say,
            booked_for=_said(slot.alternative, request.language) if slot.alternative else "",
        )
    if not agreed:
        return CallbackToolOut(
            status="needs_confirmation",
            booked_for=_said(slot, request.language),
            say=(
                "Say this time to the caller once, here only, as a question whether it suits "
                f"them: {_said(slot, request.language)}. If they agree, call this again with "
                f"{_as_given(slot)} and confirmed yes. If they want a different time, "
                "call this with theirs."
            ),
        )
    return slot


def _said(slot: Slot, language: str | None) -> str:
    """The slot as the agent is to say it: in the call's language once its words are written."""
    if (written := said_when(slot.at_utc, language, now=datetime.now(UTC))) is not None:
        return written
    if has_spoken_dates(language):
        return spoken_time(slot.at_utc, language)
    at = slot.at_ist
    words = said_at(at, language)
    return slot.spoken if words == clock_words(at) else f"{at:%A} {at.day} {at:%B}, {words}"


def _offer_in_part(
    request: CallbackBookIn, part: time, plan: LeadCallPlan, *, now: datetime
) -> CallbackToolOut:
    """One time in the part of the day they named, inside the business's own calling hours."""
    day = parse_day(request.callback_date, now) if request.callback_date else None
    offered = offer_in_part(
        day,
        part,
        now=now,
        round_minutes=_round_minutes(),
        window=(plan.hours_start, plan.hours_end),
        open_on=lambda on: open_day(plan, on),
    )
    gave = "They gave a part of the day only."
    if isinstance(offered, Slot) and (
        offered.at_ist.time() != part or (day is not None and offered.at_ist.date() != day)
    ):
        gave += " Tell them this is the nearest time to it that we can call."
    return _offer(offered, gave, request.language)


def _offer_for_day(date_text: str, language: str | None = None) -> CallbackToolOut:
    """A day with no time gets one concrete time to ask about (`calling_window.offer_on_day`),
    rather than another "what time?" (D-1088)."""
    offered = offer_on_day(date_text, now=datetime.now(UTC), round_minutes=_round_minutes())
    return _offer(offered, "They gave a day only.", language)


def _first_after(opens_at: datetime) -> Slot | SlotRefusal:
    """The first time from `opens_at` on that we may ring somebody at."""
    now = datetime.now(UTC)
    wait = (opens_at - now).total_seconds() / 60
    found = slot_after(wait, now=now, round_minutes=_wait_round())
    if isinstance(found, SlotRefusal) and found.alternative is not None:
        return found.alternative
    return found


def _round_minutes() -> int:
    return get_settings().callback_offer_round_minutes


def _wait_round() -> int:
    return get_settings().callback_wait_round_minutes


def _as_given(slot: Slot) -> str:
    """`slot` as this tool takes it back."""
    return f"callback_date {slot.at_ist:%Y-%m-%d}, callback_time {clock_words(slot.at_ist)}"


#: How far a time may be from the wait the caller named before it is another time: the turn that
#: asks, the read-back and the rounding.
_SAME_WAIT: Final = timedelta(minutes=15)
#: The time given is not the one in the caller's words.
CALLBACK_NOT_WHAT_THEY_SAID: Final = "not_what_they_said"


def _held_to_their_words(
    slot: Slot | SlotRefusal, words: str, *, now: datetime
) -> Slot | SlotRefusal | CallbackToolOut:
    """`slot`, unless the caller's words name another time. A wait they gave replaces it, and is
    then read back like any other; a clock time it disagrees with is refused. Words that name
    neither say nothing against it."""
    said = read_when(words)
    if said.wait is not None and not said.clocks and not names_an_hour(words):
        meant = slot_after(said.wait, now=now, round_minutes=_wait_round())
        if not isinstance(meant, Slot):
            return meant
        near = isinstance(slot, Slot) and abs(slot.at_utc - meant.at_utc) <= _SAME_WAIT
        return slot if near else meant
    if (
        isinstance(slot, Slot)
        and said.clocks
        and on_the_dial(slot.at_ist.hour, slot.at_ist.minute) not in said.clocks
    ):
        return CallbackToolOut(
            status="not_booked",
            reason=CALLBACK_NOT_WHAT_THEY_SAID,
            say=(
                "Nothing was booked or changed: the time you gave is not the one they said. Call "
                "this again with the time they said; if you are unsure, ask them which time once."
            ),
        )
    return slot


def _offer(offered: Slot | SlotRefusal, gave: str, language: str | None) -> CallbackToolOut:
    if isinstance(offered, SlotRefusal):
        return CallbackToolOut(status="not_booked", reason=offered.code, say=offered.say)
    return CallbackToolOut(
        status="needs_confirmation",
        booked_for=_said(offered, language),
        say=(
            f"{gave} Offer this time once, as a question: "
            f"{_said(offered, language)}. "
            f"If they agree or do not object, call this again with {_as_given(offered)} and "
            "confirmed yes. If they name another time, use theirs. Never ask for a time "
            "again."
        ),
    )


def callback_booked_say(slot: Slot) -> str:
    """What the agent is told once the call-back for `slot` is booked.

    The caller heard the time at the read-back, so the answer does not carry it again: a
    time in the answer was said back, so the close repeated the booked time two and three
    times (29 Nov 2026, 08:25 and 13:31 calls). Told only that, an agent corrected by the caller
    agreed aloud and booked nothing new (20 Dec 2026, D-1163).
    """
    del slot
    return (
        "It is booked. Never say the day or time again. If they want another time, call this again "
        "with it before you agree, or the old time stands. If the call goes on, go on; if it is "
        "done, thank them and say goodbye once, in one short sentence, and say nothing after."
    )


async def book_callback_for(
    tenant_id: UUID, engine_call_id: str, request: CallbackBookIn, *, locate: CallLocator
) -> CallbackToolOut:
    """ "Ring me back Tuesday at four.", booked inside the request once
    `callback_before_booking` has passed it.

    `engine_call_id` is the engine's handle for the conversation, which keys the promise
    (`source_execution_id`) so two bookings in one conversation resolve against each other.
    """
    checked = await callback_before_booking(tenant_id, request)
    if isinstance(checked, CallbackToolOut):
        return checked
    slot = checked

    async with tenant_session(tenant_id) as session:
        call = await locate(session)
        phone, ground = _subject(call, request.caller)
        if phone is None:
            log.info(
                "worker_tool_callback_unattributable",
                extra={"tenant_id": str(tenant_id), "call_id": str(call.id), "ground": ground},
            )
            return CallbackToolOut(status="not_booked", reason=ground, say=_CALLBACK_NO_NUMBER_SAY)
        never = await number_never_dialled(session, tenant_id=tenant_id, phone_e164=phone)
        if never is not None:
            log.info(
                "worker_tool_callback_never_dialled",
                extra={
                    "tenant_id": str(tenant_id),
                    "call_id": str(call.id),
                    "rule": never.rule or "unknown",
                },
            )
            return CallbackToolOut(
                status="not_booked", reason=never.rule or "", say=_CALLBACK_NEVER_DIALLED_SAY
            )
        capped = await callbacks.over_the_cap(
            session, tenant_id=tenant_id, phone_e164=phone, at=slot.at_utc
        )
        if capped is not None and capped.opens_at is not None:
            log.info(
                "worker_tool_callback_over_the_cap",
                extra={"tenant_id": str(tenant_id), "call_id": str(call.id)},
            )
            return _offer(_first_after(capped.opens_at), _CALLBACK_CAPPED_GAVE, request.language)
        # Before the promise, because the booking IS the consent row
        # (`record_callback_request_consent`), and that writer refuses it in the window.
        if await reask_locked_until(
            session, tenant_id=tenant_id, phone_e164=phone, purpose=CALLBACK_PURPOSE
        ):
            log.info(
                "worker_tool_callback_reask_locked",
                extra={"tenant_id": str(tenant_id), "call_id": str(call.id)},
            )
            return CallbackToolOut(
                status="not_booked",
                reason=CALLBACK_REASK_LOCKED_RULE,
                say=_CALLBACK_REASK_LOCKED_SAY,
            )
        booked = await callbacks.book(
            session,
            callback_id=uuid7(),
            tenant_id=tenant_id,
            agent_id=call.agent_id,
            source_call_id=call.id,
            source_execution_id=engine_call_id,
            # The lead does not exist yet — extraction has not run, the call is still in
            # progress — and a promise with no lead pointer is still a promise.
            lead_id=None,
            phone_e164=phone,
            # THE RESOLVED INSTANT, NEVER THE CALLER'S WORDS: one parser, one set of
            # refusals. Re-parsing downstream is what lets an endpoint refuse 22:00 and a
            # writer book it.
            requested_at=slot.at_utc,
            # WHEN THEY ASKED, so two bookings in one conversation resolve to the LATER word
            # whichever write commits first (`callbacks.service.book`).
            booked_at=datetime.now(UTC),
            note=request.note,
            language=request.language,
            # "Don't ring me back" then "actually, call me at five" on one call: the later
            # word wins, as it does between two bookings.
            reopen_cancelled_reason=CANCELLED_BY_CALLER_REASON,
        )
        # The request is the caller's consent to that call, in the same transaction as the
        # promise, so a gate that would otherwise refuse it on the day cannot.
        if booked is not None:
            await callbacks.replace_earlier_promises(
                session,
                callbacks.PromisedTo(call_id=call.id, agent_id=call.agent_id, phone_e164=phone),
                callback_id=booked[0],
            )
            await record_callback_request_consent(
                session,
                tenant_id=tenant_id,
                phone_e164=phone,
                call_id=call.id,
                callback_id=booked[0],
                callback_at=booked[1],
            )
    if booked is None:
        # `callbacks.book` answers `None` when a LATER booking from the same conversation is
        # already on file, and when the promise has been claimed, cancelled or settled since.
        # One sentence is true of both: the time the caller just gave was not saved, and
        # anything they had already agreed still stands. Nothing reaches a person from
        # here, so the agent is told not to promise that anyone will follow up.
        log.info(
            "worker_tool_callback_not_bookable",
            extra={"tenant_id": str(tenant_id), "call_id": str(call.id)},
        )
        return CallbackToolOut(
            status="not_booked", reason=CALLBACK_NOT_BOOKABLE_RULE, say=CALLBACK_NOT_BOOKABLE_SAY
        )
    log.info(
        "worker_tool_callback_booked",
        extra={
            "tenant_id": str(tenant_id),
            "call_id": str(call.id),
            "callback_id": str(booked[0]),
        },
    )
    return CallbackToolOut(
        status="booked", booked_for=_said(slot, request.language), say=callback_booked_say(slot)
    )


# --- call-back: cancel -------------------------------------------------------------------


#: How a Follow-up ends when the caller calls our call back off without asking never to be
#: called (`follow_up_runs.end_reason`; the owner's words are in the web's `followUpCopy`).
CALLED_OFF_BY_CALLER: Final = "called_off_by_caller"


async def cancel_callback_for(
    tenant_id: UUID, request: CallbackCancelIn, *, locate: CallLocator
) -> CallbackCancelOut:
    """ "Actually, don't ring me back." Its own tool, and NOT an opt-out.

    EVERY LIVE PROMISE TO THIS NUMBER, NOT ONLY THIS CONVERSATION'S, which is the caller's
    own meaning. `tenant_session` makes the scope structural, so it cannot reach across
    accounts. "Do not ring me back on Tuesday" is not "never call me again": answering it
    with a DNC entry would suppress a number on a sentence its speaker did not say.
    """
    async with tenant_session(tenant_id) as session:
        call = await locate(session)
        phone, ground = _subject(call, request.caller)
        if phone is None:
            log.info(
                "worker_tool_callback_cancel_unattributable",
                extra={"tenant_id": str(tenant_id), "call_id": str(call.id), "ground": ground},
            )
            return CallbackCancelOut(
                status="not_cancelled",
                reason=ground,
                say=(
                    "You could NOT cancel anything: this call did not give us the caller's "
                    "number, so there is no promise to look up. Tell them that plainly and "
                    "offer to take their number so a person can check."
                ),
            )
        cancelled = await callbacks.cancel_for_phones(
            session,
            phones=[phone],
            reason=CANCELLED_BY_CALLER_REASON,
            runs_end_as=CALLED_OFF_BY_CALLER,
        )
    log.info(
        "worker_tool_callback_cancelled",
        extra={
            "tenant_id": str(tenant_id),
            "call_id": str(call.id),
            "cancelled": cancelled,
        },
    )
    if cancelled == 0:
        # NOTHING WAS BOOKED, which is not a failure: nobody is going to ring them back,
        # and saying "we cancelled it" would describe a row that never existed.
        return CallbackCancelOut(
            status="cancelled",
            cancelled=0,
            reason="nothing_booked",
            say=(
                "There was no call-back booked for this caller, so nothing needed calling "
                "off. Tell them we have no call-back for them and will not ring them back."
            ),
        )
    return CallbackCancelOut(
        status="cancelled",
        cancelled=cancelled,
        say="Tell the caller we will not ring them back.",
    )


# --- hand-over ---------------------------------------------------------------------------

#: The reason beside `not_available`: nobody was rung and nobody will be.
ENGINE_CANNOT_TRANSFER: Final = "engine_cannot_transfer"


async def request_handoff_unplaced(
    tenant_id: UUID, agent_id: UUID, request: HandoffToolIn
) -> HandoffToolOut:
    """The hand-over answer when our platform carries no second leg.

    Every engine we run hosts the agent on its own platform (`control_plane`), so there is
    no call leg of ours to transfer: the answer is `not_available`, the agent says plainly
    that it cannot connect the caller and offers the call-back tool beside it (hard rule 5:
    never a promise this platform cannot keep). No call needs identifying to give it, and
    the model's `reason` and `summary` are conversation content, so neither is stored or
    logged (hard rule 6).
    """
    log.info(
        "worker_tool_handoff",
        extra={
            "tenant_id": str(tenant_id),
            "agent_id": str(agent_id),
            "status": "not_available",
            "reason": NOT_OUR_CARRIER_LEG,
            "reason_given": bool(request.reason),
            "summary_given": bool(request.summary),
        },
    )
    return HandoffToolOut(
        status="not_available", reason=ENGINE_CANNOT_TRANSFER, say=HANDOFF_DEGRADED_SAY
    )


__all__ = [
    "CALLBACK_NOT_BOOKABLE_RULE",
    "CALLBACK_NOT_BOOKABLE_SAY",
    "CALLBACK_NOT_WHAT_THEY_SAID",
    "ENGINE_CANNOT_TRANSFER",
    "OPTOUT_DONE_SAY",
    "CallLocator",
    "ToolCall",
    "book_callback_for",
    "callback_before_booking",
    "callback_booked_say",
    "cancel_callback_for",
    "record_opt_out_for",
    "request_handoff_unplaced",
]
