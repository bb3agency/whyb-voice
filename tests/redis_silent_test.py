"""A Redis that takes the connection and never answers: a page waits for it once, not per question,
and a job handed to it is refused in time."""

from __future__ import annotations

import asyncio
from collections.abc import AsyncIterator

import pytest
from apps.api.core import queue, redis
from apps.api.core.settings import get_settings
from apps.api.ops import outbox_view
from apps.workers import job_failure
from apps.workers.late_crons import run_late_crons
from arq import Retry
from redis.exceptions import TimeoutError as RedisSilent

PEOPLE, QUESTIONS = 6, 4


class _Server:
    """Redis' protocol, as far as PONG. Silent until told otherwise."""

    def __init__(self) -> None:
        self.answers = False
        self.asked = 0

    async def serve(self, reader: asyncio.StreamReader, writer: asyncio.StreamWriter) -> None:
        try:
            while said := await reader.read(4096):
                self.asked += 1
                if self.answers:
                    writer.write(b"+PONG\r\n" * said.count(b"*"))
                    await writer.drain()
        except ConnectionError:
            pass
        finally:
            writer.close()


@pytest.fixture
async def silent() -> AsyncIterator[_Server]:
    server = _Server()
    listening = await asyncio.start_server(server.serve, "127.0.0.1", 0)
    port = listening.sockets[0].getsockname()[1]
    await redis.close_redis()
    await queue.close_queue()
    # Put back here and not by the shared `monkeypatch`: other fixtures ask Redis as they end, and
    # would leave a client of this server behind for the next test.
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(get_settings(), "redis_url", f"redis://127.0.0.1:{port}/0")
        yield server
    await redis.close_redis()
    await queue.close_queue()
    listening.close()


async def _a_page() -> int:
    """How many of its questions had no answer."""
    unanswered = 0
    for _question in range(QUESTIONS):
        try:
            await redis.get_redis().get("x")
        except RedisSilent:
            unanswered += 1
    return unanswered


async def test_people_wait_for_a_silent_store_together_and_once(silent: _Server) -> None:
    """Six people, four questions each, two seconds a question: it was 48 seconds, in one queue."""
    pages = await asyncio.wait_for(asyncio.gather(*(_a_page() for _ in range(PEOPLE))), 15)
    assert pages == [QUESTIONS] * PEOPLE

    silent.answers = True
    async with asyncio.timeout(30):
        while True:
            try:
                assert await redis.get_redis().ping()
                break
            except RedisSilent:
                await asyncio.sleep(0.1)
    # From the first answer on, everybody is served.
    assert all(await asyncio.gather(*(redis.get_redis().ping() for _ in range(PEOPLE))))


async def test_a_job_is_refused_in_time_and_as_an_outage(silent: _Server) -> None:
    """An endless wait here held a database connection and its locks."""
    asked = asyncio.create_task(queue.enqueue("anything", {}))
    await asyncio.wait({asked}, timeout=12)
    if not asked.done():
        asked.cancel()
        pytest.fail("still waiting")
    assert isinstance(asked.exception(), OSError)


async def test_a_job_that_could_not_ask_is_tried_again_without_an_alarm(
    silent: _Server, monkeypatch: pytest.MonkeyPatch
) -> None:
    """31 Dec 2026: a release's first look for missed daily jobs was refused in 0.01 s, was not run
    again, and was mailed as a job killed at its time limit."""
    alarms: list[str] = []
    monkeypatch.setattr(job_failure, "alert", lambda _stage, code, **_kw: alarms.append(code))
    look = job_failure.alert_unreported_failure(run_late_crons)
    # The first finds the silence out, the second is refused because of it.
    for _ in range(2):
        with pytest.raises(Retry) as again:
            await look({"job_try": 1})
        assert again.value.defer_score
    assert alarms == []
    with pytest.raises(redis.RedisNotAskedError):
        await look({"job_try": queue.WORKER_MAX_TRIES})
    assert alarms == [job_failure.ALARM_CODE]


async def test_the_page_with_the_halt_switch_opens_all_the_same(silent: _Server) -> None:
    asked = asyncio.create_task(outbox_view._bulk_jobs_held())
    await asyncio.wait({asked}, timeout=12)
    if not asked.done():
        asked.cancel()
        pytest.fail("still waiting")
    assert asked.result() == sorted(queue.BULK_JOBS)
