"""A once-a-day job that came due while no worker was up runs when one is back, once."""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import datetime, timedelta
from typing import Any

import pytest
from apps.api.billing.plans import IST
from apps.api.core.queue import redis_settings
from apps.api.core.redis import get_redis
from apps.workers import late_crons
from apps.workers.settings import CRON_JOBS, on_job_end, on_job_start
from arq import cron
from arq.cron import CronJob
from arq.utils import to_unix_ms
from arq.worker import Worker

_QUEUE = "whyb-test:late-crons"
_NAME = "cron:once_a_day_for_a_test"


@pytest.fixture(autouse=True)
async def _own_notes(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[None]:
    monkeypatch.setattr(late_crons, "KEY", "whyb-test:crons:last-run")
    monkeypatch.setattr("apps.api.core.queue.queue_for", lambda job: _QUEUE)

    async def _clear() -> None:
        redis = get_redis()
        await redis.delete(late_crons.KEY, _QUEUE)
        for kind in ("job", "in-progress", "retry", "result"):
            async for key in redis.scan_iter(match=f"arq:{kind}:{_NAME}:*"):
                await redis.delete(key)

    await _clear()
    yield
    await _clear()


def _due(ago: timedelta, ran: list[str]) -> CronJob:
    """A job due once a day, last `ago` before now."""

    async def once_a_day_for_a_test(ctx: dict[str, Any]) -> None:
        ran.append(ctx["job_id"])

    at = datetime.now(IST) - ago
    return cron(once_a_day_for_a_test, hour=at.hour, minute=at.minute, second=at.second)


async def _watching_since(ago: timedelta) -> None:
    since = to_unix_ms(datetime.now(IST) - ago)
    await get_redis().hset(late_crons.KEY, late_crons.SINCE, since)  # type: ignore[misc]


async def _a_worker_starts(job: CronJob, monkeypatch: pytest.MonkeyPatch) -> None:
    """A real worker, as a release starts one, until its queue is empty."""
    monkeypatch.setattr(late_crons, "AT_AN_HOUR", {job.name: job})
    job.next_run = None
    looks = cron(late_crons.run_late_crons, minute=late_crons.LOOK_MINUTES, run_at_startup=True)
    worker = Worker(
        functions=[],
        cron_jobs=[looks, job],
        queue_name=_QUEUE,
        redis_settings=redis_settings(),
        on_job_start=on_job_start,
        on_job_end=on_job_end,
        burst=True,
        poll_delay=0.05,
        timezone=IST,
        handle_signals=False,
    )
    # A burst ends at an empty queue, and what the first beat queues waits for the next one.
    await worker.async_run()
    await worker.async_run()
    await worker.close()


async def test_a_job_due_while_no_worker_was_up_runs_at_the_next_start_and_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ran: list[str] = []
    job = _due(timedelta(minutes=5), ran)
    await _watching_since(timedelta(days=3))

    await _a_worker_starts(job, monkeypatch)
    assert len(ran) == 1

    await _a_worker_starts(job, monkeypatch)
    assert len(ran) == 1, "a second start ran the same day's job again"


async def test_a_job_that_ran_at_its_minute_is_left_alone(monkeypatch: pytest.MonkeyPatch) -> None:
    ran: list[str] = []
    job = _due(timedelta(minutes=5), ran)
    await _watching_since(timedelta(days=3))
    monkeypatch.setattr(late_crons, "AT_AN_HOUR", {job.name: job})
    due = late_crons.last_due(job, datetime.now(IST))
    assert due is not None
    await late_crons.note_run(f"{job.name}:{to_unix_ms(due)}")

    await _a_worker_starts(job, monkeypatch)
    assert ran == []


async def test_nothing_runs_on_a_first_start_or_after_redis_was_emptied(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ran: list[str] = []
    await _a_worker_starts(_due(timedelta(minutes=5), ran), monkeypatch)
    assert ran == []


async def test_a_day_too_late_is_left_for_the_next_day(monkeypatch: pytest.MonkeyPatch) -> None:
    ran: list[str] = []
    await _watching_since(timedelta(days=3))
    await _a_worker_starts(_due(timedelta(hours=3), ran), monkeypatch)
    assert ran == []


def test_every_job_set_to_an_hour_is_watched_and_a_late_run_stays_on_its_day() -> None:
    """The jobs read the day they report on from the clock, so a run past midnight IST would tell
    the owners about the wrong one."""
    at_an_hour = {job.name: job for job in CRON_JOBS if job.hour is not None}
    assert at_an_hour and set(late_crons.AT_AN_HOUR) == set(at_an_hour)
    for name, job in at_an_hour.items():
        hours = {job.hour} if isinstance(job.hour, int) else set(job.hour or ())
        minutes = {job.minute} if isinstance(job.minute, int) else set(job.minute or ())
        latest = timedelta(hours=max(hours), minutes=max(minutes)) + late_crons.LATE_BY_MOST
        assert latest < timedelta(days=1), name
