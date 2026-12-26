"""Having one recorded call heard again (D-1175, `crm/call_hearing`).

`send_recording_hearing` sends the recording: in the request when it is small, by a short-lived
address when it is not, or when Plivo could not finish it in time. `take_recording_hearing` keeps
the words that come to `crm/hearing_hook_routes`. `close_unanswered_hearings` ends what has had no
answer: Plivo does not retry a failed job and gives up on a callback after three tries.

EACH ASKING IS PAID FOR, so it is marked sent before it goes, and one whose fate we do not know is
never sent again by itself.
"""

from __future__ import annotations

import asyncio
from collections.abc import Mapping
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.settings import get_settings
from apps.api.crm import call_hearing
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.engine import mayna_recordings as mayna
from apps.api.ops.service_hold import note_refusal, note_serving
from apps.api.reliability.engine_intake_keys import open_delivery
from apps.api.reliability.heard_address import HEARD_PROVIDER, heard_address
from apps.api.reliability.hook_health import note_expected
from apps.api.reliability.service import mark_inbox_processed
from apps.api.reliability.service_refusals import doubt
from apps.api.worker.voice_service import PLIVO_SPEECH
from apps.workers.storage import presigned_url, read_recording, recording_size

log = get_logger(__name__)

#: How long an asking waits. Plivo names no time for a queued job, so this is well past the longest
#: call; words that come after it are still kept (`heard_address.VALID_FOR_S`).
ANSWER_WAIT: Final = timedelta(hours=3)
CLOSE_MINUTES: Final = {12, 42}
#: Plivo queues a job before it fetches the recording, and does not say for how long.
_RECORDING_LINK_S: Final = 2 * 3600
_AGAIN_S: Final = 45


def _ids(payload: Mapping[str, Any]) -> tuple[UUID, UUID]:
    return UUID(str(payload["tenant_id"])), UUID(str(payload["hearing_id"]))


async def _fail(tenant_id: UUID, hearing_id: UUID, failure: mayna.Failure) -> str:
    async with tenant_session(tenant_id) as session:
        await call_hearing.fail(session, hearing_id=hearing_id, failure=failure)
    log.warning("recording_not_heard", extra={"hearing_id": str(hearing_id), "why": failure})
    if failure == "no_credit":
        await _out_of_credit()
    return failure


async def _out_of_credit() -> None:
    """Nothing can ask the speech account how it stands, so its own word is taken. It may be its
    monthly limit or the balance our calls are paid from too, so that one is looked at now."""
    await doubt("plivo")
    await note_refusal(PLIVO_SPEECH, "credit")


async def _claim(tenant_id: UUID, hearing_id: UUID) -> bool:
    async with tenant_session(tenant_id) as session:
        claimed = await session.scalar(
            text(
                "UPDATE recording_hearings SET status = 'sent', sent_at = now(), "
                "updated_at = now() WHERE id = :id AND status = 'queued' RETURNING id"
            ),
            {"id": hearing_id},
        )
    return claimed is not None


async def _put_back(tenant_id: UUID, hearing_id: UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE recording_hearings SET status = 'queued', sent_at = NULL, "
                "updated_at = now() WHERE id = :id AND status = 'sent'"
            ),
            {"id": hearing_id},
        )


async def _by_url(tenant_id: UUID, hearing_id: UUID, key: str, languages: list[str]) -> str:
    """Refused before anything is sent where our own addresses are not ones Plivo can reach."""
    base = get_settings().engine_actions_base_url
    link = presigned_url(key, ttl_s=_RECORDING_LINK_S)
    if base is None or link is None or not (mayna.fetchable(base) and mayna.fetchable(link)):
        raise mayna.HearingRefusedError("no_public_address", "stop")
    api_id = await mayna.hear_later(
        link,
        callback=heard_address(base, tenant_id=tenant_id, hearing_id=hearing_id),
        ref=hearing_id.hex,
        languages=languages,
    )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE recording_hearings SET api_id = :api, updated_at = now() "
                "WHERE id = :id AND status = 'sent'"
            ),
            {"id": hearing_id, "api": api_id},
        )
    await asyncio.to_thread(note_expected, HEARD_PROVIDER)
    return "sent"


async def _hear(
    tenant_id: UUID, hearing_id: UUID, *, key: str, audio: bytes | None, languages: list[str]
) -> str:
    if audio is not None:
        try:
            answer = await mayna.hear_now(audio, ref=hearing_id.hex, languages=languages)
        except mayna.HearingRefusedError as exc:
            if exc.then != "by_url":
                raise
            log.info("recording_heard_by_address", extra={"hearing_id": str(hearing_id)})
        else:
            async with tenant_session(tenant_id) as session:
                outcome = await call_hearing.take(
                    session, tenant_id=tenant_id, hearing_id=hearing_id, answer=answer
                )
            await note_serving(PLIVO_SPEECH)
            return outcome
    return await _by_url(tenant_id, hearing_id, key, languages)


async def send_recording_hearing(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id, hearing_id = _ids(payload)
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT c.recording_url, h.languages FROM recording_hearings h "
                    "JOIN calls c ON c.id = h.call_id WHERE h.id = :id AND h.status = 'queued'"
                ),
                {"id": hearing_id},
            )
        ).first()
    if row is None:
        return "gone"
    key, languages = row
    if call_hearing.account_refused(tenant_id) is not None:
        return await _fail(tenant_id, hearing_id, "switched_off")
    # Read before it is marked sent: a store that does not answer is only tried again.
    size = await recording_size(key) if key else None
    small = size is not None and size <= mayna.INLINE_MAX_BYTES
    audio = await read_recording(key) if small else None
    if not size or (small and not audio):
        return await _fail(tenant_id, hearing_id, "recording_gone")
    if not await _claim(tenant_id, hearing_id):
        return "taken"
    try:
        return await _hear(tenant_id, hearing_id, key=key, audio=audio, languages=languages)
    except mayna.HearingRefusedError as exc:
        if exc.then == "stop" or job_try(ctx) >= WORKER_MAX_TRIES:
            return await _fail(tenant_id, hearing_id, exc.failure)
        await _put_back(tenant_id, hearing_id)
        raise Retry(defer=max(exc.retry_after_s or 0, _AGAIN_S * job_try(ctx))) from exc
    except ProblemError as exc:
        # It went, and nothing usable came back. It may have been heard and charged; if it was
        # sent by address its words may still come, and the sweep ends it if they do not.
        log.warning("recording_answer_unknown", extra={"code": exc.code})
        return "unknown"


async def take_recording_hearing(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    del ctx
    tenant_id, hearing_id = _ids(payload)
    answer = mayna.HeardAnswer.model_validate_json(
        open_delivery(payload["sealed"], engine=HEARD_PROVIDER, execution_id=str(hearing_id))
    )
    async with tenant_session(tenant_id) as session:
        outcome = await call_hearing.take(
            session, tenant_id=tenant_id, hearing_id=hearing_id, answer=answer
        )
    async with untenanted_session() as session:
        await mark_inbox_processed(session, row_id=UUID(str(payload["inbox_id"])))
    if answer.failure == "no_credit":
        await _out_of_credit()
    elif answer.failure is None:
        await note_serving(PLIVO_SPEECH)
    return outcome


async def close_unanswered_hearings(ctx: dict[str, Any]) -> str:
    del ctx
    async with admin_session() as session:
        waiting = (
            await session.execute(
                text(
                    "SELECT waiting_tenant_id, hearing_id FROM recording_hearings_waiting(:before)"
                ),
                {"before": datetime.now(UTC) - ANSWER_WAIT},
            )
        ).all()
    closed = failed = 0
    for tenant_id, hearing_id in waiting:
        try:
            async with tenant_session(tenant_id) as session:
                sent = await session.scalar(
                    text("SELECT sent_at IS NOT NULL FROM recording_hearings WHERE id = :id"),
                    {"id": hearing_id},
                )
                closed += await call_hearing.fail(
                    session, hearing_id=hearing_id, failure="no_answer" if sent else "not_sent"
                )
        except Exception as exc:
            # The ones after it are closed all the same; it is read again next time.
            failed += 1
            log.warning(
                "recording_hearing_not_closed",
                extra={"hearing_id": str(hearing_id), "error": type(exc).__name__},
            )
    if failed:
        raise RuntimeError(f"{failed} of {len(waiting)} hearing(s) could not be closed")
    return f"closed={closed}"


__all__ = [
    "ANSWER_WAIT",
    "CLOSE_MINUTES",
    "close_unanswered_hearings",
    "send_recording_hearing",
    "take_recording_hearing",
]
