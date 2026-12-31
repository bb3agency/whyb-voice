"""The receivers of what outside services tell us about our accounts there (D-1168).

    POST /hooks/v1/pipecat-cloud   Standard Webhooks, signed like Svix's
    POST /hooks/v1/cloudflare      our own secret in `cf-webhook-auth`

The order is `notifications/resend_hook_routes`'s: bound the body, prove the sender over the raw
bytes, only then parse; claim each delivery once; hand it to a job; answer. A queue we cannot reach
answers 503, so the sender tries again. What a message means is `service_told`'s.
"""

from __future__ import annotations

import hashlib
import hmac
import json
import time
from collections.abc import Callable, Mapping
from typing import Any, Final, Literal
from uuid import UUID

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict

from apps.api.core.alerting import alert
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.ingest import meta
from apps.api.notifications import svix
from apps.api.ops.service_told import Told, from_cloudflare, from_pipecat
from apps.api.reliability.hook_health import (
    carries_any,
    note_received,
    note_refused,
    refuse_unsigned,
)
from apps.api.reliability.service import (
    InboxEventInHandError,
    claim_inbox_event,
    mark_inbox_enqueued,
    mark_inbox_failed,
)

log = get_logger(__name__)

router = APIRouter(prefix="/hooks/v1", tags=["ops"])

TOLD_JOB: Final = "take_service_word"
_CLOUDFLARE_HEADER: Final = "cf-webhook-auth"

Sender = Literal["pipecat_cloud", "cloudflare"]


class ServiceHookAckOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: False for a message we act on in no way.
    accepted: bool
    duplicate: bool


async def _body(request: Request) -> bytes:
    raw = await meta.read_bounded_body(request)
    if raw is None:
        raise ProblemError(
            kind="validation",
            code="payload_too_large",
            title="Notification too large",
            detail="The notification body exceeds the accepted size.",
            status=413,
        )
    return raw


async def _refused(sender: Sender, why: str) -> ProblemError:
    await note_refused(sender, why)
    if why == "no_secret":
        return ProblemError(
            kind="dependency",
            code="service_webhook_not_configured",
            title="This notification is not set up",
            detail="No secret is saved for it, so it was refused.",
            remediation="Save the secret in Platform configuration, Keys.",
            status=503,
        )
    log.warning("service_webhook_rejected", extra={"sender": sender, "verdict": why})
    alert("ROUTE_HANDLER", "service_webhook_rejected", sender=sender, verdict=why, episode=sender)
    return ProblemError.unauthorized("This notification did not prove who sent it.")


async def _take(
    sender: Sender,
    raw: bytes,
    event_key: str,
    read: Callable[[Mapping[str, Any]], Told | None],
) -> ServiceHookAckOut:
    try:
        payload = json.loads(raw)
    except (ValueError, RecursionError) as exc:
        raise ProblemError(
            kind="validation",
            code="service_hook_not_json",
            title="Notification is not JSON",
            detail="Only JSON notifications are accepted here.",
        ) from exc
    await note_received(sender)
    told = read(payload) if isinstance(payload, dict) else None
    if told is None:
        log.info("service_hook_ignored", extra={"sender": sender})
        return ServiceHookAckOut(accepted=False, duplicate=False)
    unqueued: UUID | None = None
    try:
        async with untenanted_session() as session:
            claim = await claim_inbox_event(
                session,
                provider=sender,
                event_key=event_key,
                payload_hash=hashlib.sha256(raw).hexdigest(),
                event_name=told.state,
            )
        if claim.in_hand:
            raise InboxEventInHandError
        if claim.state == "duplicate":
            return ServiceHookAckOut(accepted=True, duplicate=True)
        unqueued = claim.row_id
        await enqueue(TOLD_JOB, {"told": told.kept(), "inbox_id": str(claim.row_id)})
        unqueued = None
        async with untenanted_session() as session:
            await mark_inbox_enqueued(session, row_id=claim.row_id)
    except Exception as exc:
        log.warning("service_hook_deferred", extra={"error": type(exc).__name__})
        if unqueued is not None:
            try:
                async with untenanted_session() as session:
                    await mark_inbox_failed(session, row_id=unqueued, error=type(exc).__name__)
            except Exception as release:
                log.warning("service_hook_unreleased", extra={"error": type(release).__name__})
        raise ProblemError(
            kind="transient",
            code="service_hook_deferred",
            title="Could not queue this notification",
            detail="The notification could not be queued; it will be delivered again.",
            remediation="No action is needed.",
        ) from exc
    return ServiceHookAckOut(accepted=True, duplicate=False)


@router.post(
    "/pipecat-cloud",
    response_model=ServiceHookAckOut,
    summary="Pipecat Cloud's spend and service events, signed",
)
async def pipecat_cloud_events(request: Request) -> ServiceHookAckOut:
    raw = await _body(request)
    if not carries_any(request.headers, "svix-signature", "svix-id"):
        raise refuse_unsigned("pipecat_cloud")
    event_id = request.headers.get("svix-id")
    verdict = svix.verify(
        secret=get_settings().pipecat_cloud_webhook_secret,
        msg_id=event_id,
        timestamp=request.headers.get("svix-timestamp"),
        signature=request.headers.get("svix-signature"),
        body=raw,
        now=time.time(),
    )
    if verdict != "ok":
        raise await _refused("pipecat_cloud", verdict)
    assert event_id is not None  # `verify` answers "ok" only with an id
    return await _take("pipecat_cloud", raw, event_id, from_pipecat)


@router.post(
    "/cloudflare",
    response_model=ServiceHookAckOut,
    summary="Cloudflare's usage notifications, proved by our secret",
)
async def cloudflare_events(request: Request) -> ServiceHookAckOut:
    raw = await _body(request)
    if not carries_any(request.headers, _CLOUDFLARE_HEADER):
        raise refuse_unsigned("cloudflare")
    secret = (get_settings().cloudflare_webhook_secret or "").strip()
    if not secret:
        raise await _refused("cloudflare", "no_secret")
    given = request.headers.get(_CLOUDFLARE_HEADER, "")
    if not hmac.compare_digest(given.encode(), secret.encode()):
        raise await _refused("cloudflare", "mismatch")
    # Cloudflare gives a message no id of its own: the same bytes are the same message.
    return await _take("cloudflare", raw, hashlib.sha256(raw).hexdigest(), from_cloudflare)


__all__ = ["TOLD_JOB", "router"]
