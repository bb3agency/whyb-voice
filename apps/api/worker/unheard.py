"""When callers speak and our hearing writes down none of it.

A hearing service that refuses or drops a call says so, and `voice_provider_failed` names it. One
that stays connected and sends no words says nothing: the agent asks "are you there?", the call
ends on silence, and every call reads as a caller who never spoke. The loop measures how long the
caller's side was loud (`CallReport.caller_loud_ms`), so a call loud for long with not one word
heard is a sign of it. One such call is a television or a street; `CALLS` in a row, with no caller
heard between them, is not.

Mayna's own calls are watched while they last and handed to Sarvam (`voice_worker/mayna.py`), so
what is left here is a hearing nobody stood in for.
"""

from __future__ import annotations

import asyncio
import re
import time
from typing import Final

from whyb_shared.voice_session import KEYS_PRESSED, CallReport

from apps.api.core.alerting import alert, resolve_alert
from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis

log = get_logger(__name__)

ALARM: Final = "callers_not_heard"
#: Calls in a row, nobody heard on any of them, before it is said.
CALLS: Final = 3
#: A caller loud for less may have moved the phone or coughed.
LOUD_MS: Final = 8_000
_KEY: Final = "whyb:voice:unheard"
#: Calls further apart than this are not in a row of one fault.
_KEPT_S: Final = 24 * 3600
_LOOK_S: Final = 0.3


#: An entry on the keypad, which no hearing service wrote down.
_KEYS: Final = re.compile(re.escape(KEYS_PRESSED).replace(re.escape("{keys}"), r"\S+"))


def was_heard(report: CallReport) -> bool:
    """Our hearing wrote words down on this call: the caller's, or the agent's own that came back
    down the line, which also make a silent caller's side loud."""
    return bool(report.own_voice_heard) or any(
        turn.speaker == "caller" and _KEYS.sub("", turn.text).strip() for turn in report.turns
    )


def spoke_unheard(report: CallReport) -> bool:
    """A person was loud for long, and no failure that has its own alarm explains the silence."""
    return (
        (report.caller_loud_ms or 0) >= LOUD_MS
        and report.answered_by != "machine"
        and not was_heard(report)
        and not report.failed_provider
        and not report.broke
    )


async def note(ref: str, report: CallReport) -> None:
    """What this call says of our hearing, once it is over. Never raises."""
    heard = was_heard(report)
    if not heard and not spoke_unheard(report):
        return
    try:
        async with asyncio.timeout(_LOOK_S):
            redis = get_redis()
            if heard:
                before = int(await redis.zcard(_KEY))
                await redis.delete(_KEY)
                if before >= CALLS:
                    resolve_alert("CORE_LOGIC", ALARM)
                return
            await redis.zadd(_KEY, {ref: time.time()})
            await redis.expire(_KEY, _KEPT_S)
            calls = int(await redis.zcard(_KEY))
    except Exception as exc:
        log.warning("unheard_calls_not_kept", extra={"error": type(exc).__name__})
        return
    if calls < CALLS:
        return
    alert(
        "CORE_LOGIC",
        ALARM,
        detail=f"on the last {calls} calls somebody spoke and our hearing wrote down not one word, "
        "though it stayed connected, so the agent asked if they were there and the call ended. "
        "Check Sarvam's status page and our account there, then ring one of our numbers and speak",
    )


__all__ = ["ALARM", "CALLS", "LOUD_MS", "note", "spoke_unheard", "was_heard"]
