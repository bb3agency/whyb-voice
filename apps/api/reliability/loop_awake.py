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


async def rings_no_more(ref: str) -> None:
    await get_redis().zrem(RINGING_KEY, ref)


__all__ = [
    "AWAKE_FOR_S",
    "AWAKE_KEY",
    "PICK_UP_S",
    "RINGING_KEY",
    "Awake",
    "keep_awake",
    "kept_awake",
    "ringing",
    "rings_no_more",
]
