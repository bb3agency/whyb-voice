"""Many requests at once on a small pool: each waits its turn, and none waits for ever.

A request holds the session its route was given while something it calls opens a second one.
Without a place kept for the second, as many requests as the pool has connections each hold
one and wait for another, until every one of them is refused after the pool's five seconds."""

import asyncio
import select
import socket
from collections.abc import AsyncIterator
from types import SimpleNamespace

import pytest
from apps.api.db import session as db_session
from apps.api.db.session import get_engine, untenanted_session
from sqlalchemy import text
from sqlalchemy.exc import TimeoutError as PoolTimeoutError
from sqlalchemy.ext.asyncio import create_async_engine
from sqlalchemy.pool import NullPool
from whyb_shared.config import Settings

#: The starter server's `API_DB_POOL_SIZE`.
STARTER_POOL = 6
#: More requests at once than the pool has connections, as one person opening a page asks.
AT_ONCE = 16


@pytest.fixture
async def starter_pool() -> AsyncIterator[None]:
    previous = db_session._engine
    if previous is not None:
        await previous.dispose()
    db_session._engine = db_session._sessionmaker = None
    get_engine(Settings(**{**Settings().model_dump(), "db_pool_size": STARTER_POOL}))
    try:
        yield
    finally:
        rebuilt = db_session._engine
        if rebuilt is not None:
            await rebuilt.dispose()
        db_session._engine = db_session._sessionmaker = None
        get_engine()


async def _one_row() -> int:
    async with untenanted_session() as session:
        return int((await session.execute(text("SELECT 1"))).scalar_one())


async def test_a_second_connection_is_always_to_be_had(starter_pool: None) -> None:
    async def one() -> int:
        async with untenanted_session() as outer:
            await outer.execute(text("SELECT pg_sleep(0.05)"))
            return await _one_row() + await _one_row()

    answers = await asyncio.gather(*(one() for _ in range(AT_ONCE)), return_exceptions=True)
    assert answers == [2] * AT_ONCE


async def test_children_started_by_a_holder_have_the_place_kept_for_them(
    starter_pool: None,
) -> None:
    """The call log's live read: one session held, several asked for side by side."""

    async def one() -> list[int]:
        async with untenanted_session() as outer:
            await outer.execute(text("SELECT pg_sleep(0.05)"))
            return await asyncio.gather(_one_row(), _one_row(), _one_row())

    answers = await asyncio.gather(*(one() for _ in range(AT_ONCE)), return_exceptions=True)
    assert answers == [[1, 1, 1]] * AT_ONCE


async def test_a_task_that_outlives_its_parents_session_waits_its_turn_like_any_other(
    starter_pool: None,
) -> None:
    """What was held when the task was started says nothing once it was given back."""
    given_back = asyncio.Event()

    async def later() -> int:
        await given_back.wait()
        async with untenanted_session():
            assert db_session._hold.get().outer is None  # type: ignore[union-attr]
            return await _one_row()

    async with untenanted_session():
        tasks = [asyncio.create_task(later()) for _ in range(AT_ONCE)]
    given_back.set()
    assert await asyncio.gather(*tasks) == [1] * AT_ONCE


async def test_a_wait_that_is_too_long_ends_as_the_pools_own(
    starter_pool: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(db_session, "_POOL_TIMEOUT_S", 0.2)
    release = asyncio.Event()

    async def hold(taken: asyncio.Semaphore) -> None:
        async with untenanted_session():
            taken.release()
            await release.wait()

    taken = asyncio.Semaphore(0)
    holders = [asyncio.create_task(hold(taken)) for _ in range(STARTER_POOL)]
    for _ in holders:
        await taken.acquire()
    try:
        with pytest.raises(PoolTimeoutError):
            await _one_row()
    finally:
        release.set()
        await asyncio.gather(*holders)
    assert await _one_row() == 1


async def test_every_place_comes_back_whatever_ended_the_session(starter_pool: None) -> None:
    async def fails() -> None:
        async with untenanted_session():
            raise ValueError("the work failed")

    async def cancelled() -> None:
        async with untenanted_session():
            await asyncio.sleep(60)

    await asyncio.gather(*(fails() for _ in range(AT_ONCE)), return_exceptions=True)
    tasks = [asyncio.create_task(cancelled()) for _ in range(AT_ONCE)]
    await asyncio.sleep(0.3)
    for task in tasks:
        task.cancel()
    await asyncio.gather(*tasks, return_exceptions=True)
    places = db_session._places(get_engine())
    assert places is not None and places._value == STARTER_POOL


def test_a_connection_that_is_closed_or_cannot_be_polled_is_asked_by_the_ordinary_ping(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    ours, theirs = socket.socketpair()
    with ours, theirs:
        idle = SimpleNamespace(closed=False, fileno=ours.fileno)
        assert not db_session._speaks(idle), "nothing to read: healthy, and no question asked"
        assert db_session._speaks(SimpleNamespace(closed=True, fileno=ours.fileno))
        monkeypatch.delattr(select, "poll")
        assert db_session._speaks(idle), "Windows has no poll"


async def test_a_pool_without_a_ceiling_has_no_places_to_wait_for() -> None:
    engine = create_async_engine(Settings().database_url, poolclass=NullPool)
    try:
        assert db_session._places(engine) is None
    finally:
        await engine.dispose()
