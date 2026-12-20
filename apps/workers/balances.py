"""The two watches behind the balances page (D-1168).

`watch_refusals`, every minute: while a service refuses us it is asked again, and the first real
answer lets calls start by themselves. With nothing refusing and calls seen to work it reads Redis
and stops. A service no call needs is asked once an hour at most.

`work_out_balances`, once an hour: what is left at every service, judged against the levels, with
the warnings that owes (`ops/service_changes.settle`).
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Final

from apps.api.core.logging import get_logger
from apps.api.engine.outage import hold_now
from apps.api.ops import service_ask
from apps.api.ops.balance_registry import services
from apps.api.ops.balance_watch import work_out
from apps.api.ops.service_changes import refused_now
from apps.api.ops.service_hold import ask_now, calls_wait_for, unproven
from apps.api.reliability.service_refusals import keep_refusing

log = get_logger(__name__)

REFUSAL_SECOND: Final = 25
BALANCES_MINUTE: Final = 21
#: One no call needs: what stands in for it is heard meanwhile, so it waits for the next hour.
_NOT_NEEDED_EVERY: Final = timedelta(hours=1)


async def watch_refusals(ctx: dict[str, Any]) -> str:
    del ctx
    refused = await refused_now()
    # Redis may have lost its copy, and every dial goes by it.
    await keep_refusing({key: why for key, (why, _) in refused.items()})
    holding = await calls_wait_for()
    now, asked = datetime.now(UTC), 0
    for key, (_, since) in refused.items():
        minutes_in = int((now - since).total_seconds() // 60)
        due = key in holding or minutes_in % int(_NOT_NEEDED_EVERY.total_seconds() // 60) == 0
        if service_ask.can_ask(key) and due:
            asked += 1
            if await ask_now(key) == "works":
                await work_out(services()[key])
    for key in await unproven():
        if key not in refused:
            asked += 1
            await ask_now(key)
    if await calls_wait_for():
        await hold_now()
    return f"refusing={len(refused)} asked={asked}"


async def work_out_balances(ctx: dict[str, Any]) -> str:
    del ctx
    states: dict[str, int] = {}
    for key, service in services().items():
        try:
            state = await work_out(service)
        except Exception as exc:
            # One service that cannot be worked out leaves the others judged.
            log.error("balance_not_worked_out", extra={"service": key, "error": type(exc).__name__})
            state = "failed"
        states[state] = states.get(state, 0) + 1
    return " ".join(f"{state}={count}" for state, count in sorted(states.items()))


__all__ = [
    "BALANCES_MINUTE",
    "REFUSAL_SECOND",
    "watch_refusals",
    "work_out_balances",
]
