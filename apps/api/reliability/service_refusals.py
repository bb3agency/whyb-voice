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
#: Service key to since when it has been asked and has said nothing of use.
SILENT_KEY: Final = "whyb:services:silent"
DOUBTED_KEY: Final = "whyb:services:doubted"
LOOK_JOB: Final = "look_at_service"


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
        redis = get_redis()
        await cast("Any", redis.hset(ANSWERED_KEY, mapping=dict.fromkeys(services, now)))
        await cast("Any", redis.hdel(SILENT_KEY, *services))
    except Exception as exc:
        log.warning("service_refusals_not_kept", extra={"error": type(exc).__name__})


async def note_silent(service: str) -> None:
    """Asked, and it did not say whether it serves us. The first of a run is what counts."""
    try:
        await cast("Any", get_redis().hsetnx(SILENT_KEY, service, str(int(time.time()))))
    except Exception as exc:
        log.warning("service_refusals_not_kept", extra={"error": type(exc).__name__})


async def silent_since() -> dict[str, float]:
    return {name: float(at) for name, at in (await _hash(SILENT_KEY)).items()}


async def worked_at() -> dict[str, float]:
    return {name: float(at) for name, at in (await _hash(ANSWERED_KEY)).items()}


async def doubt(service: str) -> None:
    """Something we did with `service` was refused in a way that may be about our account: it is
    looked at again at once (`workers/balances.look_at_service`). Never raises."""
    try:
        from apps.api.core.queue import enqueue

        await enqueue(LOOK_JOB, {"service": service}, job_id=f"{LOOK_JOB}:{service}")
    except Exception as exc:
        log.warning("service_not_doubted", extra={"service": service, "error": type(exc).__name__})


async def doubt_soon(service: str) -> None:
    """`doubt`, left for the minute's watch: asked at once it would meet the same moment."""
    try:
        await cast("Any", get_redis().hset(DOUBTED_KEY, service, str(int(time.time()))))
    except Exception as exc:
        log.warning("service_not_doubted", extra={"service": service, "error": type(exc).__name__})


def doubt_from_a_thread(service: str) -> None:
    """`doubt` for the email transport, which runs on a plain thread: the minute's watch takes it
    from here."""
    from apps.api.core.alert_admission import sync_redis

    try:
        sync_redis().hset(DOUBTED_KEY, service, str(int(time.time())))
    except Exception as exc:
        log.warning("service_not_doubted", extra={"service": service, "error": type(exc).__name__})


async def take_doubts() -> frozenset[str]:
    """What was doubted for later since this was last asked (`workers/balances.watch_refusals`)."""
    held = await _hash(DOUBTED_KEY)
    if held:
        try:
            await cast("Any", get_redis().hdel(DOUBTED_KEY, *held))
        except Exception as exc:
            log.warning("service_refusals_not_kept", extra={"error": type(exc).__name__})
    return frozenset(held)


__all__ = [
    "ANSWERED_KEY",
    "DOUBTED_KEY",
    "LOOK_JOB",
    "REFUSING_KEY",
    "SILENT_KEY",
    "doubt",
    "doubt_from_a_thread",
    "doubt_soon",
    "keep_refusing",
    "note_silent",
    "note_worked",
    "refusing",
    "silent_since",
    "take_doubts",
    "worked_at",
]
