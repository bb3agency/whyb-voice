"""A message written to the outbox is published at once, not on the next ten-second tick."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Iterator
from contextlib import suppress
from typing import Any

import pytest
from apps.api.core.queue import redis_settings
from apps.api.core.redis import get_redis
from apps.api.db.session import untenanted_session
from apps.api.reliability import outbox_wake
from apps.api.reliability.service import enqueue_outbox, enqueue_outbox_once
from apps.workers.dispatcher import REGISTERED_JOBS, dispatch_outbox
from apps.workers.settings import FUNCTIONS
from arq import func
from arq.worker import Worker
from sqlalchemy import text

JOB = "deliver_outbound_webhook"
_WAKE_KEYS = [f"arq:{kind}:{outbox_wake.WAKE_JOB_ID}" for kind in ("job", "in-progress", "retry")]


@pytest.fixture
def wakes(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[tuple[str, str | None]]]:
    seen: list[tuple[str, str | None]] = []

    async def _record(job: str, *_args: object, job_id: str | None = None) -> str | None:
        seen.append((job, job_id))
        return job_id

    monkeypatch.setattr(outbox_wake, "enqueue", _record)
    outbox_wake.install_outbox_wake()
    yield seen
    outbox_wake.remove_outbox_wake()


async def _settled() -> None:
    while outbox_wake._in_flight:
        await asyncio.gather(*list(outbox_wake._in_flight))


async def _forget(message_id: uuid.UUID | None) -> None:
    async with untenanted_session() as session:
        await session.execute(
            text("DELETE FROM outbox_messages WHERE id = :id"), {"id": message_id}
        )


def test_the_wake_names_the_registered_dispatcher() -> None:
    """Under a name no worker runs, every wake would be an alarm and nothing would leave sooner.
    A kept result would refuse the next wake for as long as it is kept."""
    job = next(fn for fn in FUNCTIONS if getattr(fn, "name", "") == outbox_wake.DISPATCH_JOB)
    assert job.keep_result_s == 0


async def test_a_real_worker_publishes_at_the_commit_and_again_at_the_next() -> None:
    """No tick runs here. The second message is the one a held job id would have refused."""
    ran = {1: asyncio.Event(), 2: asyncio.Event()}
    # The oldest go first, and other tests leave thousands here that nobody runs.
    async with untenanted_session() as session:
        await session.execute(text("DELETE FROM outbox_messages WHERE status = 'pending'"))

    async def wake_probe(_ctx: dict[str, Any], payload: dict[str, int]) -> None:
        ran[payload["n"]].set()

    await get_redis().delete(*_WAKE_KEYS)
    worker = Worker(
        functions=[
            func(dispatch_outbox, name=outbox_wake.DISPATCH_JOB, keep_result=0),
            func(wake_probe, name="wake_probe", keep_result=0),
        ],
        redis_settings=redis_settings(),
        handle_signals=False,
        poll_delay=0.05,
        ctx={REGISTERED_JOBS: frozenset({"wake_probe"})},
    )
    running = asyncio.create_task(worker.async_run())
    outbox_wake.install_outbox_wake()
    try:
        for n in (1, 2):
            async with untenanted_session() as session:
                message_id = await enqueue_outbox(session, job="wake_probe", payload={"n": n})
            async with asyncio.timeout(60):
                await ran[n].wait()
            await _forget(message_id)
    finally:
        outbox_wake.remove_outbox_wake()
        running.cancel()
        with suppress(asyncio.CancelledError):
            await running
        await worker.close()


async def test_a_committed_message_queues_one_dispatch(
    wakes: list[tuple[str, str | None]],
) -> None:
    async with untenanted_session() as session:
        first = await enqueue_outbox(session, job=JOB, payload={"n": 1})
        second = await enqueue_outbox_once(
            session, job=JOB, payload={"n": 2}, dedupe_key=f"wake:{uuid.uuid4()}"
        )
        assert wakes == [], "before the commit there is nothing to read"
    await _settled()
    assert wakes == [(outbox_wake.DISPATCH_JOB, outbox_wake.WAKE_JOB_ID)]
    for message_id in (first, second):
        await _forget(message_id)


async def test_nothing_written_and_nothing_kept_wake_nobody(
    wakes: list[tuple[str, str | None]],
) -> None:
    async with untenanted_session() as session:
        await session.execute(text("SELECT 1"))
    with pytest.raises(RuntimeError):
        async with untenanted_session() as session:
            await enqueue_outbox(session, job=JOB, payload={})
            raise RuntimeError("the work behind it failed")
    key = f"wake:{uuid.uuid4()}"
    async with untenanted_session() as session:
        message_id = await enqueue_outbox_once(session, job=JOB, payload={}, dedupe_key=key)
    await _settled()
    wakes.clear()
    async with untenanted_session() as session:
        assert await enqueue_outbox_once(session, job=JOB, payload={}, dedupe_key=key) is None
    await _settled()
    assert wakes == []
    await _forget(message_id)


async def test_a_queue_that_is_down_costs_the_writer_nothing(
    wakes: list[tuple[str, str | None]], monkeypatch: pytest.MonkeyPatch
) -> None:
    async def _down(*_args: object, **_kwargs: object) -> str | None:
        raise ConnectionError("no queue")

    monkeypatch.setattr(outbox_wake, "enqueue", _down)
    async with untenanted_session() as session:
        message_id = await enqueue_outbox(session, job=JOB, payload={})
    await _settled()
    async with untenanted_session() as session:
        status = await session.scalar(
            text("SELECT status FROM outbox_messages WHERE id = :id"), {"id": message_id}
        )
    assert status == "pending", "the tick publishes it"
    await _forget(message_id)
