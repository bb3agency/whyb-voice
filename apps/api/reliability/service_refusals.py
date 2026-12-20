"""Which outside services refuse us now, as every process reads it (D-1168).

The truth is `outside_service_states`; this is its copy in Redis, because a dial and a ringing
phone both ask, and neither may wait on a vendor. It fails open: with Redis gone the call itself
meets the refusal, says so to the caller and is reported.
"""

from __future__ import annotations

import time
from collections.abc import Mapping
from typing import Any, Final, cast

from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis

log = get_logger(__name__)

#: Service key to why (`credit`, `key_refused`).
REFUSING_KEY: Final = "whyb:services:refusing"
#: Service key to the epoch second it last did what it was asked.
ANSWERED_KEY: Final = "whyb:services:answered"


def _text(value: Any) -> str:
    return value.decode() if isinstance(value, bytes) else str(value)


async def _hash(key: str) -> dict[str, str]:
    try:
        held = await cast("Any", get_redis().hgetall(key))
        return {_text(name): _text(value) for name, value in held.items()}
    except Exception as exc:
        log.warning("service_refusals_unread", extra={"error": type(exc).__name__})
        return {}


async def refusing() -> dict[str, str]:
    return await _hash(REFUSING_KEY)


async def keep_refusing(held: Mapping[str, str]) -> None:
    try:
        async with get_redis().pipeline(transaction=True) as pipe:
            pipe.delete(REFUSING_KEY)
            if held:
                pipe.hset(REFUSING_KEY, mapping=dict(held))
            await pipe.execute()
    except Exception as exc:
        log.warning("service_refusals_not_kept", extra={"error": type(exc).__name__})


async def note_worked(*services: str) -> None:
    """Each did its part of a call, or answered when asked. Never raises."""
    if not services:
        return
    try:
        now = str(int(time.time()))
        await cast("Any", get_redis().hset(ANSWERED_KEY, mapping=dict.fromkeys(services, now)))
    except Exception as exc:
        log.warning("service_refusals_not_kept", extra={"error": type(exc).__name__})


async def worked_at() -> dict[str, float]:
    return {name: float(at) for name, at in (await _hash(ANSWERED_KEY)).items()}


__all__ = [
    "ANSWERED_KEY",
    "REFUSING_KEY",
    "keep_refusing",
    "note_worked",
    "refusing",
    "worked_at",
]
