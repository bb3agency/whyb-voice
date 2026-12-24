"""Which copies of our call loop are awake on Pipecat Cloud, and how many calls are about to want
one (D-1146, D-1176).

Kept in Redis and apart from `engine/loop_wake`, which wakes them, because the one who answers a
ringing phone (`apps/voice-runtime`) must know it and may load neither a websocket client nor a
vendor's API.
"""

from __future__ import annotations

import json
import time
from dataclasses import dataclass
from typing import Final

from redis.exceptions import RedisError

from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis

log = get_logger(__name__)

#: A woken copy waits five minutes for its next session (`pipecat-cloud/guides/
#: capacity-planning.md`, "Agent Cooldown"); believed for a little less.
AWAKE_FOR_S: Final = 240
#: From the end of the ringing until the call has reached the loop, at most.
PICK_UP_S: Final = 15
AWAKE_KEY: Final = "whyb:voice_loop:awake"
RINGING_KEY: Final = "whyb:voice_loop:ringing"


@dataclass(frozen=True, slots=True)
class Awake:
    """Copies that were woken lately."""

    at: float
    copies: int
    #: Calls that were on then: one more now has taken one of the copies.
    calls: int

    def free(self, calls: int) -> int:
        if time.time() - self.at > AWAKE_FOR_S:
            return 0
        return max(0, self.copies - max(0, calls - self.calls))


async def kept_awake() -> Awake | None:
    try:
        held = json.loads(await get_redis().get(AWAKE_KEY) or "null")
        return Awake(**held) if isinstance(held, dict) else None
    except (RedisError, ValueError, TypeError) as exc:
        log.warning("loop_awake_unread", extra={"error": type(exc).__name__})
        return None


async def keep_awake(copies: int, calls: int) -> None:
    held = {"at": time.time(), "copies": copies, "calls": calls}
    await get_redis().set(AWAKE_KEY, json.dumps(held), ex=AWAKE_FOR_S)


async def ringing(ref: str, for_s: int) -> int:
    """How many calls are ringing now, ours and those of callers, this one included. One is counted
    for as long as its phone may ring; counted a little too long, it wakes one copy too many."""
    now = time.time()
    async with get_redis().pipeline(transaction=True) as pipe:
        pipe.zremrangebyscore(RINGING_KEY, 0, now)
        pipe.zadd(RINGING_KEY, {ref: now + for_s})
        pipe.zcard(RINGING_KEY)
        # The longest ring among them: a caller's is shorter than a dial's.
        pipe.expire(RINGING_KEY, for_s, gt=True)
        pipe.expire(RINGING_KEY, for_s, nx=True)
        answered = await pipe.execute()
    return int(answered[2])


async def picked_up(ref: str) -> None:
    """Whoever rang has been answered. Counted until the call has reached the loop and no longer:
    from then on it is one of the calls the loop's own reading counts, and counted twice it would
    leave the next caller ringing beside a free copy."""
    try:
        until = time.time() + PICK_UP_S
        await get_redis().zadd(RINGING_KEY, {ref: until}, xx=True, lt=True)
    except RedisError as exc:
        log.warning("loop_ringing_unshortened", extra={"error": type(exc).__name__})


async def rings_no_more(*refs: str) -> None:
    """Nobody answers these any more: not placed, or over."""
    try:
        await get_redis().zrem(RINGING_KEY, *refs)
    except RedisError as exc:
        log.warning("loop_ringing_unremoved", extra={"error": type(exc).__name__})


def there_is_room_for(wanted: int, *, calls: int, max_calls: int) -> int:
    """`wanted`, or as many copies as the pool may still start. More would be waited for in vain."""
    return min(wanted, max(1, max_calls - calls)) if max_calls else wanted


__all__ = [
    "AWAKE_FOR_S",
    "AWAKE_KEY",
    "PICK_UP_S",
    "RINGING_KEY",
    "Awake",
    "keep_awake",
    "kept_awake",
    "picked_up",
    "ringing",
    "rings_no_more",
    "there_is_room_for",
]
