"""A hearing that stays connected and writes down nothing is alarmed: nothing else says so."""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, datetime
from typing import Any

import httpx
import pytest
from apps.api.core import alerting
from apps.api.core.alerting import alert_scope
from apps.api.core.redis import get_redis
from apps.api.worker import unheard
from tests.own_call_loop_test import carrier, dial, loop, make_place, open_placed, report
from tests.own_loop_fakes import FakeCarrier
from whyb_shared.voice_session import KEYS_PRESSED, CallReport, ReportedTurn

__all__ = ["carrier", "loop"]

pytestmark = pytest.mark.rls

AGENT = ReportedTurn(speaker="agent", text="Are you there?", start_ms=900, end_ms=1900)
CALLER = ReportedTurn(speaker="caller", text="Hello", start_ms=2000, end_ms=2500)
KEYS = ReportedTurn(
    speaker="caller", text=KEYS_PRESSED.format(keys="1"), start_ms=2000, end_ms=2000
)
KEYS_AND_WORDS = ReportedTurn(
    speaker="caller", text=f"{KEYS.text} hello", start_ms=2000, end_ms=2900
)
DEAF = {"turns": [AGENT], "caller_loud_ms": unheard.LOUD_MS}


@pytest.fixture(autouse=True)
async def _nobody_before() -> AsyncIterator[None]:
    await get_redis().delete(unheard._KEY)
    yield
    await get_redis().delete(unheard._KEY)


async def test_three_calls_in_a_row_with_nobody_heard_are_said(
    carrier: FakeCarrier, loop: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    place = await make_place()
    over: list[str] = []
    monkeypatch.setattr(unheard, "resolve_alert", lambda _stage, code: over.append(code))

    async def call(**said: object) -> list[str]:
        handle = await dial(place)
        await open_placed(loop, handle)
        with alert_scope() as raised:
            assert (await report(loop, handle, **said)).is_success
            assert (await report(loop, handle, **said)).is_success, "a repeat is the same call"
        return [code for code in raised if code == unheard.ALARM]

    assert await call(**DEAF) == [] and await call(**DEAF) == []
    # A silent line, a mailbox and a call another alarm explains say nothing either way.
    assert await call(turns=[AGENT], caller_loud_ms=200) == []
    assert await call(**DEAF, answered_by="machine", end_reason="voicemail") == []
    assert await call(**DEAF, end_reason="provider_failed", failed_provider="hearing") == []
    assert await call(**DEAF) == [unheard.ALARM]
    assert over == []

    assert await call(turns=[AGENT, CALLER], caller_loud_ms=9000) == []
    assert over == [unheard.ALARM], "somebody was heard, so it is over"
    assert await call(**DEAF) == [], "and three more are needed"


async def test_the_call_is_kept_when_nothing_can_be_counted(
    carrier: FakeCarrier, loop: httpx.AsyncClient, monkeypatch: pytest.MonkeyPatch
) -> None:
    def gone() -> None:
        raise RuntimeError("no redis")

    monkeypatch.setattr(unheard, "get_redis", gone)
    handle = await dial(await make_place())
    await open_placed(loop, handle)
    assert (await report(loop, handle, **DEAF)).is_success


@pytest.mark.parametrize(
    ("said", "heard"),
    [
        # The agent's own words came back and were written down: the hearing works.
        ({"turns": [AGENT], "own_voice_heard": 2}, True),
        ({"turns": [AGENT, CALLER]}, True),
        # Keys are the phone company's to pass on, not the hearing's.
        ({"turns": [AGENT, KEYS], "keypad_entries": 1}, False),
        ({"turns": [AGENT, KEYS_AND_WORDS], "keypad_entries": 1}, True),
    ],
)
def test_what_shows_that_the_hearing_works(said: dict[str, Any], heard: bool) -> None:
    now = datetime.now(UTC)
    told = CallReport(
        engine_call_id="pipecat:x:y",
        carrier_call_id="c",
        end_reason="silence",
        answered_at=now,
        ended_at=now,
        prompt_sha256="0" * 64,
        caller_loud_ms=unheard.LOUD_MS,
        **said,
    )
    assert unheard.was_heard(told) is heard
    assert unheard.spoke_unheard(told) is not heard


def test_the_alarm_is_known() -> None:
    assert alerting.severity_of(unheard.ALARM) == "page"
