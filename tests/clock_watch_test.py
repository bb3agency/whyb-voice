"""A wrong server clock is told by the answers of outside services; nothing inside can see it."""

from __future__ import annotations

import time
from email.utils import formatdate

import httpx
import pytest
from apps.api.core import clock_watch
from apps.api.engine.vendor_http import vendor_request

HOUR = 3600.0


@pytest.fixture
def told(monkeypatch: pytest.MonkeyPatch) -> list[str]:
    said: list[str] = []
    monkeypatch.setattr(clock_watch, "alert", lambda _stage, _code, **kw: said.append(kw["detail"]))
    monkeypatch.setattr(clock_watch, "resolve_alert", lambda _stage, code: said.append("over"))
    monkeypatch.setattr(clock_watch, "_wrong_in_a_row", 0)
    monkeypatch.setattr(clock_watch, "_told", False)
    return said


async def _ask(off_s: float) -> None:
    """One question to a vendor whose clock is `off_s` before ours."""

    def answer(_request: httpx.Request) -> httpx.Response:
        date = formatdate(time.time() - off_s, usegmt=True)
        return httpx.Response(200, json={"ok": True}, headers={"Date": date})

    async with httpx.AsyncClient(
        transport=httpx.MockTransport(answer), base_url="https://vendor.test"
    ) as client:
        await vendor_request(client, "GET", "/x", engine="plivo", route="GET /x")


async def test_a_clock_an_hour_wrong_is_told_and_its_mending_too(told: list[str]) -> None:
    for _answer in range(clock_watch.SURE_AFTER):
        assert told == []
        await _ask(HOUR)
    assert len(told) == 1 and "60 minutes ahead" in told[0] and "Calling hours" in told[0]
    await _ask(0)
    await _ask(0)
    assert told[1:] == ["over"]


async def test_one_strange_answer_or_a_slow_one_is_no_news(told: list[str]) -> None:
    for off in (-HOUR, -HOUR, 0, 30, 30, 30, 30, HOUR):
        await _ask(off)
    assert told == []


def test_a_date_nobody_can_read_says_nothing(told: list[str]) -> None:
    for said in (None, "", "yesterday", "Sun, 99 Foo 2026", "0"):
        for _answer in range(clock_watch.SURE_AFTER):
            clock_watch.note_answered_at(said, by="plivo")
    assert told == []
