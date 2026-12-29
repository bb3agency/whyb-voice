"""Outbound delivery worker (D-23, SEC-COMP §5).

The outbox has already guaranteed the event is real and committed. This job's only
question is whether the client's endpoint accepted it, and its only outputs are a
delivery row and — on a retryable failure — the next attempt: a `retrying` row with
`next_attempt_at` on `service.WEBHOOK_RETRY_SCHEDULE` (about a day, waited out in the database
and re-enqueued by `retry_outbound_deliveries`).

**Both D-23 endpoint kinds land here.** A signed POST (`kind='webhook'`) and a Google
Sheets append (`kind='google_sheets'`) differ only in the transport at the end: the
delivery id, the forensic row, the dedupe and the schedule are shared. That is
deliberate: a second worker would mean a second definition of "we delivered a lead" and two
delivery logs to reconcile when a client asks why a row is missing. The sheets transport and
its row mapping live in `apps/workers/sheets_sync.py`; everything about DELIVERY lives here.

The job keeps its name (`deliver_outbound_webhook`) because that name is arq's
registration key and the string every queued outbox row already carries; renaming it
would DLQ every message in flight for a wording improvement.

**Not every failure deserves a retry.** A 5xx, a timeout or a refused connection is a
blip and gets the schedule. A 4xx (bar 408/425/429) or a redirect is the client's endpoint
telling us the request itself is wrong: the same signed body will be rejected identically
in two minutes, so retrying only delays the verdict on the delivery row and triples the
load on a host that is already unhappy. We stop, record `failed`, and alert — the client
needs to hear about it either way, and the two cases are told apart by the alert detail.

**The delivered body is retained, and that is a data-protection act, not a log line.**
`webhook_deliveries` recorded that a POST happened and nothing about what was in it, so
"you sent us the wrong lead" could only ever be answered with a reconstruction. The body
now goes to object storage under a key that names its SUBJECT, which is what lets the
DPDP erasure worker find it and the retention sweep expire it on the tenant's own `lead`
policy. Retention is BEST-EFFORT and deliberately subordinate to delivery: see
`_retain_body`.

A tenant that has deleted or deactivated its endpoint between enqueue and delivery is
NOT a failure — the client changed their mind, and retrying against a config row that
no longer exists would be noise forever.
"""

from __future__ import annotations

import time
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from redis.exceptions import RedisError
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import jittered_delay_s

from apps.api.compliance.deletion import was_emptied
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue, job_id_for, job_try
from apps.api.core.redis import get_redis
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.integrations import leadsquared, service
from apps.api.integrations.breaker import HELD, KEY_MAKER_LEFT, still_paused
from apps.api.reliability.service import outbox_message_id
from apps.workers import leadsquared_sync, sheets_sync, storage

log = get_logger(__name__)

#: This module's own job, by the name a retry is enqueued under (`service.
#: OUTBOUND_WEBHOOK_JOB` is the same string for the fan-out; the registration guard keeps
#: both answering to `settings.FUNCTIONS`).
JOB_NAME = "deliver_outbound_webhook"

# 4xx that ARE worth another go: the request is fine, the receiver is not ready for it.
TRANSIENT_CLIENT_STATUS = frozenset({408, 425, 429})


def _is_transient(result: service.DeliveryResult) -> bool:
    """Transport failures (no status at all — DNS, refused, timeout, TLS) and 5xx are
    blips. Everything else the receiver actually answered with is a verdict on the
    request, and repeating the request cannot change it.

    A transport with no status codes states the answer itself (`transient`), because
    "no status" means something entirely different for a signed POST — where it is a
    network failure — than for an append refused for want of a service account.
    """
    if result.transient is not None:
        return result.transient
    if result.status_code is None:
        return True
    return result.status_code >= 500 or result.status_code in TRANSIENT_CLIENT_STATUS


#: A DESTINATION THAT DOES NOT ANSWER IS LEFT ALONE FOR A WHILE. Each try at one holds a place of
#: the main worker for `service.DELIVERY_TIMEOUT_S`, and that worker has five for everybody's calls,
#: sign-in codes and scheduled work: 500 leads moved at once, sent to a dead CRM, held all five for
#: a quarter of an hour, and their first retry five seconds later did it again. After this many
#: tries that waited and got nothing, the rest wait their turn as rows (`next_attempt_at`), and
#: these few are made again when the time is over. The first that is taken lets them all go.
UNANSWERED_MOST: Final = 3
LEFT_ALONE_S: Final = 300
#: A refused connection costs nothing; only a try that kept us this long counts.
_KEPT_WAITING_S: Final = 4.0


def _unanswered_key(endpoint_id: UUID) -> str:
    return f"whyb:delivery:unanswered:{endpoint_id}"


async def _left_alone(endpoint_id: UUID) -> str | None:
    """Why its last tries got nothing, while it is left alone. Without Redis it is tried."""
    try:
        held = await get_redis().hgetall(_unanswered_key(endpoint_id))  # type: ignore[misc]
    except RedisError as exc:
        log.warning("delivery_wait_unread", extra={"error": type(exc).__name__})
        return None
    return str(held["why"]) if int(held.get("tries") or 0) >= UNANSWERED_MOST else None


async def _note_answer(endpoint_id: UUID, result: service.DeliveryResult, took_s: float) -> None:
    key = _unanswered_key(endpoint_id)
    try:
        if result.delivered:
            await get_redis().delete(key)
        elif took_s >= _KEPT_WAITING_S:
            pipe = get_redis().pipeline()
            pipe.hincrby(key, "tries", 1)
            pipe.hset(key, "why", result.error or "no_answer")
            pipe.expire(key, LEFT_ALONE_S, nx=True)
            await pipe.execute()
    except RedisError as exc:
        log.warning("delivery_wait_unkept", extra={"error": type(exc).__name__})


def _kind_of(endpoint: dict[str, Any]) -> str:
    """Which D-23 kind this endpoint is. ONE resolution, used by every branch below —
    two readings of the same field would eventually disagree, and the disagreement
    would be "the dedupe thought it was a webhook and the delivery appended a row".

    `outbound_webhooks.kind` is NOT NULL, so a row always has one; an ABSENT key means a
    caller built this dict before the second kind existed, and the webhook is what it
    meant. An explicitly UNKNOWN kind is a different thing and still refuses — the
    fallback is for the missing key, never for a value we do not recognise.
    """
    return str(endpoint.get("kind") or service.WEBHOOK_KIND)


async def _deliver_to_endpoint(
    *,
    endpoint: dict[str, Any],
    tenant_id: UUID,
    event: str,
    data: dict[str, Any],
    delivery_id: UUID,
    attempt: int,
    payload_occurred_at: Any,
    event_id: Any = None,
    test: bool = False,
    waited: bool = False,
) -> service.DeliveryResult:
    """One attempt at one endpoint, whatever kind it is.

    The ONLY place the two D-23 kinds diverge. Everything the caller does with the
    result — the forensic row, the ladder, the alert — is common by construction.
    """
    kind = _kind_of(endpoint)
    mapping = endpoint["mapping"] or {}
    # None for an outbox row queued before the fan-out started stamping it;
    # `build_envelope` falls back to the clock and says why.
    occurred_at = str(payload_occurred_at) if payload_occurred_at else None

    if kind == service.SHEET_KIND:
        # The attempt number is part of the sheets CONTRACT, not telemetry: a sheet
        # cannot deduplicate for us, so the adapter reads the document's delivery-id
        # column before writing on a retry. A webhook needs none of this — its receiver
        # dedupes on the envelope id (WEBHOOKS §1.5) — which is why the number is passed
        # here and not into `service.deliver`.
        return await sheets_sync.append_event(
            endpoint=endpoint,
            tenant_id=tenant_id,
            event=event,
            data=data,
            delivery_id=delivery_id,
            attempt=attempt,
            occurred_at=occurred_at,
        )

    if kind == service.LEADSQUARED_KIND:
        # An upsert matched on the phone, so a retry lands on the lead the first attempt
        # wrote; it needs neither the sheets read-back nor the webhook envelope.
        return await leadsquared_sync.push_event(
            endpoint=endpoint,
            tenant_id=tenant_id,
            event=event,
            data=data,
            delivery_id=delivery_id,
            waited=waited,
        )

    if kind == service.WEBHOOK_KIND:
        body = service.apply_mapping(data, mapping.get("fields") or {})
        envelope = service.build_envelope(
            event=event,
            tenant_id=tenant_id,
            delivery_id=delivery_id,
            data=body,
            occurred_at=occurred_at,
            event_id=event_id,
            test=test,
        )
        return await service.deliver(
            url=str(endpoint["url"]),
            secret=str(endpoint["secret"] or ""),
            previous_secret=endpoint.get("previous_secret"),
            event=event,
            envelope=envelope,
        )

    # A kind the CHECK constraint allows and this worker cannot deliver. Permanent by
    # nature, and recorded rather than swallowed: an endpoint nobody delivers is the
    # exact defect `DELIVERABLE_KINDS` exists to keep out of the queue.
    return service.DeliveryResult(
        delivered=False,
        status_code=None,
        error=f"unsupported_endpoint_kind:{kind}",
        channel="unknown",
        transient=False,
    )


async def _retain_body(
    *,
    tenant_id: UUID,
    endpoint_id: UUID,
    delivery_id: UUID,
    event: str,
    data: dict[str, Any],
    result: service.DeliveryResult,
) -> str | None:
    """Keep a copy of what we sent, and return its object key — or None.

    ASYNC because `storage.store_delivery_body` now is. The two early returns below still
    cost no thread hop: they answer from the payload alone and never reach the store.

    THE RULE THIS ENFORCES: nothing is retained that a DPDP erasure could not later
    find. `body_subject` reads OUR field names off the pre-mapping payload and answers
    "whose data is this?"; when it cannot, we store nothing rather than create an object
    no data principal can ever reach (`workers/storage`, the delivered-bodies section).

    STORAGE BEING DOWN MUST NOT COST A DELIVERY. This function never raises: the client's
    lead has already reached their CRM by the time it runs, and failing the job here
    would re-POST a body the receiver already accepted in order to save a support
    artifact. The absence is made VISIBLE instead — a warning from the store, and an
    alert on a stable code so an operator learns that bodies stopped being retained
    rather than discovering later that this delivery looks like one from before the
    feature existed.
    """
    if result.sent_body is None:
        # No transport reported a body. Today that is the sheets append (whose record IS
        # the row in the client's own document, delivery id and all) and the refusal for
        # an unknown kind. Neither is a silent drop: both are stated by the transport.
        return None
    subject = service.body_subject(data)
    if subject is None:
        return None
    subject_type, subject_id = subject
    key = storage.delivery_body_key(
        tenant_id=tenant_id,
        subject_type=subject_type,
        subject_id=subject_id,
        delivery_id=delivery_id,
    )
    stored = await storage.store_delivery_body(
        key=key,
        delivery_id=delivery_id,
        endpoint_id=endpoint_id,
        event=event,
        subject_type=subject_type,
        subject_id=subject_id,
        body=result.sent_body,
    )
    if stored is None:
        alert(
            "WORKER_DELIVERY",
            # A stable code, so the alerter's per-fingerprint suppression collapses an
            # object-store outage into one notice instead of one per lead.
            "delivery_body_not_retained",
            detail="object storage refused the delivered body; the delivery itself is unaffected",
            tenant_id=str(tenant_id),
        )
    return stored


async def _forget_if_erased(
    session: AsyncSession, *, data: dict[str, Any], payload_ref: str
) -> str | None:
    """The body's key, or None when the person was erased while this delivery was under way.

    The erasure lists a person's stored bodies once. One stored after that listing would stay for
    the whole lead period under a certificate that says it is gone, so it is deleted here. If the
    store refuses, the key is kept: the nightly sweep can then still find the file.
    """
    subject = service.body_subject(data)
    if subject is None or not await was_emptied(session, kind=subject[0], record_id=subject[1]):
        return payload_ref
    try:
        await storage.delete_objects([payload_ref])
    except storage.StorageUnavailableError as exc:
        log.warning("delivery_body_of_the_erased_kept", extra={"error": type(exc).__name__})
        return payload_ref
    return None


async def deliver_outbound_webhook(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    endpoint_id = UUID(str(payload["endpoint_id"]))
    event = str(payload["event"])
    data: dict[str, Any] = payload.get("data") or {}
    # Retries reuse the delivery id so the forensic row is one row per delivery, not
    # one per attempt — and so a receiver deduplicating on it sees a retry as a retry.
    delivery_id = UUID(str(payload["delivery_id"])) if payload.get("delivery_id") else uuid7()
    arq_try = job_try(ctx)
    # A scheduled retry or a "Send again" (`retry_outbound_deliveries`) names its attempt; the
    # outbox's own run counts with arq, which runs a job again when a worker stopped under it.
    attempt = int(payload.get("attempt") or 1) + arq_try - 1
    # Not the attempt's number: one held or left alone before it was ever sent waited too, and
    # is still attempt 1.
    waited = arq_try > 1 or payload.get("attempt") is not None
    # The outbox message holding this body, recorded so a later retry can re-read it.
    # None for a sweep-run attempt, whose row already names it.
    message_id = outbox_message_id(JOB_NAME, ctx.get("job_id"))
    # A test delivery (D-1049, `events.queue_test_delivery`): made-up data, one attempt.
    is_test = bool(payload.get("test"))

    # ── 1. READ, and close. ────────────────────────────────────────────────────────
    #
    # NO TRANSACTION IS HELD ACROSS THE VENDOR CALL, and the vendor here is the CLIENT'S
    # OWN CRM (D-182). This used to be one `tenant_session` wrapping the load, the POST
    # and the write: a receiver that answers in nine seconds — an overloaded receiver, not
    # a dead one — parked one pooled connection per in-flight job, inside an open
    # transaction, for the whole nine. arq's default `max_jobs` is 10 against a
    # 16-connection pool with `max_overflow=1`, so ten slow deliveries starved the campaign
    # dispatch tick, which then reported `dispatch_tick_overrun` and pointed the operator
    # at the dispatcher for one client's slow CRM.
    #
    # Same shape `pipeline._copy_recording_once` uses for its 120-second vendor download
    # and `campaign_dispatch._dispatch_for_campaign` uses for its claim, followed rather
    # than re-invented (BACKEND-PATTERNS §5).
    async with tenant_session(tenant_id) as session:
        endpoint = await service.load_endpoint(session, endpoint_id)
        already_delivered = endpoint is not None and (
            _kind_of(endpoint) == service.SHEET_KIND
            and await service.delivery_status(session, delivery_id) == "delivered"
        )
        if endpoint is not None and not already_delivered and not is_test:
            data = await service.with_delivery_time_fields(
                session, endpoint=endpoint, event=event, data=data
            )
        # A try that waited its turn in the queue still holds the person's details, where an
        # erasure cannot delete them, and its certificate says nothing waiting is sent. A first
        # try is let through: the end of a call that was on when the person was erased is still
        # told, once.
        subject = service.body_subject(data) if waited and not is_test else None
        erased = subject is not None and await was_emptied(
            session, kind=subject[0], record_id=subject[1]
        )

    if endpoint is None:
        log.info("outbound_endpoint_gone", extra={"tenant_id": str(tenant_id)})
        async with tenant_session(tenant_id) as session:
            await service.record_delivery(
                session,
                delivery_id=delivery_id,
                endpoint_id=endpoint_id,
                event=event,
                status="skipped",
                attempts=attempt,
                status_code=None,
                is_test=is_test,
            )
        return "endpoint_inactive"

    if is_test:
        return await _deliver_test(
            endpoint=endpoint,
            tenant_id=tenant_id,
            event=event,
            data=data,
            delivery_id=delivery_id,
            message_id=message_id,
            occurred_at=payload.get("occurred_at"),
        )

    if endpoint.get("paused"):
        # Paused (`integrations/breaker.py`): kept for Resume, which replays it in order,
        # rather than sent to a receiver that has failed for three days, or to the program of
        # somebody who left the team. Not an attempt, so the count stays at the attempts made.
        async with tenant_session(tenant_id) as session:
            still = await still_paused(session, endpoint_id=endpoint_id)
            await service.record_delivery(
                session,
                delivery_id=delivery_id,
                endpoint_id=endpoint_id,
                event=event,
                status=HELD if still else service.RETRYING,
                attempts=attempt - 1,
                status_code=None,
                reason=(
                    None
                    if not still
                    else "endpoint_maker_left"
                    if endpoint["pause_reason"] == KEY_MAKER_LEFT
                    else "endpoint_paused"
                ),
                # Resumed since it was read above: Resume has let go what was held by then, so
                # this one goes back by itself.
                next_attempt_at=None if still else datetime.now(UTC),
                outbox_message_id=message_id,
            )
        return "held" if still else "resumed meanwhile"

    if already_delivered:
        # A sheet cannot deduplicate for us and a duplicate row in a document a human is
        # reading cannot be un-seen, so the delivery log — the same row the forensic
        # screen shows, not a second bespoke mechanism — is the guard. Only `delivered`
        # blocks: a recorded ATTEMPT must not, or nothing would ever be tried again.
        # Not applied to the webhook path, which is documented at-least-once and whose
        # receivers dedupe on the envelope id (WEBHOOKS §1.5).
        #
        # READING IT ONE TRANSACTION EARLIER COSTS THIS GUARD NOTHING, which is why the
        # split is safe: the write it races is `record_delivery` below, and that only
        # commits AFTER the append it would suppress has already happened. A concurrent
        # duplicate saw `pending` under the old shape too — the row was uncommitted for
        # the whole ten seconds of the append. What actually keeps a retry from appending
        # twice is that arq runs one attempt at a time under one job id, and this guard
        # catches the retry AFTER the previous attempt committed. A scheduled retry is
        # enqueued only once that attempt has recorded `retrying`.
        log.info("outbound_delivery_duplicate", extra={"delivery_id": str(delivery_id)})
        return "duplicate"

    skip_reason = (
        service.recording_ready_skip_reason(endpoint=endpoint, data=data)
        if event == service.RECORDING_READY_EVENT
        else None
    )
    if erased:
        skip_reason = "person_erased"
    if skip_reason is not None:
        # Not a failure and not retried: the client withdrew the opt-in, or the recording
        # is gone (erased, aged out) and there is nothing left to link. Recorded with its
        # reason so the client's own delivery screen says why nothing arrived.
        log.info(
            "outbound_delivery_skipped",
            extra={"tenant_id": str(tenant_id), "event": event, "reason": skip_reason},
        )
        async with tenant_session(tenant_id) as session:
            await service.record_delivery(
                session,
                delivery_id=delivery_id,
                endpoint_id=endpoint_id,
                event=event,
                status="skipped",
                attempts=attempt,
                status_code=None,
                reason=skip_reason,
            )
        return f"skipped {skip_reason}"

    if (why := await _left_alone(endpoint_id)) is not None:
        # Not an attempt, so its schedule is as long as anybody's. Spread, so that they do not all
        # come back in one second.
        wait = jittered_delay_s(LEFT_ALONE_S, floor_s=LEFT_ALONE_S)
        async with tenant_session(tenant_id) as session:
            await service.record_delivery(
                session,
                delivery_id=delivery_id,
                endpoint_id=endpoint_id,
                event=event,
                status=service.RETRYING,
                attempts=attempt - 1,
                status_code=None,
                reason=why,
                next_attempt_at=datetime.now(UTC) + timedelta(seconds=wait),
                outbox_message_id=message_id,
            )
        return "waits for its destination"

    # ── 2. The third party, with nothing checked out. ──────────────────────────────
    began = time.monotonic()
    result = await _deliver_to_endpoint(
        endpoint=endpoint,
        tenant_id=tenant_id,
        event=event,
        data=data,
        delivery_id=delivery_id,
        attempt=attempt,
        payload_occurred_at=payload.get("occurred_at"),
        event_id=payload.get("event_id"),
        waited=waited,
    )
    await _note_answer(endpoint_id, result, time.monotonic() - began)
    # Object storage is a network round trip of its own, and it is best-effort by
    # design — it belongs on this side of the session boundary for the same reason the
    # delivery does.
    payload_ref = await _retain_body(
        tenant_id=tenant_id,
        endpoint_id=endpoint_id,
        delivery_id=delivery_id,
        event=event,
        data=data,
        result=result,
    )

    transient = not result.delivered and _is_transient(result)
    scheduled = transient and attempt < service.WEBHOOK_MAX_ATTEMPTS
    next_attempt_at = (
        datetime.now(UTC) + service.WEBHOOK_RETRY_SCHEDULE[attempt - 1] if scheduled else None
    )
    skipped = result.error in leadsquared.SKIPPED_REASONS
    if result.delivered:
        status = "delivered"
    elif skipped:
        status = "skipped"
    elif scheduled:
        status = service.RETRYING
    else:
        status = "failed"

    # ── 3. WRITE the outcome, in a transaction that opens after every wait is over. ──
    async with tenant_session(tenant_id) as session:
        if payload_ref is not None:
            payload_ref = await _forget_if_erased(session, data=data, payload_ref=payload_ref)
        await service.record_delivery(
            session,
            delivery_id=delivery_id,
            endpoint_id=endpoint_id,
            event=event,
            status=status,
            next_attempt_at=next_attempt_at,
            outbox_message_id=message_id,
            attempts=attempt,
            status_code=result.status_code,
            channel=result.channel,
            # WHY it failed, recorded rather than only logged. Until this was stored the
            # client's own screen could say no more than "sheets" — the transport's name
            # — for a delivery that failed because they had not shared the document with
            # us, which is a thing only they can fix and which no support ticket should
            # be needed to discover. Always one of OUR authored codes, never vendor
            # prose and never a payload (hard rule 6).
            reason=None if result.delivered else result.error,
            # The KEY of the body, never the body. Written in the same statement as the
            # status, so a delivery row and the evidence behind it arrive together.
            payload_ref=payload_ref,
        )

    if result.delivered:
        # An HTTP receiver's status code is the useful detail; an append has none, so it
        # names the channel instead of printing "delivered None".
        return (
            f"delivered {result.status_code}"
            if result.status_code is not None
            else f"delivered via {result.channel}"
        )

    if skipped:
        return f"skipped {result.error}"

    log.warning(
        "outbound_delivery_failed",
        # `reason` is either an HTTP status, an exception TYPE or one of our own
        # authored refusal codes — never vendor prose and never a payload (hard rule 6).
        extra={
            "tenant_id": str(tenant_id),
            "event": event,
            "channel": result.channel,
            "reason": result.error,
        },
    )
    if scheduled:
        assert next_attempt_at is not None
        return f"retry {attempt + 1} at {next_attempt_at.isoformat()}"

    # Give up loudly, whether the budget ran out or the endpoint rejected the request
    # outright. The client's integration is broken and someone has to know; a silent
    # stop is indistinguishable from "no events happened".
    alert(
        "WORKER_DELIVERY",
        # One alert code for both kinds, because it is one runbook
        # (runbooks/webhook-delivery-failures.md) and one broken integration from the
        # client's point of view. The channel is in the detail so the responder knows
        # whether to look at an endpoint or a spreadsheet.
        "outbound_webhook_exhausted",
        detail=(
            f"{result.channel}: {result.error or 'unknown'} after {attempt} attempt(s)"
            if transient
            else f"{result.channel}: {result.error or 'unknown'} is permanent, not retried"
        ),
        tenant_id=str(tenant_id),
    )
    if transient:
        return f"exhausted after {attempt}"
    return f"rejected {result.status_code if result.status_code is not None else result.error}"


async def _deliver_test(
    *,
    endpoint: dict[str, Any],
    tenant_id: UUID,
    event: str,
    data: dict[str, Any],
    delivery_id: UUID,
    message_id: UUID | None,
    occurred_at: Any,
) -> str:
    """One signed test POST (D-1049). Made-up data, so no body is retained (it names no
    data subject), no retry is scheduled (the owner is watching for the answer now, and
    will press the button again) and no alert is raised. Recorded with `is_test` so the
    log shows it as a test and the breaker never counts it."""
    result = await _deliver_to_endpoint(
        endpoint=endpoint,
        tenant_id=tenant_id,
        event=event,
        data=data,
        delivery_id=delivery_id,
        attempt=1,
        payload_occurred_at=occurred_at,
        test=True,
    )
    async with tenant_session(tenant_id) as session:
        await service.record_delivery(
            session,
            delivery_id=delivery_id,
            endpoint_id=UUID(str(endpoint["id"])),
            event=event,
            status="delivered" if result.delivered else "failed",
            attempts=1,
            status_code=result.status_code,
            channel=result.channel,
            reason=None if result.delivered else result.error,
            outbox_message_id=message_id,
            is_test=True,
        )
    return f"test {'delivered' if result.delivered else 'failed'}"


async def retry_outbound_deliveries(ctx: dict[str, Any]) -> str:
    """Every ten seconds: re-enqueue the webhook deliveries whose scheduled retry (or
    "Send again") is due, each with its original outbox body, its delivery id and its
    attempt number.

    The claim and the enqueue share one transaction, so a queue that is down rolls the
    claim back and the next tick tries again. The job id names the delivery and the
    attempt, so a re-enqueue of the same attempt is refused by arq, and it is not an
    outbox job id, so `consume_outbox_once` runs it rather than skipping it as consumed.
    """
    del ctx
    enqueued = unheld = 0
    async with untenanted_session() as session:
        for due in await service.claim_due_retries(session):
            if due.payload is None:
                await service.fail_unheld_retry(session, delivery_id=due.delivery_id)
                unheld += 1
                continue
            await enqueue(
                JOB_NAME,
                {**due.payload, "attempt": due.attempt},
                job_id=job_id_for(JOB_NAME, "retry", str(due.delivery_id), str(due.attempt)),
            )
            enqueued += 1
    if unheld:
        log.info("outbound_retry_body_gone", extra={"count": unheld})
    return f"enqueued={enqueued} unheld={unheld}"


__all__ = ["deliver_outbound_webhook", "retry_outbound_deliveries"]
