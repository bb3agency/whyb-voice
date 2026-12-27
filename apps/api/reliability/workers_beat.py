"""Whether background work still runs, seen by a process that is not the one that runs it.

Every cron and every job but the slow ones runs in one process (`workers`), and every alarm about
work that is late is raised by that same process. When it stops, or hangs with its slots full, the
crons that would say so stop with it: no call is placed, no lead is read, no email leaves and
nobody is told. `/healthz/ready` shows it, to whoever asks.

So the outbox tick, the most frequent cron, leaves the time it last finished in Redis, and the api
reads it every minute. The tick rather than a task beside it: a process that is up and runs no
crons is the case this is for.
"""

from __future__ import annotations

import asyncio
import time
from contextlib import suppress
from datetime import UTC, datetime
from typing import Final

from apps.api.core.alerting import alert, resolve_alert
from apps.api.core.logging import LOG_TIMEZONE, get_logger
from apps.api.core.redis import get_redis
from apps.api.reliability.database_watch import database_away
from apps.api.reliability.redis_room import look_at_room

log = get_logger(__name__)

KEY: Final = "whyb:workers:last-tick"
ALARM: Final = "background_jobs_stopped"
#: Sixty missed ticks. A deploy's swap is under a minute and a full drain 45 seconds.
SILENT_AFTER_S: Final = 600.0
LOOK_EVERY_S: Final = 60.0

#: Since when Redis has not answered this process, None while it does.
_redis_away_since: float | None = None

_watcher: asyncio.Task[None] | None = None


async def note_tick() -> None:
    """Never raises: the work of the tick is done, and an unreachable Redis is not its news."""
    with suppress(Exception):
        await get_redis().set(KEY, str(int(time.time())))


async def last_tick() -> float | None:
    """Epoch seconds of the last finished tick; None when none was ever noted."""
    kept = await get_redis().get(KEY)
    return None if kept is None else float(kept)


async def look(*, since: float, stopped: bool | None) -> bool | None:
    """Whether background work has stopped, telling the operator when it has and when it is back.

    `stopped` is the last answer, None for a process that has none yet. It stands while there is
    nothing to say it by: this process looking for less than `SILENT_AFTER_S` (`since`), as a store
    that lost the note is not work that never ran, or Redis away for less than that. Away longer it
    is the answer: every job waits in Redis, so none runs. Only a tick finished lately says
    "running". The first of them a process sees closes the alarm, whoever raised it: the process
    that did may have been restarted since. That costs one statement per start, and only the process
    whose statement finds it open says it is over."""
    try:
        ticked = await last_tick()
    except Exception as exc:
        log.warning("workers_beat_unread", extra={"error": type(exc).__name__})
        return _redis_away(stopped, wrong=type(exc).__name__)
    global _redis_away_since
    _redis_away_since = None
    now = time.time()
    if ticked is not None and now - ticked < SILENT_AFTER_S:
        if stopped is not False:
            resolve_alert("WORKER_STALL", ALARM)
        return False
    if now - since < SILENT_AFTER_S:
        return stopped
    last = "none since this server started watching"
    if ticked is not None:
        last = datetime.fromtimestamp(ticked, UTC).astimezone(LOG_TIMEZONE).strftime("%d %b %H:%M")
        last = f"the last was at {last} IST"
    alert(
        "WORKER_STALL",
        ALARM,
        detail=f"no background job has run for {SILENT_AFTER_S / 60:.0f} minutes; {last}",
    )
    return True


def _redis_away(stopped: bool | None, *, wrong: str) -> bool | None:
    global _redis_away_since
    now = time.time()
    if _redis_away_since is None:
        _redis_away_since = now
    away = now - _redis_away_since
    if away < SILENT_AFTER_S:
        return stopped
    alert(
        "WORKER_STALL",
        ALARM,
        detail=f"Redis, where every job waits, has not answered for {away / 60:.0f} minutes "
        f"({wrong}), so no background job can run",
    )
    return True


async def _watch() -> None:
    since = time.time()
    stopped: bool | None = None
    nearly_full: bool | None = None
    while True:
        # No job runs without the database either: that alarm names the cause, and the workers get
        # their ten minutes anew once it answers, so one fault is one alarm.
        if await database_away():
            since = time.time()
        else:
            stopped = await look(since=since, stopped=stopped)
        nearly_full = await look_at_room(nearly_full)
        await asyncio.sleep(LOOK_EVERY_S)


def start_workers_watch() -> None:
    """Begin looking in this process. Idempotent."""
    global _watcher
    if _watcher is None or _watcher.done():
        _watcher = asyncio.get_running_loop().create_task(_watch())


async def stop_workers_watch() -> None:
    global _watcher
    if _watcher is None:
        return
    _watcher.cancel()
    with suppress(asyncio.CancelledError):
        await _watcher
    _watcher = None


__all__ = [
    "ALARM",
    "KEY",
    "LOOK_EVERY_S",
    "SILENT_AFTER_S",
    "last_tick",
    "look",
    "note_tick",
    "start_workers_watch",
    "stop_workers_watch",
]
