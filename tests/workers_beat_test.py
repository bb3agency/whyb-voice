"""Background work that stops is told by the api, the one process that is still running."""

from __future__ import annotations

import time
from collections.abc import AsyncIterator, Iterator
from typing import Any

import pytest
from apps.api.core.redis import get_redis
from apps.api.reliability import workers_beat
from apps.workers import dispatcher
from redis.exceptions import ConnectionError as RedisDown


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
    assert await workers_beat.look(since=long_ago, silent=False) is False
    assert told == []

    await _noted(workers_beat.SILENT_AFTER_S + 60)
    assert await workers_beat.look(since=long_ago, silent=False) is True
    assert len(told) == 1 and told[0].startswith(f"{workers_beat.ALARM}: ")
    assert "IST" in told[0]

    await _noted(0)
    assert await workers_beat.look(since=long_ago, silent=True) is False
    assert told[1:] == [f"over: {workers_beat.ALARM}"]


async def test_a_lost_note_is_not_a_stopped_worker_until_the_watch_is_as_old(
    told: list[str],
) -> None:
    assert await workers_beat.look(since=time.time(), silent=False) is False
    assert told == []
    long_ago = time.time() - workers_beat.SILENT_AFTER_S - 1
    assert await workers_beat.look(since=long_ago, silent=False) is True
    assert "none since" in told[0]


async def test_an_unreachable_store_says_nothing_about_the_workers(
    told: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    class Down:
        async def get(self, _key: str) -> Any:
            raise RedisDown("away")

        async def set(self, _key: str, _value: str) -> Any:
            raise RedisDown("away")

    monkeypatch.setattr(workers_beat, "get_redis", Down)
    for before in (True, False):
        assert await workers_beat.look(since=0.0, silent=before) is before
    await workers_beat.note_tick()
    assert told == []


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
