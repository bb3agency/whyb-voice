"""What our own call loop asks the API, and what it decides (D-1097).

The loop knows audio. Whose call it is, who may take it, what the agent says and what becomes
of the report are decided here, from our own rows:

* `open_session`: the audio of a call has arrived. The address it came to carries a claim we
  signed, so the call is known before anything the loop says is believed. A call we placed has
  its row already; a call that came in is found by the number it rang.
* `keep_so_far`: what has been said, while the call goes on. A loop that dies leaves this.
* `leaving`: the loop is about to close a stream itself. One that closes without this has lost its
  caller, who is connected again up to `own_loop_reconnects` times (`reliability/held_callers`).
* `record_report`: the loop's one account of the call. Repeats change nothing.
* `hand_over`: put the caller through to whoever can be rung this minute.

A refusal is an answer, never an error: the loop hangs up on it, and the reason is a word of
ours that says nothing about the caller. Hard rule 6: ids and reason words in the logs.
"""

from __future__ import annotations

import asyncio
import hmac
from collections.abc import Awaitable, Callable, Sequence
from dataclasses import dataclass, replace
from datetime import UTC, datetime
from decimal import ROUND_HALF_UP, Decimal
from functools import partial
from typing import Final, Literal
from uuid import UUID

from pydantic import SecretStr
from redis.exceptions import RedisError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared import mayna_hearing
from whyb_shared.engine import (
    CALLER_HIDDEN_VARIABLE,
    EARLIER_CALLS_VARIABLE,
    CallContext,
    HandoffSpec,
)
from whyb_shared.engine_scope import engine_of_handle
from whyb_shared.events import CallStatus
from whyb_shared.extraction import ascii_digits
from whyb_shared.loop_places import address_of
from whyb_shared.plivo_signature import signed_by
from whyb_shared.voice_session import (
    URGENT_HAND_OVER_ASK,
    CallReport,
    CallSpend,
    CameBack,
    EndReason,
    HearingProvider,
    OpenSession,
    RefusedSession,
    VoiceSession,
)

from apps.api.actions.ready import make_ready_soon
from apps.api.agents import handoff_attempts
from apps.api.agents.engine_moves import kept_ref
from apps.api.agents.handoff import (
    HANDOFF_CAME_BACK_SAY,
    HANDOFF_DEGRADED_SAY,
    OnDuty,
    RosterMember,
    handoff_spec,
    ordinary_takers,
    spoken_line_for,
    urgent_came_back_say,
    urgent_takers,
    urgent_unavailable_say,
)
from apps.api.agents.hosted_voices import hosted_voice_id
from apps.api.agents.models import number_on_hold_sql
from apps.api.agents.service import (
    CREDIT_STOP_MESSAGE,
    INBOUND_SILENCE_TRUTHFUL_ANSWER,
    credit_stop_prompt,
)
from apps.api.agents.urgent_calls import help_number_of, urgent_config
from apps.api.agents.voice_pick import Gender, voice_gender
from apps.api.campaigns.job_ref import Job
from apps.api.compliance.service import credits_exhausted
from apps.api.core.alerting import alert
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue, job_id_for
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.crm.caller_lookup import caller_variables
from apps.api.db.base import uuid7
from apps.api.db.session import dialled_number_session, tenant_session
from apps.api.engine import opening_sound, ringing_lines
from apps.api.engine import voice_records as records
from apps.api.engine.business_places import has_room
from apps.api.engine.carriers import Carrier, carrier, line_of_number, plus
from apps.api.engine.clear_companies import COMPANIES, company_of, speaks_language
from apps.api.engine.hand_over_try import HandOverTry, RungPerson
from apps.api.engine.health import count_engine_failure
from apps.api.engine.line_events import ask_for_refill
from apps.api.engine.loop_check import is_check, note_check
from apps.api.engine.mayna_calls import MAYNA, can_hear
from apps.api.engine.own_stack import call_variables
from apps.api.engine.vendor_http import (
    REQUEST_TIMEOUT_S,
    EngineRejectedError,
    request_never_sent,
)
from apps.api.engine.voice_levels import gains_for
from apps.api.engine.voice_parts import (
    earlier_report,
    one_report,
)
from apps.api.engine.voice_records import CallFacts, CallRow, HeldAgent
from apps.api.engine.voice_sessions import SessionCall, build_session
from apps.api.forwarding.testing import queue_early_hang_up, record_lookup_arrival
from apps.api.ingest.service import normalize_phone
from apps.api.reliability import held_callers
from apps.api.reliability.blocked_callers import flag, is_blocked, note_turned_away
from apps.api.reliability.call_claims import CallClaim, read_claim
from apps.api.reliability.carrier_signing import plivo_tokens
from apps.api.reliability.service import enqueue_outbox
from apps.api.reliability.untaken_callers import note_refused, note_untaken
from apps.api.worker import hearing_rest, unheard, voice_places

log = get_logger(__name__)

#: `workers/opening_sound.make_opening_sound`. A literal so `scripts/check_job_wiring` reads it.
MAKE_OPENING_JOB: Final = "make_opening_sound"

#: The job that turns a finished call into a lead, whichever engine ran it.
INGEST_JOB: Final = "ingest_engine_event"

#: A caller is listening to nothing while this runs, so it answers or fails.
OPEN_BUDGET_S: Final = 2.5
#: The caller lookup alone: without it the agent still answers, only not by name.
LOOKUP_BUDGET_S: Final = 0.4
#: The recording link outlives the longest call and the loop's retries after it.
RECORDING_LINK_S: Final = 4 * 3600
#: How long the report of a caller's first time on the line is waited for when they come back,
#: so the agent knows what was said. The loop asks again for longer than this (`api_client.open`).
PART_REPORT_WAIT_S: Final = 3.0
#: What a caller who comes back is given at the least, however little of the call's own limit is
#: left: enough to be told nobody is free and to agree a call-back.
CAME_BACK_AT_LEAST_S: Final = 45
#: Streams whose address carried no claim of ours that the phone company is asked about in a
#: minute. Every address we write carries one, so this is for a carrier that drops it.
UNSIGNED_A_MINUTE: Final = 30
#: An answered call at least this long has something on its recording.
RECORDING_EXPECTED_S: Final = 10
#: What the phone company is given to say whether a transfer it did not answer for was made.
MOVED_LOOK_S: Final = 3.0
#: What it is given to say which account holds the number, which is two requests more. Unsaid, our
#: own account is tried: it refuses a client's call at once and the agent says nobody is free.
LINE_LOOK_S: Final = 4.0
#: What the agent is told of a caller whose line to it broke.
LINE_BROKE_SAY: Final = (
    "The line to this person broke for a few seconds and they have just been connected to you "
    "again. They may have heard you stop in the middle of a sentence. In one short sentence of "
    "your own, say sorry that the line broke. Then go on from the last thing that was said: ask "
    "your last question again if they had not answered it. Do not greet them again, do not "
    "introduce yourself again and do not begin the call from the start."
)


Refusal = Literal[
    "carrier_unsigned",
    "claim_not_ours",
    "claim_expired",
    "call_unknown",
    "call_over",
    "number_unknown",
    "platform_line",
    "number_held",
    "no_agent",
    "agent_off",
    "agent_unsafe",
    "agent_elsewhere",
    "account_closed",
    "not_published",
    "not_set_up",
    "business_full",
    "number_blocked",
]
#: Refusals that mean something of ours is wrong, with what to do about it.
_ALARMED: Final[dict[Refusal, str]] = {
    "carrier_unsigned": "a call's audio reached our own call server without Plivo's signature "
    "over its address, or with one our Plivo Auth Token does not make. If nobody is probing the "
    "call service, check that PLIVO_AUTH_TOKEN is a current token of the account and that "
    "VOICE_WORKER_STREAM_URL is exactly the address Plivo is given",
    "claim_not_ours": "a call's audio arrived with an address we did not write. If nobody is "
    "probing the call service, ENGINE_INTAKE_KEK differs between voice-runtime and the api",
    "number_unknown": "a number reached our call service that no account holds. Point it away "
    "or release it with the phone company",
    "no_agent": "a number that reaches our call service has no live agent or inbound line",
    "agent_elsewhere": "a number rings our call service while its agent still lives on another "
    "engine. Move the agent, or point the number back",
    "not_published": "a live agent has no record on our call service. Publish it again",
    "not_set_up": "our call service answered a call without the keys or the voice it needs. "
    "Check the speech and model keys in the ops console",
}


def verify_loop(header: str | None) -> bool:
    """THE credential of this surface (`scripts/check_public_routes`): the one standing secret
    our loop holds, compared in constant time. Nothing is accepted while none is set."""
    expected = (get_settings().voice_worker_api_token or "").strip()
    presented = (header or "").removeprefix("Bearer ").strip()
    matched = hmac.compare_digest(presented.encode(), (expected or "unset").encode())
    return bool(expected) and matched


class NotYetError(Exception):
    """What this call needs is still on its way to us: what was said so far, from the loop the
    caller was on, or the phone company's id of a call we have only just placed. Ask again.
    Expected, and nobody's fault, so not an error of ours that wakes anybody."""


class _RefusedError(Exception):
    def __init__(self, reason: Refusal, **ids: str) -> None:
        super().__init__(reason)
        self.reason: Refusal = reason
        self.ids = ids


async def open_session(request: OpenSession) -> VoiceSession | RefusedSession:
    try:
        async with asyncio.timeout(OPEN_BUDGET_S):
            return await _open(request)
    except _RefusedError as refused:
        if is_check(request.carrier_call_id):
            await note_check(request, refused.reason)
            return RefusedSession(reason=refused.reason)
        ids = {"carrier": request.carrier, **refused.ids}
        await _note_refusal(refused)
        await note_refused(request.carrier_call_id)
        log.warning("voice_session_refused", extra={**ids, "reason": refused.reason})
        if (advice := _ALARMED.get(refused.reason)) is not None:
            alert(
                "ROUTE_HANDLER",
                "voice_call_refused",
                detail=f"{refused.reason}: {advice}.",
                episode=f"{refused.reason}:{refused.ids.get('agent_id', '')}",
                **ids,
            )
        if refused.reason == "not_set_up":
            # A key or a voice of ours is missing, so every call on the loop ends like this one.
            await count_engine_failure(records.ENGINE, kind="server_error")
        return RefusedSession(reason=refused.reason)
    except TimeoutError:
        raise ProblemError(
            kind="transient",
            code="voice_session_slow",
            title="The call could not be prepared in time",
            detail="Our records did not answer in time.",
        ) from None


async def _note_refusal(refused: _RefusedError) -> None:
    """Keep the reason on a call we already hold, so its ending is recorded as the refusal it
    was and not as a loop that never answered. Not for a claim that was not ours: that says
    nothing about the call it named."""
    call_id = refused.ids.get("call_id")
    if call_id is None or refused.reason in ("claim_not_ours", "call_over"):
        return
    async with tenant_session(UUID(refused.ids["tenant_id"])) as session:
        await session.execute(
            text(
                "UPDATE voice_calls SET cause = :reason, updated_at = now() "
                "WHERE id = :id AND opened_at IS NULL AND settled_at IS NULL"
            ),
            {"id": UUID(call_id), "reason": refused.reason},
        )


async def _carrier_signed(request: OpenSession) -> bool:
    """Did Plivo open this stream? Asked only where the loop could see Plivo's own request
    (`OpenSession.carrier_signature`), and there it is required: our claim says which call the
    address is for, this says the phone company is the one who used it. The address Plivo signs is
    the one `call_claims.stream_address` wrote, so it is rebuilt from the same setting."""
    signed = request.carrier_signature
    if signed is None or request.carrier != "plivo":
        return True
    cfg = get_settings()
    # Only a loop on our own server sees the carrier's request, wherever new calls go by now.
    address = address_of(cfg, "own_server")
    if not address:
        return False
    # The token a rotation just replaced is accepted for `carrier_signing.RETIRED_S`, as on
    # voice-runtime's HTTP routes: Plivo signs with each while both are active, so a stream
    # opened in that hour must not be refused for the older one.
    tokens = {cfg.plivo_auth_token} if cfg.plivo_auth_token else set()
    try:
        tokens.update(await plivo_tokens())
    except ProblemError as exc:
        log.warning("carrier_signing_unread", extra={"error": exc.code})
    url = f"{address.rstrip('/')}/ws/plivo"
    url += f"?{signed.query}" if signed.query else ""
    # V3 is made with the token of the account the call belongs to, which for a client's number
    # is its own sub-account's (D-1126) and is never held here; Ma-V3 always with the main
    # account's, which is ours, so it alone admits every client's call.
    return any(
        signed_by(token, method="GET", url=url, nonce=signed.nonce, presented=presented)
        for token in tokens
        for presented in (signed.signature, signed.main_signature)
    )


async def _open(request: OpenSession) -> VoiceSession:
    if not await _carrier_signed(request):
        raise _RefusedError("carrier_unsigned")
    claim = await _claim(request)
    if claim.engine_call_id:
        try:
            tenant_id, call_id = records.parse_call_ref(claim.engine_call_id)
        except ProblemError:
            raise _RefusedError("call_unknown") from None
        return await _take(tenant_id, call_id, request, claim)
    held = await records.find_call(request.carrier_call_id)
    if held is None and claim.engine_call_id is not None:
        # One we placed, picked up before its dial had told us the phone company's id for it.
        raise NotYetError
    if held is None:
        held = await _answer(request, claim)
    return await _take(*held, request, claim)


async def _claim(request: OpenSession) -> CallClaim:
    """What the stream address said, or the phone company's own word where an address carries
    nothing (a stream set up once in its console)."""
    if request.claim:
        claim = read_claim(request.claim, request.signature)
        # A hand-over or forward claim rides an address the phone company fetches to dial the
        # person; it is ours, but it was never written to open a stream, and would open one as
        # the call.
        if (
            claim is None
            or claim.hands_over
            or claim.forwards
            or claim.also
            or claim.carrier_call_id not in ("", request.carrier_call_id)
        ):
            raise _RefusedError("claim_not_ours")
        return claim
    if not await _may_ask_the_phone_company():
        raise _RefusedError("claim_not_ours")
    stated = await carrier(request.carrier).call(request.carrier_call_id)
    if stated is None or stated.terminal:
        raise _RefusedError("call_unknown")
    return CallClaim(
        written_at=int(datetime.now(UTC).timestamp()),
        engine_call_id=None,
        carrier_call_id=request.carrier_call_id,
        from_number=stated.from_number,
        to_number=stated.to_number,
    )


async def _may_ask_the_phone_company() -> bool:
    """Anybody can open the loop's address and name a call. Each one asked about is one or two
    requests out of the limit our dials share, so strangers get a fixed share of it."""
    key = f"whyb:voice:unsigned:{int(datetime.now(UTC).timestamp()) // 60}"
    try:
        asked = int(await get_redis().incr(key))
        if asked == 1:
            await get_redis().expire(key, 120)
    except RedisError as exc:
        log.warning("voice_unsigned_uncounted", extra={"error": type(exc).__name__})
        return True
    return asked <= UNSIGNED_A_MINUTE


# --- a call that came in --------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Answering:
    """Who answers a number on our own loop, and why they may not."""

    agent_id: UUID | None
    line_id: UUID | None
    #: The engine agent of ours that answers; None when nothing on our loop does.
    ref: str | None
    refusal: Refusal | None


@dataclass(frozen=True, slots=True)
class _Answerer:
    tenant_id: UUID
    agent_id: UUID
    line_id: UUID | None
    ref: str


def _platform_line(e164: str) -> bool:
    """Is `e164` one of the numbers our test calls ring from (the shared trial number, the
    forwarding test's second number)?"""
    settings = get_settings()
    ours = {settings.trial_caller_number, settings.forwarding_test_second_number}
    return ascii_digits(e164) in {ascii_digits(n) for n in ours if n}


async def _answer(request: OpenSession, claim: CallClaim) -> tuple[UUID, UUID]:
    """Record the call against the agent that answers the number it rang."""
    if not claim.fresh():
        raise _RefusedError("claim_expired")
    person, ours = plus(claim.from_number), plus(claim.to_number)
    async with dialled_number_session(ours) as session:
        found = (
            await session.execute(
                text(
                    "SELECT tenant_id, id FROM phone_numbers "
                    "WHERE e164 = :e AND released_at IS NULL"
                ),
                {"e": ours},
            )
        ).first()
    if found is None:
        # Our own shared test numbers belong to no account: a person ringing one back after a
        # test call is expected, and the `number_unknown` advice would have an operator give
        # the number up.
        raise _RefusedError("platform_line" if _platform_line(ours) else "number_unknown")
    tenant_id = UUID(str(found[0]))
    async with tenant_session(tenant_id) as session:
        if await is_blocked(session, person):
            # Stopped while this call was ringing, or voice-runtime could not see that it was
            # (`reliability/blocked_callers`). Before an agent, the credit and a record.
            await flag(person)
            await note_turned_away(request.carrier_call_id)
            raise _RefusedError("number_blocked", tenant_id=str(tenant_id))
        answerer = await _answerer(session, tenant_id, UUID(str(found[1])))
        agent = await _held_agent(answerer.ref, session)
        no_credit = await credits_exhausted(session, tenant_id=tenant_id)
    call_id = uuid7()
    values = await _caller_values(answerer, person, request.carrier_call_id)
    hidden = CALLER_HIDDEN_VARIABLE in values
    earlier = values.pop(EARLIER_CALLS_VARIABLE, "")
    facts = CallFacts(
        person=person,
        ours=ours,
        values=call_variables(
            # A hidden caller's number is the business's own or nobody's, so the agent is not shown
            # it.
            "" if hidden else person,
            CallContext(fields=values, earlier_calls=earlier),
            opening="",
        )
        | ({CALLER_HIDDEN_VARIABLE: "yes"} if hidden else {}),
        no_credit=no_credit,
    )
    async with tenant_session(tenant_id) as session:
        fresh = await records.insert_call(
            session,
            call_id=call_id,
            tenant_id=tenant_id,
            engine_agent_ref=answerer.ref,
            direction="inbound",
            carrier=request.carrier,
            carrier_call_id=request.carrier_call_id,
            status="in_progress",
            time_limit_s=agent.config.max_call_duration_s,
            facts=facts,
        )
        if fresh and not await has_room(session, get_settings(), tenant_id=tenant_id, caller=True):
            # The row goes with the transaction. The phone company then asks what the caller hears
            # instead (`voice-runtime/carrier_routes`), and says when the call is over.
            await note_untaken(request.carrier_call_id, "business_full")
            raise _RefusedError("business_full", tenant_id=str(tenant_id))
        if fresh:
            await record_inbound_call(
                session,
                tenant_id=tenant_id,
                agent_id=answerer.agent_id,
                line_id=answerer.line_id,
                ref=answerer.ref,
                call_id=call_id,
                person=person,
                ours=ours,
                carrier_call_id=request.carrier_call_id,
            )
    if not fresh:
        # The same call opened twice at once: the first one's record is the call.
        held = await records.find_call(request.carrier_call_id)
        if held is None:
            raise _RefusedError("call_unknown")
        return held
    return tenant_id, call_id


async def answering(session: AsyncSession, number_id: UUID) -> Answering:
    """The live line the number is on, else the agent that holds it, with every reason not to
    answer asked in the order an operator would fix them. One account of it for the call being
    answered and for the one our loop never saw (`workers/voice_calls`)."""
    row = (
        await session.execute(
            text(
                f"SELECT {number_on_hold_sql('n')} AS held, o.status AS account, o.deleted_at, "
                "EXISTS (SELECT 1 FROM tenant_erasure_requests e WHERE e.tenant_id = n.tenant_id) "
                "AS erasing, l.id AS line_id, l.engine_agent_ref AS line_ref, "
                "COALESCE(l.agent_id, n.agent_id) AS agent_id, a.status, a.direction, "
                "a.engine_agent_ref AS agent_ref, a.inbound_silence_reason AS silence "
                "FROM phone_numbers n JOIN organizations o ON o.id = n.tenant_id "
                "LEFT JOIN inbound_lines l ON l.id = n.inbound_line_id AND l.archived_at IS NULL "
                "AND l.published_at IS NOT NULL AND l.engine_agent_ref IS NOT NULL "
                "LEFT JOIN agents a ON a.id = COALESCE(l.agent_id, n.agent_id) "
                "AND a.deleted_at IS NULL AND a.archived_at IS NULL WHERE n.id = :id"
            ),
            {"id": number_id},
        )
    ).one()
    held = str(row.line_ref or row.agent_ref or "")
    ours: str | None = held or None
    if held and engine_of_handle(held, selected=get_settings().engine) != records.ENGINE:
        # The agent or line moved to another engine and this number, held by our carrier, did
        # not. What it left here goes on answering it (`agents/engine_moves`).
        ours = await kept_ref(session, engine=records.ENGINE, like=held)
    refusal: Refusal | None = None
    if row.deleted_at is not None or row.account == "churned" or row.erasing:
        refusal = "account_closed"
    elif row.held:
        refusal = "number_held"
    elif (
        row.status is None
        or not held
        or (not row.line_ref and row.direction not in ("inbound", "both"))
    ):
        refusal = "no_agent"
    elif row.status != "live":
        refusal = "agent_off"
    elif row.silence == INBOUND_SILENCE_TRUTHFUL_ANSWER:
        # Proved unable to tell a caller it is an AI: its numbers are unbound, and this is the
        # call that arrived before they were (hard rule 5).
        refusal = "agent_unsafe"
    elif ours is None:
        refusal = "agent_elsewhere"
    return Answering(
        agent_id=UUID(str(row.agent_id)) if row.status is not None else None,
        line_id=row.line_id,
        ref=ours,
        refusal=refusal,
    )


async def _answerer(session: AsyncSession, tenant_id: UUID, number_id: UUID) -> _Answerer:
    found = await answering(session, number_id)
    if found.refusal is not None or found.agent_id is None or found.ref is None:
        raise _RefusedError(
            found.refusal or "no_agent",
            tenant_id=str(tenant_id),
            agent_id=str(found.agent_id or ""),
        )
    return _Answerer(tenant_id, found.agent_id, found.line_id, found.ref)


async def _held_agent(ref: str, session: AsyncSession) -> HeldAgent:
    try:
        return await records.read_agent(ref, session)
    except ProblemError:
        raise _RefusedError("not_published") from None


async def _caller_values(answerer: _Answerer, person: str, carrier_call_id: str) -> dict[str, str]:
    """Who is calling, from the client's own records (`worker/engine_lookups` for the engines
    that ask over HTTP). Never the reason a call is not answered.

    A forwarding test counts its arrivals by the phone company's id: our loop may ask for one
    call twice, and each asking mints an id of its own until the first is recorded."""
    # Withheld: no number, or a stand-in for one that nothing can ring.
    withheld = normalize_phone(person) is None
    nobody_known = {CALLER_HIDDEN_VARIABLE: "yes"} if withheld else {}
    if not person:
        return nobody_known

    async def look() -> dict[str, str]:
        async with tenant_session(answerer.tenant_id) as session:
            verdict = await record_lookup_arrival(
                session,
                tenant_id=answerer.tenant_id,
                caller_e164=person,
                engine_call_id=carrier_call_id,
            )
            if verdict.test_id is None and not verdict.caller_hidden and not withheld:
                return await caller_variables(
                    session, agent_id=answerer.agent_id, phone_e164=person, recall=True
                )
        if verdict.test_id is not None:
            await queue_early_hang_up(answerer.tenant_id, verdict.test_id)
            return {}
        return {CALLER_HIDDEN_VARIABLE: "yes"}

    try:
        async with asyncio.timeout(LOOKUP_BUDGET_S):
            return await look()
    except Exception as exc:  # the call goes ahead whatever happened here
        log.warning(
            "voice_caller_lookup_missed",
            extra={"agent_id": str(answerer.agent_id), "error": type(exc).__name__},
        )
        return nobody_known


async def record_inbound_call(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID,
    line_id: UUID | None,
    ref: str,
    call_id: UUID,
    person: str,
    ours: str,
    carrier_call_id: str,
) -> None:
    """The client's own row for a call that came in, under the same id as ours: it is on their
    screen while it is live, and the in-call tools have something to act on. The ingest job
    finds it by its engine id."""
    await session.execute(
        text(
            "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, engine_agent_ref, "
            "direction, from_e164, to_e164, inbound_line_id, carrier_call_id, status, started_at, "
            "voice_settings, created_at, updated_at) VALUES (:id, :tid, :aid, :ecid, :ref, "
            "'inbound', :person, :ours, :line, :ccid, 'in_progress', now(), "
            "(SELECT voice_settings FROM agents WHERE id = :aid), now(), now()) "
            "ON CONFLICT DO NOTHING"
        ),
        {
            "id": call_id,
            "tid": tenant_id,
            "aid": agent_id,
            "ecid": records.call_ref(tenant_id, call_id),
            "ref": ref,
            "person": person or None,
            "ours": ours,
            "line": line_id,
            "ccid": carrier_call_id,
        },
    )


# --- giving the session out -----------------------------------------------------------------


async def _take(
    tenant_id: UUID, call_id: UUID, request: OpenSession, claim: CallClaim
) -> VoiceSession:
    """Mark the call answered and build its session. Asked again for the same call it gives the
    same one, because everything that varies is on the row."""
    async with tenant_session(tenant_id) as session:
        row = await records.load_call(session, call_id, lock=True)
        if row is None or row.carrier != request.carrier:
            raise _RefusedError("call_unknown")
        ids = {"tenant_id": str(tenant_id), "call_id": str(call_id)}
        # The phone company's id is ours to believe only from a signed claim: without one the
        # id must be the one it gave us for this dial, or a stranger could name any.
        known = claim.carrier_call_id or row.carrier_call_id
        if known not in (None, request.carrier_call_id) or (
            row.opened_at is not None and row.carrier_call_id != request.carrier_call_id
        ):
            raise _RefusedError("claim_not_ours", **ids)
        if row.over:
            raise _RefusedError("call_over", **ids)
        if row.opened_at is None and not claim.fresh():
            raise _RefusedError("claim_expired", **ids)
        if claim.again or _phone_not_answered(row, claim):
            row = await _connected_again(session, row, claim, ids)
        elif _came_back(row, claim):
            if row.reported_at is None and not _waited_for_report(claim):
                raise NotYetError
            row = await _nobody_took_them(session, row)
        try:
            agent = await records.read_agent(row.engine_agent_ref, session)
        except ProblemError:
            raise _RefusedError("not_published", **ids) from None
        route = await records.read_route(row.engine_agent_ref, session)
        if route is not None:
            agent = await _urgent_as_it_stands(session, tenant_id, route.agent_id, agent)
        facts = row.facts()
        ordinary: _Rung | None = None
        urgent: _Rung | None = None
        if route is not None:
            if _may_transfer(row, facts, urgent=False):
                ordinary = await _taker(session, route.agent_id, agent, facts)
            if _may_transfer(row, facts, urgent=True):
                urgent = await _urgent_taker(session, route.agent_id, row, agent, facts)
        if facts.no_credit:
            agent = _without_credit(agent)
        if row.opened_at is None and request.claim:
            waited = int(datetime.now(UTC).timestamp()) - claim.written_at
            facts = facts.model_copy(update={"connect_s": max(0, waited)})
        facts = facts.model_copy(
            update={
                "on_cloud": (request.place or get_settings().voice_worker_runs_on)
                == "pipecat_cloud",
                "may_return": request.announces
                and facts.drops < get_settings().own_loop_reconnects
                and carrier(row.carrier).returns_callers,
            }
        )
        await records.save_facts(session, facts, row.id)
        number = await _help_number(session, route.agent_id if route is not None else None)
        back = _so_far(row, facts, agent, help_number=number) if facts.parts else None
        try:
            built = build_session(
                agent,
                SessionCall(
                    ref=row.ref,
                    direction=row.direction,
                    time_limit_s=_time_left_s(row, facts),
                    values=facts.values,
                    opening=facts.opening,
                    secret=route.secret if route is not None else None,
                    hand_over=ordinary.spec if ordinary is not None else None,
                    urgent_line=urgent.spec.spoken_line if urgent is not None else None,
                    urgent_nobody=urgent_unavailable_say(number, team_told=False),
                    recording_url=(
                        await _recording_link(row) if agent.config.call_is_recorded else None
                    ),
                    part=len(facts.parts),
                    came_back=back,
                    unopened=back is not None
                    and facts.parts[-1].dropped
                    and not any(turn.speaker == "agent" for turn in back.turns),
                    comes_back=facts.may_return,
                    own_voice=await _own_voice(row, facts, agent, request),
                    studio_gender=await _studio_gender(session, agent),
                    gender=await voice_gender(session, agent.config.engine_voice_id),
                    gains=await gains_for(session, agent.config),
                    heard_by=await _heard_by(row, facts, agent, request),
                ),
            )
        except ProblemError:
            raise _RefusedError("not_set_up", **ids) from None
        if not _keys_held(built):
            raise _RefusedError("not_set_up", **ids)
        if not facts.spoken_by:
            # The agent can be moved to another voice before this call is charged.
            facts = facts.model_copy(
                update={
                    "spoken_by": built.speaking.provider,
                    "spoken_model": built.speaking.model,
                    "heard_by": built.hearing.provider,
                    "turned_away": agent.override is not None,
                }
            )
        if facts.speaking != built.speaking.provider:
            facts = facts.model_copy(update={"speaking": built.speaking.provider})
            await records.save_facts(session, facts, row.id)
        built = await _with_its_opening(session, agent, built)
        await _opened(session, row, request.carrier_call_id, built.prompt_sha256)
    if request.announces:
        await held_callers.hold(request.carrier_call_id, ref=row.ref, again=facts.may_return)
    if route is not None and not facts.no_credit:
        make_ready_soon(
            tenant_id,
            route.agent_id,
            Job.of(campaign_id=route.campaign_id, inbound_line_id=route.inbound_line_id),
        )
    log.info("voice_session_opened", extra={**ids, "direction": row.direction})
    if (
        agent.forward is not None
        and row.direction == "inbound"
        and row.opened_at is None
        and not carrier(row.carrier).moves_on_close
    ):
        # Now and not when the agent gets to it: what is broken may be its ears or its voice.
        # Beside the session and not before it, so a slow phone company leaves no silence.
        moving = asyncio.create_task(_forward(row.ref))
        _FORWARDING.add(moving)
        moving.add_done_callback(_FORWARDING.discard)
    return built


async def _with_its_opening(
    session: AsyncSession, agent: HeldAgent, built: VoiceSession
) -> VoiceSession:
    """The session with its opening as sound, when that very opening was made in that very voice.
    One that could have been and was not is asked for, for the next caller."""
    sound = await opening_sound.for_call(
        session, agent.ref, said=built.first_words, speaking=built.speaking
    )
    if sound is not None:
        return built.model_copy(update={"opening": sound})
    want = opening_sound.wanted(agent)
    if want is not None and want.text == built.first_words.strip():
        try:
            await enqueue(
                MAKE_OPENING_JOB,
                {"ref": agent.ref},
                job_id=job_id_for(MAKE_OPENING_JOB, want.key),
            )
        except Exception as exc:  # the caller hears the opening spoken live either way
            log.warning("opening_sound_not_asked_for", extra={"error": type(exc).__name__})
    return built


async def _studio_gender(session: AsyncSession, agent: HeldAgent) -> Gender | None:
    """Of a Studio agent's voice, for a stand-in of the same: its sentence that it is an AI is
    worded for it. A Gnani or Koyal voice's is in our own id of it."""
    voice = agent.config.engine_byok_voice_id
    return await voice_gender(session, hosted_voice_id("byok", voice)) if voice else None


async def _own_voice(
    row: CallRow, facts: CallFacts, agent: HeldAgent, request: OpenSession
) -> bool:
    """May this call be spoken in the agent's own voice? Only a Gnani or Koyal voice can be
    refused: to a client that may not use it (`ClearCompany.ready`), to a loop built before it, for
    an agent whose language it does not speak, and past our account's limit (`voice_places`). A
    caller who was connected again keeps the voice they were listening to, the stand-in's too: an
    agent that changed its voice twice would be two people (`voice_worker/gnani.py`)."""
    voice = agent.config.engine_voice_id
    company = company_of(voice)
    if company is None:
        return True
    if (
        not company.ready(row.tenant_id)
        or company.provider not in request.voices
        or not speaks_language(voice, agent.config.language_primary)
    ):
        return False
    if facts.spoken_by and (facts.spoken_by != company.provider or _voice_gave_way(facts)):
        return False
    given = await voice_places.take(company, row.ref, time_limit_s=row.time_limit_s)
    return given or bool(facts.spoken_by)


async def _heard_by(
    row: CallRow, facts: CallFacts, agent: HeldAgent, request: OpenSession
) -> HearingProvider:
    """Mayna, where an operator has it on for this client, the loop knows it, it hears every
    language the agent speaks, it is not failing for everybody (`hearing_rest`) and our account has
    a stream left; else Sarvam. A caller connected again keeps whoever heard them last."""
    cfg = agent.config
    if (
        not MAYNA.ready(row.tenant_id)
        or mayna_hearing.PROVIDER not in request.hearings
        or not can_hear([cfg.language_primary, *cfg.languages_extra])
    ):
        return "sarvam"
    if facts.spoken_by and (facts.heard_by != MAYNA.provider or _sarvam_took_over(facts)):
        return "sarvam"
    if not await hearing_rest.may_be_asked(row.ref):
        return "sarvam"
    given = await voice_places.take(MAYNA, row.ref, time_limit_s=row.time_limit_s)
    return "plivo" if given or facts.spoken_by else "sarvam"


def _voice_gave_way(facts: CallFacts) -> bool:
    before = earlier_report(facts.parts)
    return before is not None and bool(before.stand_in_why)


def _sarvam_took_over(facts: CallFacts) -> bool:
    before = earlier_report(facts.parts)
    return before is not None and bool(before.hearing_stand_in_why)


async def _connected_again(
    session: AsyncSession, row: CallRow, claim: CallClaim, ids: dict[str, str]
) -> CallRow:
    """The caller whose stream broke, on a new one, as often as `own_loop_reconnects` allowed when
    the stream before it opened. The newest address that did it may be used again for an answer
    lost on the way; an older one never."""
    facts = row.facts()
    if facts.again_at == claim.written_at:
        return row
    if (
        not (facts.may_return or facts.phoned_at)
        or claim.written_at < facts.again_at
        or row.handed_over_at is not None
    ):
        raise _RefusedError("call_over", **ids)
    if not claim.fresh():
        raise _RefusedError("claim_expired", **ids)
    if row.reported_at is None and not _waited_for_report(claim):
        # The process may be alive and only the line broken: then it knows more than it last said.
        raise NotYetError
    told = row.own_report()
    if row.reported_at is None and (told is None or told.end_reason != "shut_down"):
        # Not one that was told to stop and left its callers to the next.
        alert(
            "CORE_LOGIC",
            "voice_loop_lost_call",
            detail="a caller was cut off in the middle of a call because our call service stopped "
            "or lost its connection, and was connected again. Check whether it restarted or ran "
            "out of memory.",
            episode="voice_loop_lost_call",
            **ids,
        )
    log.info("voice_caller_connected_again", extra=ids)
    return await records.take_back(session, row, again_at=claim.written_at)


def _phone_not_answered(row: CallRow, claim: CallClaim) -> bool:
    """In Exotel's flow the step after a phone nobody picked up opens a stream like the first one:
    a caller our loop lost, whose own business did not answer either, is back with the agent."""
    facts = row.facts()
    if row.opened_at is None or claim.came_back:
        return False
    return claim.written_at == facts.again_at or (
        facts.phoned_at is not None and claim.written_at >= int(facts.phoned_at.timestamp())
    )


def _came_back(row: CallRow, claim: CallClaim) -> bool:
    """Is this stream the caller returning from a transfer nobody picked up? The phone company
    was told where to send them after the transfer began, so the address is newer than it."""
    if row.handed_over_at is None or row.opened_at is None or row.settled_at is not None:
        return False
    if claim.came_back:
        return True
    # A claim's time is in whole seconds. Where one address serves both ends of a transfer the
    # agent has spoken for longer than that before it began.
    slack = 1 if carrier(row.carrier).moves_on_close else 0
    return claim.written_at + slack > row.handed_over_at.timestamp()


def _waited_for_report(claim: CallClaim) -> bool:
    return datetime.now(UTC).timestamp() - claim.written_at >= PART_REPORT_WAIT_S


def _may_transfer(row: CallRow, facts: CallFacts, *, urgent: bool) -> bool:
    """Every try rings somebody for half a minute while the caller waits, so they are counted. An
    urgent caller's are counted apart: one who had asked for a person in vain, and then says that
    somebody is hurt, has used up none of them."""
    line = carrier(row.carrier)
    made = facts.urgent_transfers if urgent else facts.transfers - facts.urgent_transfers
    return (
        line.hands_over
        and facts.movable
        and facts.transfers < line.most_transfers
        and made < get_settings().hand_over_tries
    )


async def _nobody_took_them(session: AsyncSession, row: CallRow) -> CallRow:
    """The caller is back from phones nobody picked up. Said here too, and not only when the phone
    company's own word of it is read: that word is of an earlier transfer by then, and says nothing
    (`workers/voice_calls._apply_person`)."""
    trying = row.facts().trying
    if trying is not None:
        trying = await handoff_attempts.follow(session, trying.gave_them_back())
        facts = row.facts().model_copy(update={"trying": trying})
        await records.save_facts(session, facts, row.id)
        await ringing_lines.let_go(session, row.carrier_call_id)
        held = await records.load_call(session, row.id)
        assert held is not None
        row = held
    return await records.take_back(session, row)


def _time_left_s(row: CallRow, facts: CallFacts) -> int:
    """The agent's limit counts from the moment the caller was first answered."""
    if not facts.parts:
        return row.time_limit_s
    left = row.time_limit_s - facts.began_ms // 1000
    return max(left, min(CAME_BACK_AT_LEAST_S, row.time_limit_s))


def _so_far(row: CallRow, facts: CallFacts, agent: HeldAgent, *, help_number: str) -> CameBack:
    from apps.workers.storage import presigned_url, recording_key

    link = (
        presigned_url(recording_key(row.tenant_id, row.id), ttl_s=RECORDING_LINK_S)
        if agent.config.call_is_recorded
        else None
    )
    before = earlier_report(facts.parts)
    last = facts.parts[-1]
    if last.dropped:
        note = LINE_BROKE_SAY
    else:
        note = urgent_came_back_say(help_number) if last.urgent else HANDOFF_CAME_BACK_SAY
    return CameBack(
        turns=before.turns if before is not None else [],
        tool_runs=before.tool_runs if before is not None else [],
        note=note,
        began_ms=facts.began_ms,
        recording_so_far=SecretStr(link) if link else None,
    )


def _keys_held(built: VoiceSession) -> bool:
    keys = [built.keys.sarvam, built.keys.google, built.keys.cartesia, built.keys.gnani]
    keys += [built.keys.plivo_id, built.keys.plivo_token]
    return all(key is None or key.get_secret_value().strip() for key in keys)


def _without_credit(agent: HeldAgent) -> HeldAgent:
    """The neutral line an account with no credit answers with, on the call that arrived before
    `workers/inbound_cutover` had put it on the agent. Its notices are still said (D-163)."""
    if agent.override is not None:
        return agent
    cfg = agent.config
    opening = f"{cfg.opening_line.strip()} {CREDIT_STOP_MESSAGE}".strip()
    return replace(
        agent, override=(opening, credit_stop_prompt(call_is_recorded=cfg.call_is_recorded))
    )


async def _urgent_as_it_stands(
    session: AsyncSession, tenant_id: UUID, agent_id: UUID, agent: HeldAgent
) -> HeldAgent:
    """`agent` told about urgent callers as its owner has it this minute, like the tool the call is
    offered for them (D-1380): instructions of the last publish beside a tool of now would name a
    number since changed, or leave the tool with no word on when to use it."""
    if agent.override is not None:
        return agent
    urgent = await urgent_config(session, agent_id, tenant_id)
    if urgent == agent.config.urgent:
        return agent
    return replace(agent, config=agent.config.model_copy(update={"urgent": urgent}))


async def _help_number(session: AsyncSession, agent_id: UUID | None) -> str:
    """The number the owner gave, also where nobody can be rung just now and the agent is told
    nothing else of urgent callers: that is when a caller in danger needs it most."""
    stored = await session.scalar(
        text("SELECT urgent_help_number FROM agents WHERE id = :id"), {"id": agent_id}
    )
    return help_number_of(stored)


@dataclass(frozen=True, slots=True)
class _Rung:
    """Who would be rung for a caller now, and what the caller hears first."""

    spec: HandoffSpec
    trying: HandOverTry
    #: A hand-over the client set up for itself, which their records show. One made because the
    #: agent is broken is on none, and is not followed by a call-back from that same agent.
    recorded: bool = True


def _people(members: Sequence[RosterMember], facts: CallFacts) -> list[RungPerson]:
    """Not the caller, who may be one of the team: their phone is busy with this call. Left alone
    where they are the only one, so that the agent says nobody picked up and not that nobody is on
    duty."""
    others = [m for m in members if m.phone_e164 != facts.person] or list(members)
    return [RungPerson(member_id=m.id, to=m.phone_e164) for m in others]


async def _taker(
    session: AsyncSession, agent_id: UUID, agent: HeldAgent, facts: CallFacts
) -> _Rung | None:
    """Everybody who can be rung this minute, in their order, or the phone a stopped agent's callers
    go to. Asked per call: a roster that closed at six must not be rung at nine by an agent last
    published at three."""
    if agent.override is not None:
        if agent.forward is None:
            return None
        rung = RungPerson(to=agent.forward.destination_e164)
        return _Rung(agent.forward, HandOverTry(people=[rung]), recorded=False)
    row = (
        await session.execute(
            text(
                "SELECT a.handoff_enabled, a.handoff_trigger, bp.hours FROM agents a "
                "LEFT JOIN business_profiles bp ON bp.tenant_id = a.tenant_id WHERE a.id = :id"
            ),
            {"id": agent_id},
        )
    ).first()
    if row is None:
        return None
    members = await ordinary_takers(
        session, agent_id=agent_id, enabled=bool(row[0]), agent_hours=row[2]
    )
    spec = handoff_spec(
        OnDuty(member=members[0], reason=None) if members else OnDuty(None, "outside_hours"),
        trigger=row[1],
        language=agent.config.language_primary,
    )
    return None if spec is None else _Rung(spec, HandOverTry(people=_people(members, facts)))


async def _urgent_taker(
    session: AsyncSession, agent_id: UUID, row: CallRow, agent: HeldAgent, facts: CallFacts
) -> _Rung | None:
    """Everybody rung at once for an urgent caller; None where the agent is told nothing of them
    (`_urgent_as_it_stands`)."""
    if agent.override is not None or agent.config.urgent is None:
        return None
    members = await urgent_takers(session, agent_id=agent_id, tenant_id=row.tenant_id)
    if not members:
        return None
    people = _people(members, facts)
    spec = HandoffSpec(
        destination_e164=people[0].to,
        trigger=URGENT_HAND_OVER_ASK,
        spoken_line=spoken_line_for(agent.config.language_primary),
    )
    return _Rung(spec, HandOverTry(urgent=True, people=people))


async def _recording_link(row: CallRow) -> str | None:
    from apps.workers.storage import presigned_put_url, recording_key

    return await presigned_put_url(recording_key(row.tenant_id, row.id), ttl_s=RECORDING_LINK_S)


async def _opened(
    session: AsyncSession, row: CallRow, carrier_call_id: str, prompt_sha256: str
) -> None:
    await session.execute(
        text(
            "UPDATE voice_calls SET status = 'in_progress', carrier_call_id = :ccid, "
            "cause = '', opened_at = COALESCE(opened_at, now()), "
            "answered_at = COALESCE(answered_at, now()), "
            "prompt_sha256 = :sha, updated_at = now() WHERE id = :id"
        ),
        {"id": row.id, "ccid": carrier_call_id, "sha": prompt_sha256},
    )
    await session.execute(
        text(
            "UPDATE calls SET status = 'in_progress', started_at = COALESCE(started_at, now()), "
            "carrier_call_id = :ccid, updated_at = now() "
            "WHERE id = :id AND status IN ('queued', 'ringing')"
        ),
        {"id": row.id, "ccid": carrier_call_id},
    )


# --- the report -----------------------------------------------------------------------------

_STATUS_OF_END: Final[dict[EndReason, CallStatus]] = {"voicemail": "voicemail"}


def ended_as(report: CallReport | None) -> CallStatus:
    """How a call our loop had ended, from all it said of it. A mailbox that answered is
    `voicemail` however the call then ended: a provider failing while the greeting played, or a
    mailbox that hung up first, still reached nobody, and the campaign tries the person again."""
    if report is None:
        return "completed"
    if report.answered_by == "machine":
        return "voicemail"
    return _STATUS_OF_END.get(report.end_reason, "completed")


async def leaving(ref: str, part: int) -> None:
    """The loop is about to close this caller's stream, and they are not to be connected again."""
    await _before_the_stream_closes(ref, part, held_callers.let_go)


async def cannot_begin(ref: str, part: int) -> None:
    """The loop could not begin this call, so the caller goes to their business's phone or hears
    one sentence (`voice-runtime/carrier_routes`), and not to a second stream that fails alike."""
    await _before_the_stream_closes(ref, part, partial(held_callers.hand_on, ref=ref))


async def _before_the_stream_closes(
    ref: str, part: int, do: Callable[[str], Awaitable[None]]
) -> None:
    tenant_id, call_id = records.parse_call_ref(ref)
    async with tenant_session(tenant_id) as session:
        row = await records.load_call(session, call_id)
    if row is None:
        raise records.absent()
    # A process slow to leave must not let go of a caller another one has by now.
    if row.carrier_call_id is None or part != len(row.facts().parts):
        return
    try:
        await do(row.carrier_call_id)
    except Exception as exc:
        raise ProblemError(
            kind="transient",
            code="voice_caller_not_let_go",
            title="The call could not be marked as ending",
            detail="Ask again before the stream is closed.",
        ) from exc


async def _reported(session: AsyncSession, ref: str, report: CallReport) -> CallRow:
    row = await records.load_call(session, records.parse_call_ref(ref)[1], lock=True)
    if row is None:
        raise records.absent()
    if report.engine_call_id != ref or report.carrier_call_id != row.carrier_call_id:
        raise ProblemError.conflict(
            "voice_report_names_another_call",
            "This report is about a different call than the one it was sent for.",
        )
    return row


def _by_who_spoke(report: CallReport, facts: CallFacts) -> CallReport:
    """`report` with its characters under the voice that said them. A part Sarvam spoke from its
    first word is reported as the agent's own voice, and on a call that began with a voice paid for
    by the character those would be costed at that company's price."""
    earlier = report.part < len(facts.parts)
    spoke = facts.parts[report.part].spoke if earlier else facts.speaking
    if facts.spoken_by not in COMPANIES or spoke in ("", facts.spoken_by):
        return report

    def moved(spend: CallSpend) -> CallSpend:
        characters = spend.stand_in_characters + spend.spoken_characters
        return spend.model_copy(update={"spoken_characters": 0, "stand_in_characters": characters})

    return report.model_copy(
        update={
            "spend": moved(report.spend),
            "service_spend": None if report.service_spend is None else moved(report.service_spend),
            "side_spend": None if report.side_spend is None else moved(report.side_spend),
        }
    )


async def keep_so_far(ref: str, report: CallReport) -> None:
    """What has been said and spent on a call that goes on. Nothing is settled by it; a loop that
    is never heard of again has its call kept with this much of it."""
    async with tenant_session(records.parse_call_ref(ref)[0]) as session:
        row = await _reported(session, ref, report)
        if row.reported_at is not None or row.settled_at is not None:
            return
        facts = row.facts()
        report = _by_who_spoke(report, facts)
        if report.part == len(facts.parts):
            kept = row.own_report()
            if kept is not None and kept.ended_at > report.ended_at:
                # The loop gave this one up and has told us more since.
                return
            await _seal_report(session, row, report)
    if (company := COMPANIES.get(facts.spoken_by)) is not None:
        if report.stand_in_why:
            # Its socket is closed (`voice_worker/gnani.py`), so the place is another call's.
            await voice_places.give_back(company, ref)
        else:
            await voice_places.still_on(company, ref, time_limit_s=row.time_limit_s)
    if facts.heard_by == MAYNA.provider:
        if report.hearing_stand_in_why:
            await voice_places.give_back(MAYNA, ref)
        else:
            await voice_places.still_on(MAYNA, ref, time_limit_s=row.time_limit_s)
        await hearing_rest.note(ref, report)


async def _seal_report(session: AsyncSession, row: CallRow, report: CallReport) -> None:
    await session.execute(
        text(
            "UPDATE voice_calls SET report_sealed = CAST(:report AS jsonb), updated_at = now() "
            "WHERE id = :id"
        ),
        {"id": row.id, "report": records.seal_report(report, row.id)},
    )


async def record_report(ref: str, report: CallReport) -> None:
    """The loop's account of a call. The first one is kept; every repeat is the same answer."""
    tenant_id, call_id = records.parse_call_ref(ref)
    async with tenant_session(tenant_id) as session:
        row = await _reported(session, ref, report)
        facts = row.facts()
        report = _by_who_spoke(report, facts)
        if report.part < len(facts.parts):
            await _late_part(session, row, facts, report)
            return
        if row.reported_at is not None:
            return
        if row.dial_sealed is None:
            # The person was erased after this call was settled without its report, and with the
            # facts gone nothing filed now would be found by `refile_erasure_for_late_records`.
            report = report.model_copy(update={"turns": [], "tool_runs": []})
        before = earlier_report(facts.parts)
        recorded = (
            report.recorded or (before is not None and before.recorded) or await was_uploaded(row)
        )
        expected = recorded or await _to_be_recorded(session, row)
        ids = {"tenant_id": str(tenant_id), "call_id": str(call_id)}
        # A caller put through to a person is still on the line with them: the call settles when
        # the phone company has said that is over and how it went, because the client is billed
        # for the whole of it and our cost is both legs (`workers/voice_calls`).
        handed = row.handed_over_at is not None
        # The loop cannot tell a caller who hung up from a line that broke. The phone company can,
        # and one it still has is connected again.
        may_return = facts.may_return and report.cut_off and row.carrier_over_at is None
        # Their business's own phone has them: our cost is both legs of that.
        phoned = facts.phoned_at is not None and (
            row.carrier_over_at is None or facts.phone_unheard
        )
        waiting = (handed or may_return or phoned) and row.settled_at is None
        # What a call was settled and metered at stays what it lasted, whenever this arrives.
        keep_length = handed or row.settled_at is not None
        # The call began when its first part did, also one whose loop was never heard of.
        answered = (row.answered_at if facts.parts else None) or report.answered_at
        ended = max(report.ended_at, answered)
        await session.execute(
            text(
                "UPDATE voice_calls SET reported_at = now(), report_sealed = CAST(:report AS "
                "jsonb), recorded = recorded OR :recorded, cause = :cause, "
                "answered_at = :answered, "
                "ended_at = CASE WHEN :keep THEN ended_at ELSE :ended END, "
                "duration_s = CASE WHEN :keep THEN duration_s ELSE :seconds END, "
                "status = CASE WHEN :waiting THEN status ELSE :status END, "
                "settled_at = CASE WHEN :waiting THEN NULL ELSE COALESCE(settled_at, now()) END, "
                "updated_at = now() WHERE id = :id"
            ),
            {
                "id": call_id,
                "report": records.seal_report(report, call_id),
                "recorded": recorded,
                "keep": keep_length,
                "cause": report.end_reason,
                "answered": answered,
                "ended": ended,
                "seconds": round((ended - answered).total_seconds()),
                "status": ended_as(report if before is None else one_report([before, report])),
                "waiting": waiting,
            },
        )
        if waiting:
            from apps.workers.voice_calls import close_if_whole

            await close_if_whole(session, call_id)
        else:
            await queue_ingest(session, row)
    if not waiting:
        # Its place on the loop is free; its phone line is once the phone company says so.
        await ask_for_refill()
    # The recording of a caller who came back is one file, which this part was to put whole.
    whole = report.recorded if report.part else recorded
    refused = await _note_services(
        report,
        spoken_by=facts.speaking or facts.spoken_by,
        heard_by=facts.heard_by,
        on_cloud=bool(facts.on_cloud),
    )
    _alarm_on(
        report,
        row,
        ids,
        lost=expected and not whole,
        spoken_by=facts.spoken_by,
        told=refused,
    )
    if (company := COMPANIES.get(facts.spoken_by)) is not None:
        await voice_places.give_back(company, ref)
        await voice_places.note_stand_in(company, report)
    if facts.heard_by == MAYNA.provider:
        await voice_places.give_back(MAYNA, ref)
        await voice_places.note_stand_in(MAYNA, report)
        await hearing_rest.note(ref, report)
    await unheard.note(ref, report if before is None else one_report([before, report]))
    log.info(
        "voice_call_reported",
        extra={**ids, "end_reason": report.end_reason, "turns": len(report.turns)},
    )


async def _late_part(
    session: AsyncSession, row: CallRow, facts: CallFacts, report: CallReport
) -> None:
    """The loop's last word on an earlier part, arriving once the caller is back or the call is
    over."""
    part = facts.parts[report.part]
    if part.reported and part.report is not None:
        return
    parts = list(facts.parts)
    parts[report.part] = part.model_copy(update={"report": report, "reported": True})
    await records.save_facts(session, facts.model_copy(update={"parts": parts}), row.id)
    if row.settled_at is not None:
        await queue_ingest(session, row)


async def queue_ingest(session: AsyncSession, row: CallRow) -> None:
    """Hand the call to the pipeline every engine's calls go through, in the transaction that
    settled it."""
    await enqueue_outbox(
        session,
        job=INGEST_JOB,
        payload={
            "engine": records.ENGINE,
            "execution_id": row.ref,
            "engine_agent_ref": row.engine_agent_ref,
            "source": "voice_call",
        },
    )


async def was_uploaded(row: CallRow) -> bool:
    """Is this call's audio in our store, whatever the loop said of it? It puts the audio there
    before it reports, so a lost answer or a loop that died between the two leaves a recording
    no row names, which no retention clock or erasure would then reach."""
    from apps.workers.storage import StorageUnavailableError, object_exists, recording_key

    if row.opened_at is None:
        return False
    try:
        return await object_exists(recording_key(row.tenant_id, row.id))
    except StorageUnavailableError:
        # The report is worth more than this answer; an erasure asks the store again itself.
        log.warning("voice_recording_unchecked", extra={"call_id": str(row.id)})
        return False


async def _to_be_recorded(session: AsyncSession, row: CallRow) -> bool:
    try:
        return (await records.read_agent(row.engine_agent_ref, session)).config.call_is_recorded
    except ProblemError:  # the agent is gone; its calls were recorded unless it said otherwise
        return True


#: Why a provider failed, by Pipecat's `ErrorCategory` (pipecat-ai 1.18.0,
#: `src/pipecat/utils/errors.py`, read 12 Dec 2026), and what an operator does about it. A value
#: this does not name is alarmed as `unknown`, so the alarm's episode stays a set of ours.
_FAILURE_ACTIONS: Final[dict[str, str]] = {
    "authentication": "Its key is missing or wrong: check the key saved in the console.",
    "authorization": "Its key works and may not use what was asked: check the account's access "
    "to the model or voice the agent names.",
    "quota": "Its account's credit or allowance is used up: add credit or raise the allowance.",
    "rate_limit": "It refused too many requests at once: check the account's rate limit against "
    "the calls we run at once.",
    "connectivity": "It could not be reached: check its status page and our outbound network.",
    "server": "It reported a failure of its own: check its status page.",
    "invalid_request": "It refused the request itself: check that the model or voice the agent "
    "names still exists.",
    "content_filtered": "Its content policy refused what was sent: read the call's transcript.",
    "application": "Our own code that it called failed, not the provider: read the call "
    "service's log.",
    "unknown": "Nobody could say why: check that provider's key, balance and status page.",
}


def _failure_category(report: CallReport) -> str:
    return report.failure_category if report.failure_category in _FAILURE_ACTIONS else "unknown"


#: The counts both our loop and the providers' own services keep of a call, as an operator
#: names them. Tokens and characters are what the call's model and voice legs are costed on.
_COUNTED: Final[dict[str, str]] = {
    "input_tokens": "model input tokens",
    "cached_input_tokens": "cached model input tokens",
    "output_tokens": "model output tokens",
    "spoken_characters": "characters sent to the voice",
    "stand_in_characters": "characters sent to the stand-in voice",
    "heard_seconds": "seconds of audio sent to speech-to-text",
}


def _count_gaps(ours: CallSpend, theirs: CallSpend, tolerance_pct: int) -> dict[str, Decimal]:
    """Each count the provider made that ours is further from than `tolerance_pct`, with the
    gap in percent of the provider's. A count the provider did not make is not compared: not
    every service reports its usage, and a zero there is "not counted", not "nothing used"."""
    gaps = {}
    for name in _COUNTED:
        provider = Decimal(str(getattr(theirs, name)))
        if provider <= 0:
            continue
        gap = abs(provider - Decimal(str(getattr(ours, name)))) / provider * 100
        if gap > tolerance_pct:
            gaps[name] = gap.quantize(Decimal("0.1"), rounding=ROUND_HALF_UP)
    return gaps


def _through_the_services(report: CallReport) -> CallSpend:
    """`spend` less what the loop asked of a provider directly (`side_spend`), which the
    services' own counts never saw: the part of ours that theirs can be held to."""
    side = report.side_spend
    if side is None:
        return report.spend
    return CallSpend.model_validate(
        {name: max(getattr(report.spend, name) - getattr(side, name), 0) for name in _COUNTED}
    )


def _alarm_on_counts(report: CallReport, ids: dict[str, str]) -> None:
    """Our loop's counts are what the call is metered and costed on; the providers' services
    count the same things for themselves. A gap is a count one of them missed, and ours missing
    one is a call costed short (hard rule 7)."""
    if report.service_spend is None:
        return
    ours = _through_the_services(report)
    tolerance = get_settings().provider_count_tolerance_pct
    for name, gap in _count_gaps(ours, report.service_spend, tolerance).items():
        alert(
            "CORE_LOGIC",
            "voice_count_variance",
            detail=f"on a call our loop counted {getattr(ours, name)} "
            f"{_COUNTED[name]} through the providers' services and the provider's own service "
            f"counted {getattr(report.service_spend, name)}, {gap}% apart, more than the "
            f"{tolerance}% allowed. Tokens and characters are costed from our count: find which "
            "side missed some in the call service's log before trusting that call's cost.",
            episode=f"voice_count:{name}",
            **ids,
        )


def _alarm_on_stand_in(report: CallReport, ids: dict[str, str]) -> None:
    """The agent's own voice gave way to Sarvam's and the caller heard the whole call, so nothing
    else would say that every call of a Studio agent may sound like somebody else. A loop from
    before it told why leaves the reason unknown."""
    category = report.stand_in_why if report.stand_in_why in _FAILURE_ACTIONS else "unknown"
    alert(
        "CORE_LOGIC",
        "voice_stand_in_spoke",
        detail=f"a Studio agent's own Cartesia voice failed ({category}) and Sarvam's stand-in "
        f"voice spoke instead, so the caller heard a different voice. {_FAILURE_ACTIONS[category]}",
        episode=f"voice_stand_in:{category}",
        **ids,
    )


#: The Plivo account our calls speak and hear on (`outside_services.json`), apart from the one
#: that places them: every one of its uses has a stand-in, so an empty one stops no call.
PLIVO_SPEECH: Final = "plivo_speech"


def _service_of(part: str, spoken_by: str) -> str:
    """The service (`ops/balance_registry`) whose account a part of the agent runs on."""
    if part in ("thinking", "hearing"):
        return "gemini" if part == "thinking" else "sarvam"
    return PLIVO_SPEECH if spoken_by == "plivo" else spoken_by


async def _note_services(
    report: CallReport, *, spoken_by: str, heard_by: str = "", on_cloud: bool = False
) -> bool:
    """What a call proves of the accounts it ran on: that one is empty, or that they serve us. True
    when the failure has its own alarm (`service_ran_out`), and needs no other."""
    from apps.api.ops.balance_registry import services
    from apps.api.ops.service_ask import can_ask
    from apps.api.ops.service_hold import ask_now, note_refusal, note_seen_serving, note_serving
    from apps.api.reliability.service_refusals import doubt_soon

    failed = _service_of(report.failed_provider, spoken_by) if report.failed_provider else ""
    told = False
    #: One account can speak and hear on the same call, and a stream already open goes on after the
    #: account is refused, so nothing said it serves us here undoes a refusal.
    refused: set[str] = set()
    try:
        if can_ask(failed) and report.failure_category in ("quota", "authentication"):
            # Asked before every client's calls stop: one call's word for it does not say whether
            # it was told 402 or 429, and a key may have been refused while it was replaced.
            found = await ask_now(failed, after_refusal=report.failure_category == "authentication")
            told = found in ("credit", "key_refused")
            if found == "unknown":
                await doubt_soon(failed)
        elif failed in services() and report.failure_category == "quota":
            await note_refusal(failed, "credit")
            refused.add(failed)
            told = True
        voice = _service_of("speaking", spoken_by)
        if report.stand_in_why in ("quota", "credit") and voice in services():
            await note_refusal(voice, "credit")
            refused.add(voice)
        if on_cloud:
            await note_serving("pipecat_cloud")
        if report.spend.output_tokens and failed != "gemini":
            await note_seen_serving("gemini")
        by_mayna = heard_by == MAYNA.provider
        if by_mayna and report.hearing_stand_in_why == "credit":
            await note_refusal(PLIVO_SPEECH, "credit")
            refused.add(PLIVO_SPEECH)
        elif (
            by_mayna
            and PLIVO_SPEECH not in refused
            and report.spend.mayna_seconds
            and not report.hearing_stand_in_why
        ):
            await note_serving(PLIVO_SPEECH)
        if (
            failed != "sarvam"
            and any(turn.speaker == "caller" for turn in report.turns)
            and not (by_mayna and not report.spend.heard_seconds)
        ):
            await note_seen_serving("sarvam")
        if (
            voice in services()
            and voice not in ("sarvam", failed, *refused)
            and report.spend.spoken_characters
            and not (report.stand_in_why or report.spend.stand_in_characters)
        ):
            await note_serving(voice)
    except Exception as exc:
        # The call itself is recorded whatever becomes of this; the watch asks within the hour.
        log.error("service_standing_not_noted", extra={"error": type(exc).__name__})
    return told


def _alarm_on(
    report: CallReport,
    row: CallRow,
    ids: dict[str, str],
    *,
    lost: bool,
    spoken_by: str,
    told: bool = False,
) -> None:
    if row.prompt_sha256 is not None and report.prompt_sha256 != row.prompt_sha256:
        alert(
            "CORE_LOGIC",
            "voice_prompt_mismatch",
            detail="a call ran on instructions other than the ones we sent, so nothing proves it "
            "could say truthfully that it is an AI (hard rule 5). Stop calls on our own call "
            "service until its image is checked against this release.",
            **ids,
        )
    talked = (report.ended_at - report.answered_at).total_seconds()
    if lost and talked >= RECORDING_EXPECTED_S:
        alert(
            "CORE_LOGIC",
            "voice_recording_lost",
            detail="an answered call came back from our call service without its recording. "
            "Check its log for recording_failed and that it can reach object storage.",
            episode="voice_recording_lost",
            **ids,
        )
    if report.failed_provider and not told:
        # Split by why, so a key gone wrong and an account run dry are two episodes with two
        # fixes rather than one alarm that says "check everything".
        category = _failure_category(report)
        alert(
            "CORE_LOGIC",
            "voice_provider_failed",
            detail=f"the {report.failed_provider} provider failed during a call ({category}). "
            + _FAILURE_ACTIONS[category],
            episode=f"voice_provider:{report.failed_provider}:{category}",
            **ids,
        )
    elif report.end_reason == "provider_failed" and not report.failed_provider:
        what = report.broke or "unknown"
        alert(
            "CORE_LOGIC",
            "voice_call_broke",
            detail=f"our own call service could not run a call ({what}); no provider failed. "
            "Read the call's log lines under its id: the Pipecat Cloud panel, or the call "
            "service's log on our own server. If every call does this, go back to the release "
            "before.",
            episode=f"voice_call_broke:{what}",
            **ids,
        )
    if report.spend.stand_in_characters and spoken_by not in COMPANIES:
        # Those companies' own alarm is `voice_places.note_stand_in`.
        _alarm_on_stand_in(report, ids)
    _alarm_on_counts(report, ids)


# --- putting a caller through ---------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class HandOverAnswer:
    status: Literal["connecting", "unavailable"]
    say: str
    #: The phone company moves the caller once the loop closes its stream, and not before.
    close: bool = False


_UNAVAILABLE: Final = HandOverAnswer("unavailable", HANDOFF_DEGRADED_SAY)


#: How long a hand-over being asked of the phone company is marked so: everything it may be asked,
#: and a little more. A marker its process did not live to clear ends by itself.
_ASKING_S: Final = LINE_LOOK_S + REQUEST_TIMEOUT_S + MOVED_LOOK_S + 3.0
_ASKING_POLL_S: Final = 0.1


def _asking_key(call_id: UUID) -> str:
    return f"whyb:voice:hand_over_asking:{call_id}"


async def _mark_asking(call_id: UUID) -> None:
    try:
        await get_redis().set(_asking_key(call_id), "1", px=int(_ASKING_S * 1000))
    except RedisError as exc:
        # A repeat asking then answers from the row alone, as it did before the marker.
        log.warning("voice_hand_over_unmarked", extra={"error": type(exc).__name__})


async def _clear_asking(call_id: UUID) -> None:
    try:
        await get_redis().delete(_asking_key(call_id))
    except RedisError as exc:
        log.warning("voice_hand_over_unmarked", extra={"error": type(exc).__name__})


async def _until_asked(call_id: UUID) -> None:
    """Until the phone company has answered the hand-over another asking put to it."""
    give_up = asyncio.get_running_loop().time() + _ASKING_S
    try:
        while await get_redis().exists(_asking_key(call_id)):
            if asyncio.get_running_loop().time() >= give_up:
                return
            await asyncio.sleep(_ASKING_POLL_S)
    except RedisError as exc:
        log.warning("voice_hand_over_unmarked", extra={"error": type(exc).__name__})


@dataclass(frozen=True, slots=True)
class _Asking:
    """A hand-over written down and about to be asked of the phone company."""

    row: CallRow
    line: Carrier
    rung: _Rung
    carrier_call_id: str
    help_number: str


async def hand_over(ref: str, *, reason: str = "", urgent: bool = False) -> HandOverAnswer:
    """Ring the people who take these callers and move the caller to them: for an urgent one all of
    them at once, else one after another. The loop's audio ends when the phone company takes the
    caller away, so its report follows with `handed_over`. `reason` is the agent's sentence about
    what the caller wants, for the people rung.

    The hand-over is written before the phone company is asked, so the report and the carrier's
    callbacks that follow it see it, and the row is not held while it is asked: they would wait
    on it up to the request's 10 s limit, which is also their statement's. The loop asks again
    when its first asking times out, so the asking is marked in Redis meanwhile, and a repeat
    waits for the marker to clear before it answers: "connecting" for one the phone company then
    refused would leave the caller in silence until the loop gave up on it."""
    begun = await _begin_hand_over(ref, reason=reason, urgent=urgent)
    if isinstance(begun, HandOverAnswer):
        return begun
    tenant_id, call_id = records.parse_call_ref(ref)
    if begun is None:
        await _until_asked(call_id)
        row = await records.read_call(ref)
        if row.handed_over_at is None:
            return _unavailable(help_number_of(None), team_told=True) if urgent else _UNAVAILABLE
        return HandOverAnswer("connecting", "", close=carrier(row.carrier).moves_on_close)
    facts = begun.row.facts()
    trying = begun.rung.trying
    line = await _account_of(begun.line, facts.ours)
    try:
        await line.hand_over(
            begun.carrier_call_id,
            ref=begun.row.ref,
            to=[person.to for person in trying.people],
            caller_id=facts.ours,
            number=facts.transfers + 1,
            together=trying.together,
        )
    except ProblemError as exc:
        log.warning("voice_hand_over_refused", extra={"call_id": str(call_id), "code": exc.code})
        if _refused(exc) or not await _moved(line, begun.carrier_call_id):
            async with tenant_session(tenant_id) as session:
                await _undo_attempt(session, begun, reason)
                # The caller may have hung up meanwhile, and the call been left waiting for word of
                # a person who was never rung.
                from apps.workers.voice_calls import close_if_whole

                await close_if_whole(session, call_id)
            return _unavailable(begun.help_number, team_told=True) if urgent else _UNAVAILABLE
    finally:
        await _clear_asking(call_id)
    await _tell_who_is_rung(tenant_id, call_id, reason)
    return HandOverAnswer("connecting", begun.rung.spec.spoken_line, close=line.moves_on_close)


def _unavailable(help_number: str, *, team_told: bool) -> HandOverAnswer:
    return HandOverAnswer("unavailable", urgent_unavailable_say(help_number, team_told=team_told))


async def _tell_who_is_rung(tenant_id: UUID, call_id: UUID, reason: str) -> None:
    """Once the phone company has said yes: a message that somebody is calling, about a phone that
    then never rings, would be worse than none. The caller is on their way whatever happens here,
    and the first word of any phone tells them too (`workers/voice_calls`)."""
    try:
        async with tenant_session(tenant_id) as session:
            row = await records.load_call(session, call_id, lock=True)
            if row is None or row.dial_sealed is None:
                return
            facts = row.facts()
            if facts.trying is None or row.handed_over_at is None:
                return
            told = await handoff_attempts.follow(session, facts.trying, reason=reason)
            if told != facts.trying:
                facts = facts.model_copy(update={"trying": told})
                await records.save_facts(session, facts, call_id)
    except Exception as exc:
        log.warning(
            "voice_hand_over_untold",
            extra={"call_id": str(call_id), "error": type(exc).__name__},
        )


async def _account_of(line: Carrier, ours: str) -> Carrier:
    try:
        async with asyncio.timeout(LINE_LOOK_S):
            return await line_of_number(line, ours)
    except TimeoutError:
        log.warning("voice_hand_over_account_unread")
        return line


async def _begin_hand_over(
    ref: str, *, reason: str, urgent: bool
) -> _Asking | HandOverAnswer | None:
    """Write the hand-over down and mark it asked, or the answer without asking. None: one is
    already written, and maybe still being asked."""
    tenant_id, call_id = records.parse_call_ref(ref)
    async with tenant_session(tenant_id) as session:
        row = await records.load_call(session, call_id, lock=True)
        if row is None:
            raise records.absent()
        line = carrier(row.carrier)
        route = await records.read_route(row.engine_agent_ref, session)
        facts = row.facts()
        if row.over or row.opened_at is None or not line.hands_over or route is None:
            return _UNAVAILABLE
        if row.handed_over_at is not None:
            return None
        agent = await records.read_agent(row.engine_agent_ref, session)
        if urgent:
            agent = await _urgent_as_it_stands(session, tenant_id, route.agent_id, agent)
        rung: _Rung | None = None
        if _may_transfer(row, facts, urgent=urgent):
            rung = (
                await _urgent_taker(session, route.agent_id, row, agent, facts)
                if urgent
                else await _taker(session, route.agent_id, agent, facts)
            )
        if rung is None or row.carrier_call_id is None:
            if not urgent:
                return _UNAVAILABLE
            return _unavailable(await _help_number(session, route.agent_id), team_told=False)
        trying = rung.trying
        if not line.rings_several:
            # Exotel: its one Connect step rings one person, so an urgent caller too is put through
            # to the first of them alone.
            trying = trying.model_copy(update={"people": trying.people[:1]})
        if rung.recorded:
            attempt = await handoff_attempts.begin(
                session,
                tenant_id=tenant_id,
                agent_id=route.agent_id,
                call_id=call_id,
                ref=row.ref,
                trying=trying,
                reason=reason,
            )
            trying = trying.model_copy(update={"attempt_id": attempt})
        if trying.together:
            await ringing_lines.hold(
                session,
                tenant_id=tenant_id,
                carrier=row.carrier,
                carrier_call_id=row.carrier_call_id,
                people=len(trying.people),
            )
        await records.save_facts(session, facts.model_copy(update={"trying": trying}), call_id)
        await session.execute(
            text(
                "UPDATE voice_calls SET handed_over_at = now(), updated_at = now() WHERE id = :id"
            ),
            {"id": call_id},
        )
        await _mark_asking(call_id)
        number = await _help_number(session, route.agent_id)
    return _Asking(
        row=row,
        line=line,
        rung=replace(rung, trying=trying),
        carrier_call_id=row.carrier_call_id,
        help_number=number,
    )


def _refused(exc: ProblemError) -> bool:
    """The phone company never had the request, or said it would not do it."""
    if isinstance(exc, EngineRejectedError):
        return exc.request_refused or exc.object_absent
    return request_never_sent(exc) or exc.code == "carrier_transfer_not_left"


async def _moved(line: Carrier, carrier_call_id: str) -> bool:
    """Did a transfer nobody answered for happen? Undone when it did, the person's time would be on
    no record and a caller nobody picked up for would be let go."""
    try:
        async with asyncio.timeout(MOVED_LOOK_S):
            return await line.left_our_stream(carrier_call_id)
    except (ProblemError, TimeoutError) as exc:
        log.warning("voice_hand_over_unknown", extra={"error": type(exc).__name__})
        return False


#: Held so a running task is not collected; each is one request to the phone company.
_FORWARDING: Final[set[asyncio.Task[None]]] = set()


async def _forward(ref: str) -> None:
    try:
        await hand_over(ref)
    except Exception as exc:  # the caller still has the agent's own words and its tool
        log.warning(
            "voice_forward_failed",
            extra={"call_id": str(records.parse_call_ref(ref)[1]), "error": type(exc).__name__},
        )


async def _undo_attempt(session: AsyncSession, begun: _Asking, reason: str) -> None:
    row = await records.load_call(session, begun.row.id, lock=True)
    if row is None:
        return
    if row.dial_sealed is not None:
        facts = row.facts().model_copy(update={"trying": None})
        await records.save_facts(session, facts, row.id)
    await session.execute(
        text("UPDATE voice_calls SET handed_over_at = NULL, updated_at = now() WHERE id = :id"),
        {"id": row.id},
    )
    await ringing_lines.let_go(session, row.carrier_call_id)
    # The record is one per call, and an earlier try that did ring somebody is in it.
    first = begun.row.facts().transfers == 0
    await handoff_attempts.refused(session, begun.rung.trying, first=first, reason=reason)


__all__ = [
    "INGEST_JOB",
    "RECORDING_LINK_S",
    "Answering",
    "HandOverAnswer",
    "NotYetError",
    "Refusal",
    "answering",
    "ended_as",
    "hand_over",
    "keep_so_far",
    "leaving",
    "open_session",
    "queue_ingest",
    "record_inbound_call",
    "record_report",
    "verify_loop",
]
