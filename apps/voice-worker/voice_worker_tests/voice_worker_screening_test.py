"""A phone we ring that answers by itself, asks who is calling and why, and rings its owner with
what it is told."""

from __future__ import annotations

import asyncio
import time
from typing import Any

import pytest
from voice_worker import manners

from voice_worker_tests.conftest import OPENING, Stand, report_of, said_by
from voice_worker_tests.fake_carrier import FakePhone

ASKS = "hi if you record your name and reason for calling i'll see if this person is available"
PLACED: dict[str, Any] = {
    "direction": "outbound",
    "manners": {
        "leave_on_voicemail": True,
        "wait_to_open_ms": 1500,
        "unanswered_ask_s": 3,
        "unanswered_asks": 2,
        "nudge_after_s": 3,
        "nudge_count": 2,
        "nudge_phrase": "Are you there?",
    },
}


async def _told_who_calls(stand: Stand, **session: Any) -> tuple[FakePhone, Any]:
    key, call = stand.call(
        "We open at nine.", words=(ASKS, "hello", "when do you open"), **{**PLACED, **session}
    )
    phone = await stand.phone(key)
    phone.say(2.5)
    await phone.until_agent_stops()
    return phone, call


@pytest.mark.parametrize("checks", [True, False])
async def test_the_phone_is_told_and_its_owner_hears_the_opening_whole(
    stand: Stand, checks: bool
) -> None:
    held = {**PLACED["manners"], "leave_on_voicemail": checks}
    phone, call = await _told_who_calls(stand, manners=held)
    # Longer than it waits before it asks anybody else whether they are there.
    await asyncio.sleep(5)
    assert call.machine_asked == [], "no model is asked who it is"
    phone.say(0.5)
    await phone.until_agent_stops()
    phone.say(0.8)
    await phone.until_agent_stops()
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent") == [OPENING, OPENING, "We open at nine."]
    assert said_by(report, "caller") == [ASKS, "hello", "when do you open"]
    assert len(call.asked) == 1, "the hello is answered with the opening"


async def test_nobody_comes_on_and_the_line_closes_as_a_mailboxs(
    stand: Stand, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(manners, "SCREENED_WAIT_S", 4.0)
    phone, call = await _told_who_calls(stand)
    quiet_from = time.monotonic()
    await asyncio.wait_for(phone.closed.wait(), 10)
    assert time.monotonic() - quiet_from > 2.5
    report = await report_of(call)
    assert said_by(report, "agent") == [OPENING]
    assert (report["end_reason"], report["answered_by"]) == ("voicemail", "machine")
    assert not call.asked


async def test_an_opening_the_question_ran_into_is_said_again_after_it(stand: Stand) -> None:
    held = {**PLACED["manners"], "leave_on_voicemail": False, "wait_to_open_ms": None}
    phone, call = await _told_who_calls(stand, manners=held)
    await phone.until_agent_stops()
    await phone.hang_up()
    # Side by side in the report when they followed one another closely.
    said = " ".join(said_by(await report_of(call), "agent"))
    assert said.endswith(OPENING) and said != OPENING and said.count(OPENING.split()[0]) == 2
