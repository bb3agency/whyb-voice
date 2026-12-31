"""Where Plivo sends the words of a recording it was asked to hear by address (D-1175).

    POST /hooks/v1/plivo/heard/{tenant_id}/{hearing_id}?until=…&signature=…

Plivo's pages name no signature for this callback, so the address proves itself
(`reliability/heard_address`), and the request id inside must be one we made for this hearing. It
tries three times, 15 seconds each, after a 429, a 5xx or no answer; every other status is final.
So a queue we cannot reach answers 503, a repeat answers 2xx, and everything else is a refusal
that will not come back.
"""

from __future__ import annotations

import hashlib
import json
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Query, Request
from pydantic import BaseModel, ConfigDict

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue
from apps.api.db.session import untenanted_session
from apps.api.engine.mayna_recordings import is_ours, read_answer
from apps.api.ingest import meta
from apps.api.reliability.engine_intake_keys import seal_delivery
from apps.api.reliability.heard_address import (
    HEARD_EVENT,
    HEARD_PROVIDER,
    check_heard_address,
)
from apps.api.reliability.hook_health import note_received, note_refused
from apps.api.reliability.service import (
    InboxEventInHandError,
    claim_inbox_event,
    mark_inbox_enqueued,
    mark_inbox_failed,
)

log = get_logger(__name__)

router = APIRouter(prefix="/hooks/v1/plivo", tags=["crm"])

#: The ARQ name of `workers/recording_hearings.take_recording_hearing`.
TAKE_JOB: Final = "take_recording_hearing"
#: An hour of two people talking, with a time for every word, is a few megabytes.
#: `core/middleware.ROUTE_BODY_PATTERN_LIMITS` and nginx hold the same figure.
MAX_HEARD_BYTES: Final = 8 * 1024 * 1024


class HeardAckOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    accepted: bool
    duplicate: bool


def _unusable(code: str, detail: str, *, status: int = 422) -> ProblemError:
    return ProblemError(
        kind="validation", code=code, title="Not a hearing we can use", detail=detail, status=status
    )


@router.post(
    "/heard/{tenant_id}/{hearing_id}",
    response_model=HeardAckOut,
    summary="The words of a recording we asked Plivo to hear, at an address signed for it",
)
async def recording_heard(
    tenant_id: UUID,
    hearing_id: UUID,
    request: Request,
    until: Annotated[int, Query(ge=0, le=2**40)],
    signature: Annotated[str, Query(min_length=1, max_length=64)],
) -> HeardAckOut:
    verdict = check_heard_address(
        tenant_id=tenant_id, hearing_id=hearing_id, until=until, signature=signature
    )
    if verdict != "ok":
        # A stranger can invent an address, so only one we signed counts as a refusal of Plivo's.
        if verdict == "stale":
            await note_refused(HEARD_PROVIDER, "late")
        log.warning("hearing_address_refused", extra={"verdict": verdict})
        raise ProblemError.unauthorized("This address was not made by us, or has ended.")
    raw = await meta.read_bounded_body(request, limit=MAX_HEARD_BYTES)
    if raw is None:
        await note_refused(HEARD_PROVIDER, "bad_shape")
        raise _unusable("payload_too_large", "The answer exceeds the accepted size.", status=413)
    try:
        payload = json.loads(raw)
    except (ValueError, RecursionError):
        payload = None
    answer = read_answer(payload)
    if answer is None or not is_ours(answer.api_id, ref=hearing_id.hex):
        why = "bad_shape" if answer is None else "not_ours"
        await note_refused(HEARD_PROVIDER, why)
        log.warning("hearing_answer_refused", extra={"why": why, "hearing_id": str(hearing_id)})
        raise _unusable("hearing_not_readable", "This is not an answer to what we asked.")
    await note_received(HEARD_PROVIDER)
    unqueued: UUID | None = None
    try:
        async with untenanted_session() as session:
            claim = await claim_inbox_event(
                session,
                provider=HEARD_PROVIDER,
                event_key=str(hearing_id),
                payload_hash=hashlib.sha256(raw).hexdigest(),
                event_name=HEARD_EVENT,
            )
        if claim.in_hand:
            raise InboxEventInHandError
        if claim.state == "duplicate":
            return HeardAckOut(accepted=True, duplicate=True)
        unqueued = claim.row_id
        await enqueue(
            TAKE_JOB,
            {
                "tenant_id": str(tenant_id),
                "hearing_id": str(hearing_id),
                "inbox_id": str(claim.row_id),
                "sealed": seal_delivery(
                    answer.model_dump_json(),
                    engine=HEARD_PROVIDER,
                    execution_id=str(hearing_id),
                    event_name=HEARD_EVENT,
                ),
            },
        )
        unqueued = None
        async with untenanted_session() as session:
            await mark_inbox_enqueued(session, row_id=claim.row_id)
    except ProblemError:
        raise
    except Exception as exc:
        log.warning("hearing_deferred", extra={"error": type(exc).__name__})
        if unqueued is not None:
            try:
                async with untenanted_session() as session:
                    await mark_inbox_failed(session, row_id=unqueued, error=type(exc).__name__)
            except Exception as release:
                log.warning("hearing_unreleased", extra={"error": type(release).__name__})
        raise ProblemError(
            kind="transient",
            code="hearing_deferred",
            title="Could not queue this answer",
            detail="The answer could not be queued; it will be delivered again.",
            remediation="No action is needed.",
        ) from exc
    return HeardAckOut(accepted=True, duplicate=False)


__all__ = ["MAX_HEARD_BYTES", "TAKE_JOB", "router"]
