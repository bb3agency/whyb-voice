"""PostgreSQL away: the one mail the operator gets, and what it does not blame."""

from __future__ import annotations

import asyncio
import time
from collections.abc import Iterator
from typing import Any

import pytest
from apps.api.core import alerting, transport
from apps.api.core.settings import get_settings
from apps.api.reliability import database_watch, workers_beat
from sqlalchemy.exc import OperationalError


class _Clock:
    now = 1000.0

    def monotonic(self) -> float:
        return self.now


@pytest.fixture
def clock(monkeypatch: pytest.MonkeyPatch) -> Iterator[_Clock]:
    one = _Clock()
    monkeypatch.setattr(database_watch, "time", one)
    database_watch.forget()
    yield one
    database_watch.forget()


@pytest.fixture
def told(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    said: list[str] = []
    monkeypatch.setattr(database_watch, "alert", lambda stage, code, **kw: said.append(code))
    monkeypatch.setattr(
        database_watch, "resolve_alert", lambda stage, code: said.append(f"over: {code}")
    )
    return said


def _down(monkeypatch: pytest.MonkeyPatch) -> None:
    async def refused() -> None:
        raise OperationalError("", {}, ConnectionRefusedError())

    monkeypatch.setattr(database_watch, "_ask", refused)


async def test_a_restart_is_no_news_and_an_outage_is_told_once_an_hour(
    clock: _Clock, told: list[str], monkeypatch: pytest.MonkeyPatch
) -> None:
    assert await database_watch.database_away() is False
    # The process before this one may have told it, so the first answer says it is over.
    assert told == [f"over: {database_watch.ALARM}"]
    told.clear()

    asked = database_watch._ask
    _down(monkeypatch)
    assert await database_watch.database_away() is True
    clock.now += 60
    assert await database_watch.database_away() is True
    assert told == [], "a restart takes less than two looks"
    for _minute in range(59):
        clock.now += 60
        assert await database_watch.database_away() is True
    assert told == [database_watch.ALARM]
    clock.now += 120
    await database_watch.database_away()
    assert told == [database_watch.ALARM] * 2, "still away an hour later"

    monkeypatch.setattr(database_watch, "_ask", asked)
    assert await database_watch.database_away() is False
    assert await database_watch.database_away() is False
    assert told[2:] == [f"over: {database_watch.ALARM}"]


async def test_the_mail_leaves_with_the_database_away(
    clock: _Clock, monkeypatch: pytest.MonkeyPatch
) -> None:
    sent: list[tuple[str, str]] = []

    class _Mailbox:
        name = "recorded"

        def send(self, *, to: str, subject: str, body: str, html: str | None = None) -> bool:
            sent.append((subject, body))
            return True

    monkeypatch.setattr(transport, "get_transport", lambda _purpose=None: _Mailbox())
    monkeypatch.setattr(get_settings(), "alerts_email", "ops@whyb.test")
    monkeypatch.setattr("apps.api.core.alert_records.record", lambda **_kw: None)
    _down(monkeypatch)
    alerting.reset_alerts()
    try:
        await database_watch.database_away()
        clock.now += 120
        await database_watch.database_away()
        assert alerting.flush_alerts(timeout=10.0)
    finally:
        alerting.reset_alerts()
    [(subject, body)] = sent
    assert "database" in subject.lower()
    assert "systemctl start postgresql" in body, "what to type is in the mail"


async def test_the_workers_are_not_blamed_for_it(monkeypatch: pytest.MonkeyPatch) -> None:
    """With the database away no tick finishes, and restarting the workers mends nothing."""
    away = [True, True, False]
    since: list[float] = []
    looked = asyncio.Event()

    async def asked() -> bool:
        return away.pop(0) if away else False

    async def look(*, since: float, stopped: bool | None, seen: list[float] = since) -> bool | None:
        seen.append(since)
        looked.set()
        return stopped

    async def room(told: bool | None) -> bool | None:
        return told

    monkeypatch.setattr(workers_beat, "database_away", asked)
    monkeypatch.setattr(workers_beat, "look", look)
    monkeypatch.setattr(workers_beat, "look_at_room", room)
    monkeypatch.setattr(workers_beat, "LOOK_EVERY_S", 0.05)
    began = time.time()
    watching: asyncio.Task[Any] = asyncio.create_task(workers_beat._watch())
    try:
        await asyncio.wait_for(looked.wait(), timeout=30)
    finally:
        watching.cancel()
    assert since[0] >= began + 0.04, "they get their ten minutes from the moment it answers"
