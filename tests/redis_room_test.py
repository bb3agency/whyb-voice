"""The operator hears that Redis is filling up while it still has room."""

from __future__ import annotations

import asyncio
from typing import Any

import pytest
from apps.api.reliability import redis_room, workers_beat
from apps.api.reliability.redis_room import look_at_room
from redis.exceptions import ConnectionError as RedisDown


class _Redis:
    share: float | None = 0.0
    limit = 256 * 2**20

    async def info(self, section: str) -> dict[str, Any]:
        assert section == "memory"
        if self.share is None:
            raise RedisDown("away")
        return {"used_memory": int(self.limit * self.share), "maxmemory": self.limit}


@pytest.fixture
def redis(monkeypatch: pytest.MonkeyPatch) -> _Redis:
    one = _Redis()
    monkeypatch.setattr(redis_room, "get_redis", lambda: one)
    return one


@pytest.fixture
def told(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    said: list[str] = []
    monkeypatch.setattr(redis_room, "alert", lambda stage, code, **kw: said.append(kw["detail"]))
    monkeypatch.setattr(redis_room, "resolve_alert", lambda stage, code: said.append("over"))
    return said


async def test_a_filling_store_is_told_and_its_room_too(redis: _Redis, told: list[str]) -> None:
    redis.share = 0.85
    assert await look_at_room(None) is True
    assert "217 of the 256 MB" in told[0] and "85%" in told[0]

    redis.share = 0.75
    assert await look_at_room(True) is True, "between the two lines the last answer stands"
    redis.share = None
    assert await look_at_room(True) is True, "a store that does not answer has not made room"
    redis.share = 0.5
    assert await look_at_room(True) is False
    assert await look_at_room(False) is False
    assert told[1:] == ["over"]


async def test_a_store_without_a_limit_is_never_full(redis: _Redis, told: list[str]) -> None:
    redis.share, redis.limit = 0.0, 0
    assert await look_at_room(False) is False
    assert told == []


async def test_the_real_store_answers_the_question(told: list[str]) -> None:
    assert await look_at_room(False) is False


async def test_the_apis_watch_asks_it(monkeypatch: pytest.MonkeyPatch) -> None:
    asked = asyncio.Event()

    async def _look(told: bool | None) -> bool | None:
        asked.set()
        return told

    async def _workers(*, since: float, stopped: bool | None) -> bool | None:
        return stopped

    monkeypatch.setattr(workers_beat, "look", _workers)
    monkeypatch.setattr(workers_beat, "look_at_room", _look)
    workers_beat.start_workers_watch()
    try:
        await asyncio.wait_for(asked.wait(), timeout=30)
    finally:
        await workers_beat.stop_workers_watch()
