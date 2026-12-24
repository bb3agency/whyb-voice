"""Start a copy of our call loop for a call about to need one (`engine/loop_wake`).

Enqueued when a full number is typed into a test-call form, so that the wait is spent on typing and
not on the line, and while a caller's phone is ringing (`apps/voice-runtime`). Nothing is kept
running for it: unused, the copy ends by itself in five minutes.
"""

from __future__ import annotations

from typing import Any

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.engine.loop_wake import before_an_answer, wake_for_somebody
from apps.api.reliability.loop_reading import kept_reading, place_for

log = get_logger(__name__)


async def wake_call_loop(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Never retried: by then the call has been made or answered. `callers`: how many people are
    being rung or ringing in now, when it is for one of them."""
    del ctx
    cfg = get_settings()
    callers = int(payload.get("callers") or 0)
    # A caller is held also where Pipecat Cloud only stands in for our own server.
    reading = await kept_reading() if callers else None
    if place_for(cfg, reading) != "pipecat_cloud":
        return "own_server"
    try:
        if callers:
            return await before_an_answer(cfg, callers)
        return await wake_for_somebody(cfg)
    except ProblemError as exc:
        log.warning("call_loop_not_woken", extra={"code": exc.code})
        return "not_set_up"


__all__ = ["wake_call_loop"]
