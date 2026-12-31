"""Google Calendar's notices that something in a client's calendar changed (D-1333).

`POST /hooks/v1/google/calendar`, with no body: Google names the channel and hands back the token
we gave it (`X-Goog-Channel-ID`, `X-Goog-Channel-Token`, developers.google.com/workspace/calendar/
api/guides/push, read 29 Dec 2026). The token names the account and carries a secret we hold only
the hash of, so a notice is believed only for a channel we made. What changed is never in it: a
job reads the calendar.

A notice that is not ours is answered 404, one we cannot queue 503, which Google repeats.
"""

from __future__ import annotations

import time
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Header, Response
from redis.exceptions import RedisError

from apps.api.appointments import calendar_sync
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue, job_id_for
from apps.api.db.session import tenant_session
from apps.api.reliability.hook_health import note_received, note_refused

log = get_logger(__name__)

assert calendar_sync.PULL_JOB == "pull_calendar"

router = APIRouter(prefix="/hooks/v1/google", tags=["appointments"])

PULL_JOB: Final = "pull_calendar"
#: Google's word for "this channel now exists", sent once and carrying no change.
_CHANNEL_MADE: Final = "sync"
#: Notices of one calendar inside this many seconds are read once: moving an event sends several.
_TOGETHER_S: Final = 5


@router.post(
    "/calendar", status_code=204, summary="Google's notice that a client's calendar changed"
)
async def calendar_changed(
    channel_id: Annotated[str, Header(alias="X-Goog-Channel-ID", max_length=64)] = "",
    token: Annotated[str, Header(alias="X-Goog-Channel-Token", max_length=256)] = "",
    state: Annotated[str, Header(alias="X-Goog-Resource-State", max_length=32)] = "",
) -> Response:
    named = calendar_sync.read_token(token)
    try:
        channel = UUID(channel_id)
    except ValueError:
        named = None
    if named is None:
        await note_refused("google_calendar", "not one of our channels")
        raise ProblemError.not_found("page")
    tenant_id, secret = named
    async with tenant_session(tenant_id) as session:
        row_id = await calendar_sync.channel_named(session, channel_id=channel, secret=secret)
    if row_id is None:
        await note_refused("google_calendar", "not one of our channels")
        raise ProblemError.not_found("page")
    await note_received("google_calendar")
    if state == _CHANNEL_MADE:
        return Response(status_code=204)
    window = int(time.time() // _TOGETHER_S)
    try:
        queued = await enqueue(
            PULL_JOB,
            {"tenant_id": str(tenant_id), "channel_row_id": str(row_id)},
            job_id=job_id_for(PULL_JOB, str(row_id), str(window)),
            # Read once the window has closed, so a change made later in it is in the read.
            _defer_by=_TOGETHER_S,
        )
    except (RedisError, OSError) as exc:
        raise ProblemError(
            kind="dependency",
            code="calendar_notice_not_queued",
            title="Try again shortly",
            detail="This notice could not be taken now.",
        ) from exc
    log.info("calendar_notice", extra={"tenant_id": str(tenant_id), "queued": queued is not None})
    return Response(status_code=204)


__all__ = ["router"]
