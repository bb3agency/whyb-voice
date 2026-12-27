"""A job that runs once a day runs late, not never, when no worker was up at its minute.

arq reckons a cron's next run from the moment its worker starts (`Worker.run_cron`), so one that
came due while a release swapped the worker, or while the worker was down, waited for the next
day: that day's summary to the owners was never sent, and a payment whose delivery never came was
credited a day later. The jobs that run every hour or oftener need none of this.

Each run of such a job is noted in Redis as it starts (`note_run`, from `settings.on_job_start`),
and `run_late_crons` queues the ones that came due without a run. It is a cron with
`run_at_startup`, so arq queues it in the same beat in which it works out every other cron's next
run: nothing falls between the two.
"""

from __future__ import annotations

import dataclasses
from datetime import datetime, timedelta
from typing import Any, Final, cast

from arq.cron import CronJob
from arq.utils import to_unix_ms

from apps.api.billing.plans import IST
from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue
from apps.api.core.redis import get_redis

log = get_logger(__name__)

#: A hash: the cron's name, and the time (epoch ms) its last run was scheduled for.
KEY: Final = "whyb:crons:last-run"
#: The field that says since when runs are noted. A run before it is not known to be missing, so
#: a first start or an emptied Redis runs nothing twice.
SINCE: Final = "since"
#: How late a run may still be made. Every one of these jobs reads the day it reports on from the
#: clock, so a late run must stay on its own IST day (`tests/late_crons_test.py`).
LATE_BY_MOST: Final = timedelta(hours=2)
#: The minutes it looks at, beside every worker start.
LOOK_MINUTES: Final = {24, 54}

#: The crons set to certain hours, by arq's job name. Filled by `settings` once all are declared.
AT_AN_HOUR: dict[str, CronJob] = {}


def last_due(job: CronJob, now: datetime) -> datetime | None:
    """The latest moment `job` was due within `LATE_BY_MOST` before `now`."""
    clock = dataclasses.replace(job)
    clock.calculate_next(now - LATE_BY_MOST)
    due = None
    while clock.next_run is not None and clock.next_run <= now:
        due = clock.next_run
        clock.calculate_next(due)
    return due


async def note_run(job_id: str | None) -> None:
    """Note a cron's run by its arq id (`<name>:<epoch ms>`). Never raises: the job matters more
    than the note, and without one it runs at most once more."""
    name, _, at = (job_id or "").rpartition(":")
    if name not in AT_AN_HOUR:
        return
    try:
        await cast("Any", get_redis().hset(KEY, name, at))
    except Exception as exc:
        log.warning("cron_run_not_noted", extra={"job": name, "error": type(exc).__name__})


async def run_late_crons(ctx: dict[str, Any]) -> str:
    """Queue every cron of `AT_AN_HOUR` whose last run never began, under the id arq gives that
    run, so one already waiting or running is not queued twice."""
    del ctx
    now = datetime.now(IST)
    redis = get_redis()
    await cast("Any", redis.hsetnx(KEY, SINCE, str(to_unix_ms(now))))
    noted: dict[str, str] = await cast("Any", redis.hgetall(KEY))
    late: list[str] = []
    for name, job in AT_AN_HOUR.items():
        due = last_due(job, now)
        if due is None:
            continue
        at = to_unix_ms(due)
        if at <= max(int(noted[SINCE]), int(noted.get(name, 0))):
            continue
        if await enqueue(name, job_id=f"{name}:{at}") is not None:
            late.append(name)
    if late:
        log.info("crons_run_late", extra={"jobs": ", ".join(late)})
    return f"late={len(late)}"


__all__ = [
    "AT_AN_HOUR",
    "KEY",
    "LATE_BY_MOST",
    "LOOK_MINUTES",
    "SINCE",
    "last_due",
    "note_run",
    "run_late_crons",
]
