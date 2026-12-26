"""A line freed: place the next call now, instead of at the next tick (D-1210).

The pass is the tick's own (`campaign_dispatch._run_tick`), under the tick's own lease, so every
check a dial meets is met here and two passes never spend the same lines. Which client the freed
line goes to is the sharing rule's answer, which need not be the client whose call ended.
"""

from __future__ import annotations

import time
from typing import Any

from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.engine.line_events import REFILL_JOB, ask_for_refill
from apps.workers import campaign_dispatch

log = get_logger(__name__)


async def refill_call_lines(ctx: dict[str, Any]) -> str:
    del ctx
    began = time.perf_counter()
    # Said before the lease is asked for: a pass that is about to end either sees this, or has
    # already let the lease go for this one to take.
    await campaign_dispatch.want_another_pass()
    async with campaign_dispatch._tick_lease(kind="refill") as held:
        if not held:
            return "another_pass_will"
        await campaign_dispatch.pass_begins()
        outcome = await campaign_dispatch._run_tick()
    if await campaign_dispatch.another_pass_wanted():
        await ask_for_refill()
    elapsed = time.perf_counter() - began
    if elapsed > campaign_dispatch.TICK_INTERVAL_S:
        alert(
            "WORKER_STALL",
            "dispatch_tick_overrun",
            detail=f"placing calls on freed lines took {elapsed:.1f}s, the tick's interval is "
            f"{campaign_dispatch.TICK_INTERVAL_S}s",
        )
    return outcome


assert refill_call_lines.__name__ == REFILL_JOB

__all__ = ["refill_call_lines"]
