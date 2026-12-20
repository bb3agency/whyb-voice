"""One background model job at a time on the main worker.

The main worker's few slots (`WORKER_MAX_JOBS`) also carry the dial tick, the outbox and the
post-call pipeline, and arq takes nothing, crons included, while all of them are busy. A sweep that
queues many slow model jobs at one minute could hold every slot for minutes. The bulk worker is no
place for them: it has one slot, which an owner's document upload is waiting for, and the server
has no memory for a third worker (DEPLOYMENT §2b).

So such a job asks for the turn first. One that does not get it puts itself back for later and
returns, which takes its slot for milliseconds, and gives up after `WAIT_AT_MOST`: the hourly sweep
that queued it queues it again. Only work nobody is waiting for belongs here.
"""

from __future__ import annotations

import secrets
from collections.abc import AsyncIterator, Mapping
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from typing import Any, Final

from whyb_shared.backoff import jittered_delay_s

from apps.api.core.queue import WORKER_JOB_TIMEOUT_S
from apps.api.core.redis import get_redis, release_lease

TURN_KEY: Final = "whyb:background-turn"
#: Past arq's job timeout, so a job killed in the middle frees the turn by itself.
TURN_S: Final = WORKER_JOB_TIMEOUT_S + 60
LOOK_AGAIN_S: Final = 60.0
#: Inside the hour between two sweeps, so waiting jobs do not pile up on the next one's.
WAIT_AT_MOST: Final = timedelta(minutes=50)
#: When a job first asked, in its own payload.
WAITING_SINCE: Final = "waiting_since"


@asynccontextmanager
async def background_turn() -> AsyncIterator[bool]:
    """Yields False when another background job has the turn."""
    redis, token = get_redis(), secrets.token_hex(8)
    taken = bool(await redis.set(TURN_KEY, token, nx=True, ex=TURN_S))
    try:
        yield taken
    finally:
        if taken:
            await release_lease(redis, TURN_KEY, token)


def ask_again(payload: Mapping[str, Any]) -> tuple[dict[str, Any], datetime] | None:
    """The payload and the time to ask for the turn again with, or None once it has waited long
    enough."""
    now = datetime.now(UTC)
    since = float(payload.get(WAITING_SINCE) or now.timestamp())
    if now.timestamp() - since > WAIT_AT_MOST.total_seconds():
        return None
    wait = jittered_delay_s(LOOK_AGAIN_S, floor_s=LOOK_AGAIN_S)
    return {**payload, WAITING_SINCE: since}, now + timedelta(seconds=wait)


__all__ = [
    "LOOK_AGAIN_S",
    "TURN_KEY",
    "TURN_S",
    "WAITING_SINCE",
    "WAIT_AT_MOST",
    "ask_again",
    "background_turn",
]
