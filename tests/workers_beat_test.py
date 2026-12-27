"""Background work that stops is told by the api, the one process that is still running."""

from __future__ import annotations

import time
from collections.abc import AsyncIterator, Iterator
from typing import Any

import pytest
from apps.api.core import alerting, transport
from apps.api.core.queue import DEFAULT_QUEUE
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.reliability import workers_beat
from apps.workers import dispatcher
from redis.exceptions import ConnectionError as RedisDown
from sqlalchemy import text

_OVER = f"over: {workers_beat.ALARM}"


@pytest.fixture(autouse=True)
async def _no_note() -> AsyncIterator[None]:
    await get_redis().delete(workers_beat.KEY)
    yield
    await get_redis().delete(workers_beat.KEY)


@pytest.fixture
def told(monkeypatch: pytest.MonkeyPatch) -> Iterator[list[str]]:
    said: list[str] = []
    monkeypatch.setattr(
        workers_beat, "alert", lambda stage, code, **kw: said.append(f"{code}: {kw['detail']}")
    )
    monkeypatch.setattr(
        workers_beat, "resolve_alert", lambda stage, code: said.append(f"over: {code}")
    )
    yield said


async def _noted(seconds_ago: float) -> None:
    await get_redis().set(workers_beat.KEY, str(int(time.time() - seconds_ago)))


async def test_every_outbox_tick_notes_that_it_finished() -> None:
    assert await workers_beat.last_tick() is None
    await dispatcher.dispatch_outbox({})
    ticked = await workers_beat.last_tick()
    assert ticked is not None and time.time() - ticked < 60


async def test_a_stopped_worker_is_told_and_its_return_too(told: list[str]) -> None:
    long_ago = time.time() - 86_400
    await _noted(60)
    assert await workers_beat.look(since=long_ago, stopped=False) is False
    assert told == []

    await _noted(workers_beat.SILENT_AFTER_S + 60)
    assert await workers_beat.look(since=long_ago, stopped=False) is True
    assert len(told) == 1 and told[0].startswith(f"{workers_beat.ALARM}: ")
    assert "IST" in told[0]

    await _noted(0)
    assert await workers_beat.look(since=long_ago, stopped=True) is False
    assert await workers_beat.look(since=long_ago, stopped=False) is False
    assert told[1:] == [_OVER]


async def test_an_api_started_while_the_worker_is_down_never_calls_it_back(
    told: list[str],
) -> None:
    """Its ten minutes of patience are not news of the worker, whatever the note says."""
    await _noted(workers_beat.SILENT_AFTER_S + 60)
    assert await workers_beat.look(since=time.time(), stopped=None) is None
    assert await workers_beat.look(since=time.time(), stopped=True) is True
    await get_redis().delete(workers_beat.KEY)
    assert await workers_beat.look(since=time.time(), stopped=None) is None
    assert told == []

    long_ago = time.time() - workers_beat.SILENT_AFTER_S - 1
    assert await workers_beat.look(since=long_ago, stopped=None) is True
    assert "none since" in told[0]


async def test_the_first_fresh_tick_a_new_process_sees_closes_the_alarm_once(
    told: list[str],
) -> None:
    await _noted(0)
    state = await workers_beat.look(since=time.time(), stopped=None)
    assert state is False and told == [_OVER]
    assert await workers_beat.look(since=time.time(), stopped=state) is False
    assert told == [_OVER]


async def test_an_unreachable_store_says_nothing_about_the_workers(
    told: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    class Down:
        async def get(self, _key: str) -> Any:
            raise RedisDown("away")

        async def set(self, _key: str, _value: str) -> Any:
            raise RedisDown("away")

    monkeypatch.setattr(workers_beat, "get_redis", Down)
    for before in (True, False, None):
        assert await workers_beat.look(since=0.0, stopped=before) is before
    await workers_beat.note_tick()
    assert told == []


class _Mailbox:
    name = "recorded"

    def __init__(self) -> None:
        self.subjects: list[str] = []

    def send(self, *, to: str, subject: str, body: str, html: str | None = None) -> bool:
        assert to == "ops@whyb.test"
        self.subjects.append(subject)
        return True


async def _episodes() -> list[tuple[bool, bool]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT emailed, cleared_at IS NOT NULL FROM platform_alerts "
                "WHERE code = :c ORDER BY first_seen_at"
            ),
            {"c": workers_beat.ALARM},
        )
        return [(bool(r[0]), bool(r[1])) for r in rows]


async def test_the_mail_leaves_the_api_itself_and_a_new_api_process_closes_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Nothing here may wait for the worker that is down: no outbox row, no queued job."""
    mailbox = _Mailbox()
    monkeypatch.setattr(transport, "get_transport", lambda _purpose=None: mailbox)
    monkeypatch.setattr(get_settings(), "alerts_email", "ops@whyb.test")

    async def waiting() -> tuple[int, int]:
        async with untenanted_session() as session:
            # This alarm's own: every other suite writes to the outbox as well.
            rows = await session.scalar(
                text("SELECT count(*) FROM outbox_messages WHERE payload::text LIKE :named"),
                {"named": f"%{workers_beat.ALARM}%"},
            )
        return int(rows or 0), int(await get_redis().zcard(DEFAULT_QUEUE))

    alerting.reset_alerts()
    before, episodes = await waiting(), len(await _episodes())
    long_ago = time.time() - 86_400
    try:
        await _noted(workers_beat.SILENT_AFTER_S + 60)
        assert await workers_beat.look(since=long_ago, stopped=None) is True
        assert alerting.flush_alerts(timeout=10.0)
        assert len(mailbox.subjects) == 1
        assert await waiting() == before
        assert (await _episodes())[episodes:] == [(True, False)]

        # The api restarts, the worker comes back, and two processes see it at once.
        await _noted(0)
        for _process in range(2):
            assert await workers_beat.look(since=time.time(), stopped=None) is False
        assert alerting.flush_alerts(timeout=10.0)
        assert (await _episodes())[episodes:] == [(True, True)]
        assert len(mailbox.subjects) == 2 and "Cleared" in mailbox.subjects[1]
        assert await waiting() == before
    finally:
        alerting.reset_alerts()


async def test_the_api_watches_outside_a_developers_machine(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The watch is worth nothing if no process starts it."""
    from apps.api import main

    began: list[str] = []
    monkeypatch.setattr(main, "start_workers_watch", lambda: began.append("began"))
    monkeypatch.setattr(main, "start_config_refresher", lambda: None)
    monkeypatch.setattr(main, "start_pricing_refresher", lambda: None)
    monkeypatch.setattr(main, "start_fx_refresher", lambda: None)
    for env, expected in (("local", []), ("prod", ["began"])):
        began.clear()
        settings = main.get_settings().model_copy(update={"app_env": env})
        monkeypatch.setattr(main, "get_settings", lambda settings=settings: settings)
        starting = main._startup()
        await anext(starting)
        assert began == expected
        await starting.aclose()


async def test_redis_gone_for_ten_minutes_is_background_work_stopped(
    told: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Every job waits in Redis. The look stood on its last answer while it was away, so with Redis
    down nothing ran and nobody was told."""

    async def away() -> float | None:
        raise RedisDown("away")

    clock = [time.time()]
    monkeypatch.setattr(workers_beat, "_redis_away_since", None)
    monkeypatch.setattr(workers_beat, "last_tick", away)
    monkeypatch.setattr(workers_beat.time, "time", lambda: clock[0])
    long_ago = clock[0] - 86_400
    assert await workers_beat.look(since=long_ago, stopped=False) is False
    clock[0] += workers_beat.SILENT_AFTER_S + 1
    assert await workers_beat.look(since=long_ago, stopped=False) is True
    assert len(told) == 1 and "Redis" in told[0]
    monkeypatch.setattr(workers_beat, "_redis_away_since", None)
