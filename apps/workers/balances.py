"""The two watches behind the balances page (D-1168).

`watch_refusals`, every minute: while a service refuses us it is asked again, and the first real
answer lets calls start by themselves. With nothing refusing and calls seen to work it reads Redis
and stops. A service no call needs is asked once an hour at most.

`work_out_balances`, every ten minutes: the services that are due are read or estimated and judged
against the levels, with the warnings that owes (`ops/service_changes.settle`). One that is low is
due every time, one that is fine once an hour, and a date four times a day (`balance_watch.is_due`).

`look_at_service` and `take_service_word` do the same for one service at once, when something was
refused or the service sent word.
"""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from sqlalchemy import select

from apps.api.core.alerting import alert, resolve_alert
from apps.api.core.logging import get_logger
from apps.api.db.session import untenanted_session
from apps.api.engine.outage import hold_now
from apps.api.ops import service_ask
from apps.api.ops.balance_models import OutsideServiceState
from apps.api.ops.balance_registry import services
from apps.api.ops.balance_watch import is_due, work_out
from apps.api.ops.service_changes import needed_now, refused_now
from apps.api.ops.service_hold import ask_now, calls_wait_for, unproven
from apps.api.ops.service_told import told_from
from apps.api.reliability.service import mark_inbox_processed
from apps.api.reliability.service_refusals import keep_refusing, silent_since, take_doubts

log = get_logger(__name__)

REFUSAL_SECOND: Final = 25
BALANCES_MINUTES: Final = set(range(1, 60, 10))
_SILENT_FOR_S: Final = 24 * 3600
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
    for key in await take_doubts():
        if key in services():
            asked += 1
            await look_at_service({}, {"service": key})
    for key in await unproven():
        if key not in refused:
            asked += 1
            await ask_now(key)
    if await calls_wait_for():
        await hold_now()
    return f"refusing={len(refused)} asked={asked}"


async def _states() -> dict[str, OutsideServiceState]:
    async with untenanted_session() as session:
        rows = (await session.execute(select(OutsideServiceState))).scalars().all()
        session.expunge_all()
    return {row.service_key: row for row in rows}


async def work_out_balances(ctx: dict[str, Any]) -> str:
    del ctx
    now, held = datetime.now(UTC), await _states()
    states: dict[str, int] = {}
    for key, service in services().items():
        if not is_due(service, held.get(key), now):
            continue
        try:
            state = await work_out(service)
        except Exception as exc:
            # One service that cannot be worked out leaves the others judged.
            log.error("balance_not_worked_out", extra={"service": key, "error": type(exc).__name__})
            state = "failed"
        states[state] = states.get(state, 0) + 1
    await _alarm_on_silence(now)
    return " ".join(f"{state}={count}" for state, count in sorted(states.items())) or "none due"


async def _alarm_on_silence(now: datetime) -> None:
    """A service every call needs that has been asked for a day and has said nothing of use: calls
    may be failing, or it cannot be reached, and neither would show as out of credit."""
    silent, needed = await silent_since(), needed_now()
    for key in (key for key in services() if service_ask.can_ask(key)):
        since = silent.get(key)
        if key in needed and since is not None and now.timestamp() - since >= _SILENT_FOR_S:
            alert(
                "CORE_LOGIC",
                "service_not_answering",
                detail=f"{services()[key].name} has not answered our small check for a day, so we "
                "cannot say whether it would serve a call. Open the balances page and press "
                "Check now; if that fails too, look at its status page and our network.",
                episode=f"service:{key}",
                service=key,
            )
        else:
            resolve_alert("CORE_LOGIC", "service_not_answering", episode=f"service:{key}")


async def look_at_service(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Something was refused in a way that may be about our account there: find out now."""
    del ctx
    service = services().get(str(payload.get("service")))
    if service is None:
        return "unknown"
    if service_ask.can_ask(service.key):
        await ask_now(service.key)
    return await work_out(service)


async def take_service_word(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """A message from the service itself (`ops/service_hook_routes`). Run twice it changes nothing
    the second time: the state is already so."""
    del ctx
    told = told_from(payload.get("told"))
    service = services().get(told.service) if told is not None else None
    state = "malformed"
    if told is not None and service is not None:
        state = await work_out(service, told=told)
    if payload.get("inbox_id"):
        async with untenanted_session() as session:
            await mark_inbox_processed(session, row_id=UUID(str(payload["inbox_id"])))
    return state


__all__ = [
    "BALANCES_MINUTES",
    "REFUSAL_SECOND",
    "look_at_service",
    "take_service_word",
    "watch_refusals",
    "work_out_balances",
]
