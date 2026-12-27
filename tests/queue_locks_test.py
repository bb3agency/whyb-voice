"""A job a stopped or killed worker still held runs when the next worker starts, and readiness
counts only jobs that wait."""

from __future__ import annotations

import asyncio
import signal
import sys
import time
import uuid
from collections.abc import AsyncIterator
from contextlib import suppress
from pathlib import Path
from typing import Any

import pytest
from apps.api.core import health
from apps.api.core.queue import BULK_QUEUE, DEFAULT_QUEUE, enqueue, get_queue, redis_settings
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.workers import queue_locks
from apps.workers import settings as worker_settings
from apps.workers.campaign_dispatch import TICK_LEASE_KEY
from arq import func
from arq.worker import Worker
from redis.asyncio import Redis
from redis.asyncio.client import Pipeline

JOB = "lock_probe"
ROOT = Path(__file__).resolve().parents[1]


def _lock(job_id: str) -> str:
    return f"arq:in-progress:{job_id}"


async def _clear() -> None:
    keys = [DEFAULT_QUEUE, BULK_QUEUE]
    for kind in ("job", "in-progress", "retry", "result"):
        keys += [key async for key in get_redis().scan_iter(match=f"arq:{kind}:*")]
    await get_redis().delete(*keys)


@pytest.fixture(autouse=True)
async def _clean_queues() -> AsyncIterator[None]:
    await _clear()
    yield
    await queue_locks.leave_queue()
    await _clear()


def _worker(ran: asyncio.Event) -> Worker:
    async def probe(_ctx: dict[str, Any]) -> None:
        ran.set()

    async def up(_ctx: dict[str, Any]) -> None:
        await queue_locks.take_queue(DEFAULT_QUEUE)

    async def down(_ctx: dict[str, Any]) -> None:
        await queue_locks.leave_queue()

    return Worker(
        functions=[func(probe, name=JOB, keep_result=0)],
        redis_settings=redis_settings(),
        on_startup=up,
        on_shutdown=down,
        handle_signals=False,
        job_completion_wait=45,
        poll_delay=0.05,
    )


async def _held(queue: str, job_id: str) -> None:
    """`job_id` queued, due and locked by a worker that is gone."""
    now = int(time.time() * 1000)
    await get_redis().zadd(queue, {job_id: now - 1000})
    await get_redis().set(_lock(job_id), "1", px=310_000)


async def test_a_worker_stopped_as_it_locks_a_job_leaves_it_free(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The stop comes while Redis is answering the lock: arq counts no job as running, does not
    wait, and the job it locked is never started."""
    job_id = f"probe:{uuid.uuid4()}"
    ran = asyncio.Event()
    stopped = _worker(ran)
    execute = Pipeline.execute

    async def stop_before_the_answer(self: Any, *args: Any, **kwargs: Any) -> Any:
        answer = await execute(self, *args, **kwargs)
        if stopped.allow_pick_jobs and await get_redis().exists(_lock(job_id)):
            stopped.handle_sig_wait_for_completion(signal.SIGTERM)
            await asyncio.sleep(30)
        return answer

    await enqueue(JOB, job_id=job_id)
    monkeypatch.setattr(Pipeline, "execute", stop_before_the_answer)
    async with asyncio.timeout(30):
        with suppress(asyncio.CancelledError):
            await stopped.async_run()
    monkeypatch.undo()
    assert not stopped.tasks and not ran.is_set()
    assert await get_redis().exists(_lock(job_id)), "the stop did not come while it was locking"
    await stopped.close()
    assert not await get_redis().exists(_lock(job_id))
    assert await get_redis().zscore(DEFAULT_QUEUE, job_id) is not None, "it is still to be run"


async def test_a_killed_workers_job_runs_when_the_next_starts() -> None:
    job_id = f"probe:{uuid.uuid4()}"
    await enqueue(JOB, job_id=job_id)
    killed = await asyncio.create_subprocess_exec(
        sys.executable,
        "-c",
        "import asyncio\n"
        "from arq import func\n"
        "from arq.worker import Worker\n"
        "from apps.api.core.queue import DEFAULT_QUEUE, redis_settings\n"
        "from apps.workers.queue_locks import take_queue\n"
        "async def probe(ctx): await asyncio.sleep(600)\n"
        "async def up(ctx): await take_queue(DEFAULT_QUEUE)\n"
        "async def main():\n"
        f"    await Worker([func(probe, name={JOB!r})], redis_settings=redis_settings(),\n"
        "        on_startup=up, handle_signals=False).async_run()\n"
        "asyncio.run(main())\n",
        cwd=ROOT,
    )
    try:
        async with asyncio.timeout(60):
            while not await get_redis().exists(_lock(job_id)):  # noqa: ASYNC110 - another process
                await asyncio.sleep(0.05)
    finally:
        killed.kill()
        await killed.wait()
    assert await get_redis().exists(_lock(job_id))

    ran = asyncio.Event()
    after = _worker(ran)
    running = asyncio.create_task(after.async_run())
    try:
        async with asyncio.timeout(60):
            await ran.wait()
            await asyncio.gather(*after.tasks.values())
    finally:
        running.cancel()
        with suppress(asyncio.CancelledError):
            await running
        await after.close()


async def test_a_job_another_live_worker_runs_stays_its_own() -> None:
    job_id = f"probe:{uuid.uuid4()}"
    await _held(DEFAULT_QUEUE, job_id)
    other = Redis.from_url(
        get_settings().redis_url,
        client_name=queue_locks.WORKER_NAME_PREFIX + DEFAULT_QUEUE,
        single_connection_client=True,
    )
    await other.ping()
    try:
        await queue_locks.take_queue(DEFAULT_QUEUE)
        assert await get_redis().exists(_lock(job_id))
    finally:
        await other.aclose()
    await queue_locks.take_queue(DEFAULT_QUEUE)
    assert not await get_redis().exists(_lock(job_id))


@pytest.mark.parametrize(
    ("start", "own", "others"),
    [("startup", DEFAULT_QUEUE, BULK_QUEUE), ("bulk_startup", BULK_QUEUE, DEFAULT_QUEUE)],
)
async def test_each_worker_frees_its_own_queue_as_it_starts(
    monkeypatch: pytest.MonkeyPatch, start: str, own: str, others: str
) -> None:
    async def booted(_service: str) -> str:
        return "local"

    async def nothing() -> None:
        return None

    monkeypatch.setattr(worker_settings, "_boot", booted)
    monkeypatch.setattr(worker_settings, "apply_platform_prompt_on_start", nothing)
    monkeypatch.setattr(worker_settings, "queue_upgrade_on_start", nothing)
    mine, theirs = f"mine:{uuid.uuid4()}", f"theirs:{uuid.uuid4()}"
    await _held(own, mine)
    await _held(others, theirs)
    # The killed worker was also in the middle of a dispatch pass, which runs alone.
    await get_redis().set(TICK_LEASE_KEY, "gone", px=330_000)
    ctx: dict[str, Any] = {"redis": await get_queue()}
    await getattr(worker_settings, start)(ctx)
    try:
        assert not await get_redis().exists(_lock(mine))
        assert await get_redis().exists(_lock(theirs))
        assert bool(await get_redis().exists(TICK_LEASE_KEY)) is (own == BULK_QUEUE)
    finally:
        await get_redis().delete(TICK_LEASE_KEY)
        await getattr(worker_settings, start.replace("startup", "shutdown"))(ctx)


async def test_a_worker_starts_without_redis_answering(monkeypatch: pytest.MonkeyPatch) -> None:
    async def refused(_connection: Redis, _queue: str) -> int:
        raise ConnectionError

    monkeypatch.setattr(queue_locks, "_free", refused)
    await queue_locks.take_queue(DEFAULT_QUEUE)
    await queue_locks.leave_queue()


async def test_readiness_counts_a_job_that_waits_and_not_one_that_runs() -> None:
    now = time.time()
    running, waiting = f"running:{uuid.uuid4()}", f"waiting:{uuid.uuid4()}"
    await get_redis().zadd(
        DEFAULT_QUEUE, {running: int((now - 240) * 1000), waiting: int((now - 5) * 1000)}
    )
    await get_redis().set(_lock(running), "1", px=310_000)
    stats = await health._queue_stats()
    depth, oldest = stats["default"]
    assert depth == 2 and oldest is not None and oldest < health.QUEUE_STALE_AFTER_S
    assert health._stale_queues(stats) == []

    await get_redis().delete(_lock(running))
    assert health._stale_queues(await health._queue_stats()) == ["default"]
