"""When Mayna is failing for everybody, new calls stop asking it (D-1173).

One call that loses Mayna goes on with Sarvam, after the seconds the loop gives a new stream
(`voice_worker/mayna.py`). With Mayna down every call would pay those seconds, so the API counts the
calls it failed: at `mayna_failures_to_rest` of them inside `mayna_failure_window_seconds` it rests,
and Sarvam hears every new call from the first word. A refused key or an empty account fails every
call alike and rests it at once. After `mayna_rest_seconds` one call tries it: heard through, it is
back for everybody, and failed, it rests again.

A call over our limit of streams ("busy") says nothing of whether Mayna works and is not counted.

With Redis not answering nothing is counted and every call may ask Mayna, which costs a caller at
the most what one failing call costs.
"""

from __future__ import annotations

import asyncio
import time
from typing import Final

from whyb_shared.voice_session import CallReport

from apps.api.core.alerting import alert, resolve_alert
from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings

log = get_logger(__name__)

#: A caller is waiting while a call opens.
_LOOK_S: Final = 0.3
_FAILED: Final = "whyb:voice:mayna:failed"
#: Until when it rests, and why. Kept past that, because it is over only once a call was heard.
_RESTS: Final = "whyb:voice:mayna:rests"
_TRIES: Final = "whyb:voice:mayna:tries"
_NOTED: Final = "whyb:voice:mayna:noted:{ref}"
_DAY_S: Final = 24 * 3600
#: The least time the call that tries it has to be heard, before another may try.
_TRY_S: Final = 60
_EVERY_CALL: Final = frozenset({"key", "credit"})
_NOT_ITS_FAULT: Final = frozenset({"busy"})
ALARM: Final = "mayna_hearing_down"


def _text(value: object) -> str:
    return value.decode() if isinstance(value, bytes) else str(value or "")


async def _rests_until() -> float | None:
    held = _text(await get_redis().get(_RESTS))
    return float(held) if held else None


async def may_be_asked(ref: str) -> bool:
    """May this new call be heard by Mayna, as far as the calls before it can say?"""
    try:
        async with asyncio.timeout(_LOOK_S):
            until = await _rests_until()
            if until is None:
                return True
            if time.time() < until:
                return False
            wait_s = max(get_settings().mayna_rest_seconds, _TRY_S)
            tries = await get_redis().set(_TRIES, ref, nx=True, ex=wait_s)
            return bool(tries) or _text(await get_redis().get(_TRIES)) == ref
    except Exception as exc:
        log.warning("hearing_rest_unread", extra={"error": type(exc).__name__})
        return True


async def resting() -> bool | None:
    """Is Sarvam hearing new calls because Mayna fails? None while nobody can say."""
    try:
        async with asyncio.timeout(_LOOK_S):
            return await _rests_until() is not None
    except Exception as exc:
        log.warning("hearing_rest_unread", extra={"error": type(exc).__name__})
        return None


async def note(ref: str, report: CallReport) -> None:
    """What a call that Mayna began says of it, while it goes on and at its end. Never raises."""
    why = report.hearing_stand_in_why
    if why in _NOT_ITS_FAULT:
        return
    try:
        async with asyncio.timeout(_LOOK_S):
            if why:
                await _failed(ref, why)
            elif report.spend.mayna_seconds and any(t.speaker == "caller" for t in report.turns):
                await _heard(ref)
    except Exception as exc:
        log.warning("hearing_rest_not_kept", extra={"error": type(exc).__name__})


async def _failed(ref: str, why: str) -> None:
    redis, cfg, now = get_redis(), get_settings(), time.time()
    # A call that goes on says the same thing again and again.
    if not await redis.set(_NOTED.format(ref=ref), "1", nx=True, ex=_DAY_S):
        return
    await redis.zremrangebyscore(_FAILED, "-inf", now - cfg.mayna_failure_window_seconds)
    await redis.zadd(_FAILED, {ref: now})
    await redis.expire(_FAILED, _DAY_S)
    calls = int(await redis.zcard(_FAILED))
    tried = _text(await redis.get(_TRIES)) == ref
    if not (why in _EVERY_CALL or tried or calls >= cfg.mayna_failures_to_rest):
        return
    rested = await redis.set(_RESTS, str(now + cfg.mayna_rest_seconds), ex=_DAY_S, get=True)
    await redis.delete(_TRIES)
    if rested is not None and not tried:
        return
    # Said again by each call that tried it in vain: an alarm nobody repeats is closed as over
    # after an hour (`workers/alerts`), and nobody would see that Sarvam still hears every call.
    alert(
        "CORE_LOGIC",
        ALARM,
        detail=f"Mayna failed {calls} of the calls it was hearing within "
        f"{cfg.mayna_failure_window_seconds} seconds, the last one because of: {why}. Sarvam hears "
        "every new call from its first word, and no caller is lost. One call tries Mayna again "
        f"every {cfg.mayna_rest_seconds} seconds. If this lasts, check Plivo's status page and our "
        "speech account, or go back to Sarvam on the Mayna card of the Voices page",
    )


async def _heard(ref: str) -> None:
    """Only the call sent to try it counts: one from before it failed may still be going well."""
    redis = get_redis()
    if _text(await redis.get(_TRIES)) != ref:
        return
    await redis.delete(_RESTS, _TRIES, _FAILED)
    resolve_alert("CORE_LOGIC", ALARM)
    log.info("hearing_rest_over")


__all__ = ["ALARM", "may_be_asked", "note", "resting"]
