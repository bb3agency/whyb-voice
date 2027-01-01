"""Requested callbacks: the dial pass the campaign tick runs.

`dispatch_due_callbacks` is NOT an arq job. It is called by `campaign_dispatch._run_tick`,
inside the tick's own single-flight lease and out of the tick's own line budget, because a
callback and a campaign contact compete for the same lines and two schedulers with two
opinions about that is how a receptionist stops being able to answer the phone.

Callbacks are BOOKED elsewhere: in a call by the engine's call-back action
(`apps/api/worker/in_call_tools.book_callback_for`, inside the request), and after a call by the
post-call pipeline. Both write through `apps/api/callbacks/service.book`.
"""

from __future__ import annotations

from collections.abc import Awaitable, Callable
from dataclasses import replace
from datetime import datetime, timedelta
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import ist_wall_clock

from apps.api.agents.dial_through import calls_now, campaign_through, dial_through, hold_for_dial
from apps.api.agents.service import DialUnconfirmedError, dispatch_call
from apps.api.appointments import calls as appointment_calls
from apps.api.callbacks import service as callbacks
from apps.api.campaigns import forms, people_moves, played_message
from apps.api.campaigns.contact_details import call_origin
from apps.api.campaigns.engine_agent import give_back_unneeded
from apps.api.campaigns.waiting import named_reason, waiting_reason
from apps.api.compliance.optout import DETECTED_POST_CALL, record_call_optout
from apps.api.compliance.pacing import said_now
from apps.api.compliance.regulated_caller import REGULATED_NUMBER_RULE
from apps.api.compliance.service import (
    BIG_RED_SWITCH_REASON,
    BIG_RED_SWITCH_RULE,
    CALLING_HOURS_REASON,
    CALLING_HOURS_RULE,
    NO_ASSIGNMENT_RULE,
    PERSON_LEVEL_REFUSALS,
    PERSON_ON_A_CALL_RULE,
    DispatchDecision,
    check_dispatch,
    next_ring_opening,
)
from apps.api.compliance.trial_access import TRIAL_CALLBACK_REASON, TRIAL_DIAL_REFUSALS
from apps.api.core.alerting import record_compliance_block
from apps.api.core.errors import ProblemError
from apps.api.core.loadshed import get_platform_status
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.engine.dial_lines import LINES_BUSY_RULE
from apps.api.engine.outage import ENGINE_DOWN_CODES
from apps.api.engine.vendor_http import DialsQueuedError
from apps.api.follow_ups import runner as follow_up_runner
from apps.api.follow_ups import standing as follow_up_standing
from apps.api.ingest.lead_policy import (
    RetryVerdict,
    book_retry,
    new_lead_attempt,
    retry_still_wanted,
)
from apps.api.tenancy.call_lines import CALL_LINES_BUSY_RULE
from apps.workers.after_call_callbacks import RefusedOnTheCall, refused_on_its_call
from apps.workers.campaign_engine_agents import TEST_HOLDER_IDLE
from apps.workers.engine_delivery import askable_handles, can_still_say

log = get_logger(__name__)


#: The most callbacks one tenant may be dialled in one tick. It is a fairness bound, not a
#: throughput one: a tenant whose morning produced forty promises must not spend the whole
#: shared pool at 09:00 and leave every other client's campaigns and receptionists waiting.
#: Five per thirty-second tick is ten a minute, which clears any realistic backlog inside
#: the grace window while never being more than half the outbound pool.
MAX_PER_TICK = 5

#: What a client is told when the vendor may or may not have rung the caller. The campaign
#: dispatcher's answer to the same situation, in a sentence rather than a status: never
#: retry a dial we cannot prove did not ring.
UNCONFIRMED_REASON = (
    "We started this call and did not hear back from the phone system, so it may have "
    "gone through. We will not try again in case it rings them twice."
)

#: ...and when the engine refused before dialling. One attempt, not a ladder: the promise
#: has a time on it, and the tick will come back inside the grace window anyway.
DIAL_FAILED_REASON = "The phone system would not place this call."

#: ...and when every line the calling account allows was in use.
LINES_BUSY_REASON = callbacks.LINES_BUSY_REASON

#: ...and when the account itself had as many calls on as it may have at once.
ACCOUNT_LINES_BUSY_REASON = (
    "As many calls were on as your account can have at once; we will try again shortly."
)

#: ...and when the phone system was not answering, so nothing was placed.
ENGINE_DOWN_REASON = "The phone system was not answering; we will try again shortly."

#: ...and when a call with them was still on the line when it fell due.
ON_A_CALL_REASON = "They were still on a call with us; we will try again shortly."

#: They are off a call with the business that is not written up yet. The words are a campaign's for
#: the same wait (`campaigns/waiting_words.json`).
JUST_SPOKEN_RULE: Final = "just_spoken"
JUST_SPOKEN_REASON: Final = "They were just on a call with you."

#: The code of a dial refused because calls are starting too fast
#: (`vendor_http.EngineRateLimitedError`, `dial_lines.engine_backoff_refusal`).
ENGINE_RATE_LIMITED_RULE: Final = "engine_rate_limited"

#: The refusals that waiting lifts rather than that the phone system refused, each with the
#: sentence the client reads on the deferred call-back: no line was free, the dial reached
#: the phone system after the calling hours we sent it had closed (D-872), which is deferred
#: under the gate's own rule exactly as if the gate had refused it a moment later, or the
#: phone system could not be reached or was held for not answering (`engine/outage.py`).
_WAIT_REFUSALS = {
    LINES_BUSY_RULE: LINES_BUSY_REASON,
    PERSON_ON_A_CALL_RULE: ON_A_CALL_REASON,
    CALL_LINES_BUSY_RULE: ACCOUNT_LINES_BUSY_REASON,
    # Too many calls starting at once: our own pacing or the carrier's, and the same wait.
    ENGINE_RATE_LIMITED_RULE: LINES_BUSY_REASON,
    CALLING_HOURS_RULE: CALLING_HOURS_REASON,
    **dict.fromkeys(ENGINE_DOWN_CODES, ENGINE_DOWN_REASON),
}

#: They rang in, or somebody of the business rang them, at the time of a call back they were
#: promised: that was the talk it was for.
TALKED_AT_ITS_TIME_REASON: Final = "You were talking with them at that time, so no call was needed."
#: How long before the promised time a talk still is the one it was promised for.
TALKED_AT_ITS_TIME: Final = timedelta(minutes=15)
#: ...and when a new lead's retry stood down because they answered (or rang in) since.
RETRY_NOT_NEEDED_REASON = "They answered an earlier call, so this retry was not needed."

#: ...and when a Follow-up's agent was deleted: its step then chooses who calls.
AGENT_DELETED_REASON = "The agent for this call was deleted."

#: What the caller hears about, in the ledger sense, when they call their own callback off.
CANCELLED_BY_CALLER_REASON = "The caller asked us not to ring them back."

#: Refusals about how the ACCOUNT is set up, which no wait inside the grace window lifts: the
#: agent works nowhere a call can be placed through (D-1019), or the business may call out only
#: from a 1600 number (D-1181).
#: Ended at the promised time with the gate's own sentence, which names the fix, rather than
#: retried for two hours and shown as run out of time.
_SETUP_REFUSALS = frozenset({NO_ASSIGNMENT_RULE, REGULATED_NUMBER_RULE})


def _why_not_placed(code: str) -> str:
    """What the owner reads of a dial refused before it rang: the cause where one is known (no
    number of theirs to ring from, its papers not accepted), as a campaign's people list says it.
    The phone system's own refusal has no cause to name."""
    known = None if code == callbacks.DIAL_REFUSED_RULE else named_reason(code)
    return known or DIAL_FAILED_REASON


#: What holds a message back for a while and not for good, so the call-back waits for it.
_MESSAGE_WAITS: Final = frozenset(
    {played_message.MESSAGE_MAKING, played_message.MESSAGE_CANNOT_PLAY}
)


async def _talking_at_its_time(
    session: AsyncSession, callback: callbacks.DueCallback
) -> RetryVerdict:
    """Has this person talked with the business at the promised time? Rung after that, they are
    asked again about what they have just said. A talk from before it was promised never counts,
    and one in which they asked for a call again has booked its own."""
    # `retry_still_wanted` looks from a minute before the moment it is given.
    promised = (callback.booked_at or callback.requested_at) + timedelta(minutes=1)
    return await retry_still_wanted(
        session,
        lead_id=callback.lead_id,
        phone_e164=callback.phone_e164,
        booked_at=promised
        # A later try of one they did not pick up: any talk since that try is the one it was for.
        if (callback.source_execution_id or "").startswith(callbacks.ASKED_AGAIN_PREFIX)
        else max(promised, callback.requested_at - TALKED_AT_ITS_TIME),
    )


async def dispatch_due_callbacks(tenant_id: UUID, slots: int) -> dict[str, int]:
    """One tenant's slice of a tick: settle what is finished, expire what is stale, dial
    what is due. Returns `{"dialled", "blocked", "settled"}`.

    **THE SHAPE IS `_dispatch_for_campaign`'S, DELIBERATELY.** The claim commits before the
    first dial and every dial gets its own transaction, for the reason that function spells
    out at length: a single transaction around the batch means anything escaping the loop
    after the engine accepted a call — `CancelledError` from a deploy or a job timeout, a
    `BaseException` `except Exception` does not catch — rolls the CLAIM back too, and the
    next tick rings somebody whose phone has already rung. With the claim committed first
    that failure leaves the callback `dialing` against a committed `calls` row, and
    `settle_dialled` ends it without a second ring.

    **EVERY REFUSAL IS SETTLED OR RETRIED EXPLICITLY, AND NEITHER FOR EVER.**
    `PERSON_LEVEL_REFUSALS` — the gate's own classification, never a second opinion here —
    decides which; `callbacks.service.GRACE` is what bounds the retry side regardless of
    the classification, which is the part `tests/dispatch_refusal_settlement_test.py`'s
    three livelocks did not have.
    """
    dialled = blocked = 0
    async with tenant_session(tenant_id) as session:
        settled = await callbacks.settle_dialled(session, askable=askable_handles())
        # A campaign's call-backs follow it (D-914): called off when it stopped or was archived,
        # held while it is paused, back in line once it resumed. Before `expire_stale`, so a
        # held one never runs out of time behind the pause, and before the claim.
        settled += await callbacks.call_off_for_ended_campaigns(session, tenant_id=tenant_id)
        await callbacks.hold_for_paused_campaigns(session)
        await callbacks.release_resumed(session)
        await callbacks.carry_over_again(session)
        settled += await callbacks.expire_stale(session)
        due = await callbacks.claim_due(session, limit=min(slots, MAX_PER_TICK))
    # The claim is COMMITTED here. Everything below runs in its own short transaction.

    for callback in due:
        attempt = new_lead_attempt(callback.source_execution_id)
        # A Follow-up's call (D-940): dialled like any call-back, and its run is told what
        # became of it.
        step_call = follow_up_runner.parse_callback_key(callback.source_execution_id)
        # A booking's own call (D-1332): stood down when the booking moved on since.
        booking = appointment_calls.parse_key(callback.source_execution_id)
        async with tenant_session(tenant_id) as session:
            if booking is not None and not await appointment_calls.still_wanted(session, booking):
                await callbacks.settle(
                    session,
                    callback.id,
                    status="cancelled",
                    reason=appointment_calls.STALE_REASON,
                )
                continue
            wanted = (
                await follow_up_runner.callback_still_wanted(session, step_call)
                if step_call is not None
                else "dial"
            )
            if wanted in ("stale", "with_colleague"):
                await callbacks.settle(
                    session,
                    callback.id,
                    status="cancelled",
                    reason=people_moves.WITH_A_COLLEAGUE
                    if wanted == "with_colleague"
                    else follow_up_runner.STALE_CALLBACK_REASON,
                )
                continue
            if wanted == "being_written":
                await callbacks.defer(
                    session, callback.id, rule=JUST_SPOKEN_RULE, reason=JUST_SPOKEN_REASON
                )
                continue
            if step_call is not None:
                aside = await follow_up_runner.callback_held_until(session, step_call)
                if aside is not None:
                    await callbacks.wait_until_open(
                        session,
                        callback.id,
                        at=aside.until,
                        rule=follow_up_standing.HELD_RULE,
                        reason=follow_up_standing.HELD_REASONS[aside.why],
                    )
                    continue
            if (
                attempt is not None
                and attempt[0] > 0
                and not get_settings().client_new_lead_retry_on
            ):
                # Calling new people again is off for every client (D-1403); a Follow-up's own try
                # was asked about above.
                await callbacks.settle(
                    session,
                    callback.id,
                    status="cancelled",
                    reason=follow_up_runner.STALE_CALLBACK_REASON,
                )
                continue
            # A RETRY OF A NEW LEAD'S CALL (D-716) was booked before the last try's outcome
            # was known; it stands down once they answered and waits while they are on a
            # call. Before the gate, so a retry nobody needs costs no DNC read.
            retry = (attempt is not None and attempt[0] > 0) or (
                step_call is not None and step_call.attempt > 0
            )
            if retry:
                since = callback.booked_at
                if step_call is not None:
                    tried = await follow_up_runner.last_tried_at(session, step_call)
                    since = min(filter(None, (since, tried)), default=None)
                verdict = await retry_still_wanted(
                    session,
                    lead_id=callback.lead_id,
                    phone_e164=callback.phone_e164,
                    booked_at=since,
                )
                if verdict == "answered":
                    await callbacks.settle(
                        session, callback.id, status="cancelled", reason=RETRY_NOT_NEEDED_REASON
                    )
                    if step_call is not None:
                        await follow_up_runner.call_answered_elsewhere(session, step_call)
                    continue
                if verdict == "on_a_call":
                    await callbacks.defer(
                        session, callback.id, rule="lead_on_a_call", reason=ON_A_CALL_REASON
                    )
                    continue
                if verdict == "being_written":
                    await callbacks.defer(
                        session, callback.id, rule=JUST_SPOKEN_RULE, reason=JUST_SPOKEN_REASON
                    )
                    continue
            if await callbacks.hold_if_campaign_paused(session, callback.id):
                blocked += 1
                continue
            # A call-back its campaign's pause held keeps to that campaign's calling hours
            # once released (D-914); the gate below knows only the platform's.
            if await callbacks.defer_to_window(
                session, callback, rule=CALLING_HOURS_RULE, reason=CALLING_HOURS_REASON
            ):
                blocked += 1
                continue
            by_hand = (
                await people_moves.why_not_ring(
                    session,
                    campaign_id=await _campaign_of(session, callback),
                    phone_e164=callback.phone_e164,
                    since=callback.booked_at,
                )
                if booking is None
                else None
            )
            if by_hand is not None:
                await callbacks.settle(session, callback.id, status="cancelled", reason=by_hand)
                if step_call is not None:
                    await follow_up_runner.call_answered_elsewhere(session, step_call)
                continue
            if await _asked_too_long_ago(session, callback):
                await callbacks.settle(
                    session,
                    callback.id,
                    status="missed",
                    reason=waiting_reason(forms.TOO_LATE_RULE),
                )
                continue
            # THE GATE (hard rule 5), per callback, at the moment of dialling. This is the
            # dispatch tick DNC additions must precede, and its DNC read is uncached — so a
            # number suppressed between the promise and its time is refused here, on this
            # very tick, whether or not anything cancelled the row first.
            #
            # The halt is read PAST the in-process memo first, for the reason
            # `campaign_dispatch._dispatch_for_campaign` gives: `_run_tick` primed that
            # memo before this loop, `check_dispatch` would answer from it for up to five
            # seconds after an operator halts in the API process, and a dial placed after
            # `dial_recall`'s one scan is never recalled by anything.
            # Who it is for and what they asked, from the call it was promised on: their name,
            # their row of a campaign's list, and the campaign, which counts this call too. A
            # campaign still going rings it back through its own engine agent (D-1003), so the
            # person hears the campaign that promised it; else the line the call came in on, a
            # live line in the agent's voice, the agent's own (D-1019), or the campaign again
            # if it has ended, held for this call below. The gate asks that holder.
            speaks = await calls_now(
                session,
                agent_id=callback.agent_id,
                origin_call_id=callback.source_call_id,
                lead_id=callback.lead_id,
            )
            if speaks != callback.agent_id and booking is None:
                if step_call is not None:
                    await callbacks.settle(
                        session, callback.id, status="cancelled", reason=AGENT_DELETED_REASON
                    )
                    await follow_up_runner.call_again_from_the_step(session, step_call)
                    continue
                if speaks is not None:
                    await callbacks.give_to(session, callback.id, agent_id=speaks)
                    callback = replace(callback, agent_id=speaks)
            origin = await call_origin(
                session,
                source_call_id=callback.source_call_id,
                lead_id=callback.lead_id,
                phone_e164=callback.phone_e164,
            )
            # About a call that played a message: the same person hears the campaign's message
            # again, or, with none to play, is not rung. Never an agent in its place.
            again = None
            if callback.source_call_id is not None:
                try:
                    again = await played_message.again(
                        session, tenant_id=tenant_id, call_id=callback.source_call_id
                    )
                except ProblemError as unplayable:
                    if unplayable.code in _MESSAGE_WAITS:
                        await callbacks.defer(
                            session, callback.id, rule=unplayable.code, reason=unplayable.detail
                        )
                    else:
                        await callbacks.settle(
                            session,
                            callback.id,
                            status="refused",
                            rule=unplayable.code,
                            reason=unplayable.detail,
                        )
                    blocked += 1
                    continue
            if again is None and step_call is None and attempt is None and booking is None:
                spoken = await _talking_at_its_time(session, callback)
                if spoken == "answered":
                    await callbacks.settle(
                        session, callback.id, status="cancelled", reason=TALKED_AT_ITS_TIME_REASON
                    )
                    continue
                if spoken == "being_written":
                    await callbacks.defer(
                        session, callback.id, rule=JUST_SPOKEN_RULE, reason=JUST_SPOKEN_REASON
                    )
                    continue
            agent_id = callback.agent_id if again is None else again.agent_id
            via = (
                await dial_through(
                    session,
                    agent_id=callback.agent_id,
                    lead_id=callback.lead_id,
                    origin_call_id=callback.source_call_id,
                    campaign_id=origin.campaign_id,
                )
                if again is None
                else await campaign_through(
                    session, agent_id=again.agent_id, campaign_id=again.campaign_id
                )
            )
            if (await get_platform_status(force_refresh=True)).outbound_halted:
                decision = DispatchDecision(
                    allowed=False, rule=BIG_RED_SWITCH_RULE, reason=BIG_RED_SWITCH_REASON
                )
            else:
                decision = await check_dispatch(
                    session,
                    tenant_id=tenant_id,
                    agent_id=agent_id,
                    phone_e164=callback.phone_e164,
                    # Read fresh three lines up, once per call-back.
                    halt_read_by_caller=True,
                    campaign_id=via.campaign_id,
                    number_id=via.number_id,
                    line=via.line,
                    unassigned=via.unassigned,
                    running_campaign_id=origin.campaign_id,
                )
            if not decision.allowed:
                rule = decision.rule or "unknown"
                record_compliance_block(rule=rule)
                if rule in PERSON_LEVEL_REFUSALS:
                    # A fact about the PERSON. Waiting cannot lift it, so the promise ends
                    # now with the gate's own sentence on it rather than being retried for
                    # two hours to reach the same answer.
                    await callbacks.settle(
                        session,
                        callback.id,
                        status="refused",
                        rule=rule,
                        reason=decision.reason,
                    )
                    if step_call is not None:
                        await follow_up_runner.call_refused(session, step_call, rule=rule)
                elif rule in _SETUP_REFUSALS:
                    await callbacks.settle(
                        session,
                        callback.id,
                        status="refused",
                        rule=rule,
                        reason=decision.reason,
                    )
                    if step_call is not None:
                        await follow_up_runner.call_refused(session, step_call, rule=rule)
                elif rule in TRIAL_DIAL_REFUSALS:
                    # A fact about the ACCOUNT that no wait inside the grace window lifts:
                    # a trial account places no call backs. Ended now, in words that say
                    # what to do, rather than "waiting" for two hours (F-5).
                    await callbacks.settle(
                        session,
                        callback.id,
                        status="refused",
                        rule=rule,
                        reason=TRIAL_CALLBACK_REASON,
                    )
                    if step_call is not None:
                        await follow_up_runner.call_refused(session, step_call, rule=rule)
                elif (
                    booking is not None
                    and decision.opens_at is not None
                    and not await appointment_calls.comes_in_time(
                        session, booking, at=decision.opens_at
                    )
                ):
                    # Called as often as one person may be in a day, until after their time: said
                    # on the booking now, while there is time to ring them by hand.
                    await callbacks.settle(
                        session,
                        callback.id,
                        status="cancelled",
                        reason=appointment_calls.NO_TIME_LEFT_REASON,
                    )
                elif (
                    rule == CALLING_HOURS_RULE
                    and step_call is not None
                    and (
                        opens := await follow_up_runner.when_open_again(
                            session, step_call, opens=next_ring_opening()
                        )
                    )
                    is not None
                ):
                    await callbacks.wait_until_open(
                        session, callback.id, at=opens, rule=rule, reason=decision.reason
                    )
                else:
                    # No day in it: past its grace this call back is over, whenever they may be
                    # rung again, and the sentence is read on later days too.
                    await callbacks.defer(
                        session,
                        callback.id,
                        rule=rule,
                        # Nor "on a call now": it is read once that call is over too.
                        reason=ON_A_CALL_REASON
                        if rule == PERSON_ON_A_CALL_RULE
                        else decision.reason and said_now(decision.reason, None),
                    )
                blocked += 1
                log.info(
                    "callback_blocked",
                    extra={
                        "tenant_id": str(tenant_id),
                        "rule": rule,
                        # THE PROMISED TIME, IST — the one field that turns this line into
                        # something an operator can act on. "A call-back was blocked" is a
                        # metric; "the 16:00 one was blocked" is the row a client is about
                        # to ask about. Not PII (hard rule 6): an instant, no number, no
                        # name, and it is already on the client's own screen.
                        "promised_for": promised_for(callback.requested_at),
                    },
                )
                continue

            # Their own words on the call it was promised on, by today's rules (D-1264). Last
            # before the dial, so only a call back about to ring pays for reading them.
            if step_call is None and attempt is None and booking is None:
                refused = await refused_on_its_call(session, callback)
                if refused is not None:
                    await _refused_after_all(session, tenant_id, callback, refused)
                    blocked += 1
                    continue

            # A campaign that ended since it promised this holds no engine agent now: it is
            # given one for this call (`dial_through` step e), after the gate so a refused
            # call takes no setup, and the tick gives it back once the call is over.
            try:
                via = await hold_for_dial(via, tenant_id=tenant_id)
            except Exception as exc:
                code = exc.code if isinstance(exc, ProblemError) else type(exc).__name__
                blocked += 1
                log.warning("callback_hold_failed", extra={"code": code})
                await callbacks.defer(
                    session,
                    callback.id,
                    rule=code,
                    reason=_WAIT_REFUSALS.get(code) or _why_not_placed(code),
                )
                continue

            reason = await callbacks.why_we_ring(session, callback)
            link = callbacks.link_callback_to_call(
                callback.id, phone_e164=callback.phone_e164, campaign_id=origin.campaign_id
            )
            if booking is not None:
                link = appointment_calls.link_if_wanted(booking, callback.id, link)
            filed = None if again is None else _PlaysAgain(link, again.campaign_id)
            try:
                # THE ONE OUTBOUND ENTRY POINT. Not a parallel dial path: everything a dial
                # is supposed to inherit — the A/B arm, the resolved DLT header, the intent
                # row written before the phone can ring, and whatever `CallContext` carries
                # by the time you read this — arrives here for free precisely because this
                # is the same function the campaign tick and the "call this lead" button
                # call. A second dial path would have to be told about each of them.
                await dispatch_call(
                    session,
                    tenant_id=tenant_id,
                    agent_id=agent_id,
                    lead_id=callback.lead_id,
                    phone_e164=callback.phone_e164,
                    lead_name=reason.name or origin.name,
                    context_note=reason.note,
                    why=reason.why,
                    on_reserved=(
                        follow_up_runner.link_run_to_call(
                            step_call.run_id, step_call.attempt, then=link
                        )
                        if step_call is not None
                        else filed or link
                    ),
                    contact_details=origin.details,
                    campaign=via.campaign,
                    number_id=via.number_id,
                    line=via.line,
                    plays=None if again is None else again.message,
                )
            except callbacks.CallbackNoLongerClaimedError:
                # Settled by another writer since the claim (an erasure, in practice).
                # Nothing was dialled and the row already says why, so nothing is written, but
                # for a booking's call, whose booking may have changed and not its row.
                if booking is not None:
                    await callbacks.settle(
                        session,
                        callback.id,
                        status="cancelled",
                        reason=appointment_calls.STALE_REASON,
                    )
                log.info("callback_settled_before_dial", extra={"callback_id": str(callback.id)})
                blocked += 1
                continue
            except DialUnconfirmedError as unconfirmed:
                log.warning(
                    "callback_dial_unconfirmed",
                    extra={"call_id": str(unconfirmed.call_id), "code": unconfirmed.code},
                )
                if await can_still_say(session, unconfirmed.call_id):
                    # Left `dialing` on its call, which the reconciliation sweep asks the
                    # engine about by our reference (`pipeline._settle_lost_dial`): adopted,
                    # the call-back settles from the call; closed as never placed, it is
                    # dialled again (`callbacks.settle_dialled`). The next try is booked as for a
                    # call that went out: adopted and unanswered, it would otherwise be the last.
                    await _book_next_try(session, tenant_id, callback, step_call, attempt)
                    dialled += 1
                    continue
                await callbacks.settle(
                    session,
                    callback.id,
                    status="failed",
                    reason=UNCONFIRMED_REASON,
                    call_id=unconfirmed.call_id,
                )
                continue
            except Exception as exc:
                # Refused before any line was seized: the account's pacing or line limit
                # (`dispatch_call` enforces both), or the phone system declining the
                # request. Back on the ladder rather than settled, and the grace window is
                # what stops that being for ever. A failure that may have rung somebody is
                # `DialUnconfirmedError`, handled above, and is never retried.
                code = exc.code if isinstance(exc, ProblemError) else type(exc).__name__
                if filed is not None and filed.call_id is not None:
                    # Imported here: the dialler runs this pass.
                    from apps.workers.campaign_dispatch import settle_recalled_contact

                    await settle_recalled_contact(
                        session, call_id=filed.call_id, rule=callbacks.DIAL_REFUSED_RULE
                    )
                if code in _WAIT_REFUSALS:
                    await callbacks.defer(
                        session,
                        callback.id,
                        rule=code,
                        reason=_WAIT_REFUSALS[code],
                        # Waiting its turn behind other dials of ours: the next tick places it.
                        wait=timedelta()
                        if isinstance(exc, DialsQueuedError)
                        else callbacks.RETRY_AFTER,
                    )
                else:
                    await callbacks.defer(
                        session, callback.id, rule="dial_failed", reason=_why_not_placed(code)
                    )
                blocked += 1
                log.warning("callback_dial_failed", extra={"code": code})
                continue
            await _book_next_try(session, tenant_id, callback, step_call, attempt)
            dialled += 1
    await _give_back_after_calls(tenant_id)
    return {"dialled": dialled, "blocked": blocked, "settled": settled}


async def _campaign_of(session: AsyncSession, callback: callbacks.DueCallback) -> UUID | None:
    campaign_id: UUID | None = await session.scalar(
        text("SELECT campaign_id FROM calls WHERE id = :cid"), {"cid": callback.source_call_id}
    )
    return campaign_id


async def _asked_too_long_ago(session: AsyncSession, callback: callbacks.DueCallback) -> bool:
    """A call somebody asked for by filling a form in again, past the days it may be made in: a
    long pause of its campaign can outlast them."""
    key = callback.source_execution_id or ""
    if not key.startswith(callbacks.AGAIN_FOR_FORM_PREFIX):
        return False
    campaign_id = await _campaign_of(session, callback)
    return campaign_id is not None and await forms.too_late_for(
        session, campaign_id=campaign_id, phone=callback.phone_e164
    )


class _PlaysAgain:
    """`link_callback_to_call` for a call-back that plays a message: also the campaign's own try
    (`campaigns/played_message.file_again`), and the call's id for giving that try back."""

    def __init__(
        self, link: Callable[[AsyncSession, UUID], Awaitable[None]], campaign_id: UUID
    ) -> None:
        self.call_id: UUID | None = None
        self._link = link
        self._campaign_id = campaign_id

    async def __call__(self, session: AsyncSession, call_id: UUID) -> None:
        await self._link(session, call_id)
        await played_message.file_again(session, campaign_id=self._campaign_id, call_id=call_id)
        self.call_id = call_id


async def _refused_after_all(
    session: AsyncSession,
    tenant_id: UUID,
    callback: callbacks.DueCallback,
    refused: RefusedOnTheCall,
) -> None:
    """Call off a call back its caller never wanted, and put a "never call me" on the
    do-not-call list as the reading of a call does, with the same evidence."""
    # The list first: it takes their Follow-up runs before their call backs, and a call back
    # settled before it would be locked in the other order (`runner.hold_for_phones`).
    if refused.never is not None:
        await record_call_optout(
            session,
            tenant_id=tenant_id,
            raw_phone=callback.phone_e164,
            call_id=refused.call_id,
            detected_by=DETECTED_POST_CALL,
            signal=refused.never,
        )
    await callbacks.settle(
        session, callback.id, status="cancelled", reason=CANCELLED_BY_CALLER_REASON
    )
    log.info(
        "callback_refused_on_its_call",
        extra={
            "tenant_id": str(tenant_id),
            "callback_id": str(callback.id),
            "call_id": str(refused.call_id),
            "never": refused.never is not None,
        },
    )


async def _book_next_try(
    session: AsyncSession,
    tenant_id: UUID,
    callback: callbacks.DueCallback,
    step_call: follow_up_runner.CallbackRef | None,
    attempt: tuple[int, str] | None,
) -> None:
    """The try after this one, for a Follow-up's call step or for a new lead's call booked
    before D-940; nothing for any other call-back. In the dial's own transaction."""
    if step_call is not None:
        await follow_up_runner.book_next_try(
            session,
            step_call,
            agent_id=callback.agent_id,
            lead_id=callback.lead_id,
            phone_e164=callback.phone_e164,
        )
    elif attempt is not None:
        await book_retry(
            session,
            tenant_id=tenant_id,
            plan=await follow_up_runner.new_lead_call_plan(session),
            lead_id=callback.lead_id,
            agent_id=callback.agent_id,
            phone_e164=callback.phone_e164,
            attempt=attempt[0],
            root=attempt[1],
        )


async def _give_back_after_calls(tenant_id: UUID) -> None:
    """An ended campaign's engine agent held for a call-back is given back once no call is on
    it, on this visit rather than at the hourly sweep: each one held is one of the client's
    few setups. Last, so one just held for a dial above is kept for its call. Its own
    transaction, and a failure only logged: the sweep retries what this misses, and the
    call-backs above are already settled and dialled."""
    try:
        async with tenant_session(tenant_id) as session:
            await give_back_unneeded(
                session, tenant_id=tenant_id, idle=TEST_HOLDER_IDLE, ended_only=True
            )
    except Exception as exc:
        log.warning(
            "callback_engine_agent_give_back_failed",
            extra={"tenant_id": str(tenant_id), "error": type(exc).__name__},
        )


def promised_for(requested_at: datetime) -> str:
    """The promised instant as IST wall clock, for a log line or an operator's question.

    Here rather than in `service.py` because it exists for the worker's own diagnostics;
    the client's screen renders the instant itself and formats it in the browser.
    """
    return ist_wall_clock(requested_at).strftime("%Y-%m-%d %H:%M IST")


__all__ = [
    "MAX_PER_TICK",
    "dispatch_due_callbacks",
    "promised_for",
]
