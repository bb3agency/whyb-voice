"""The agent knows the time as it is at each turn of a call (D-1163), on whole calls against the
local doubles: told in front of the caller's last words, kept in nothing, and read out only to a
caller who asked."""

from __future__ import annotations

import json
from typing import Any

from voice_worker_tests.conftest import OPENING, Stand, report_of, said_by
from voice_worker_tests.doubles import Reply

CLOCK = "For you only: now "
ENGLISH = {"language": "en-IN"}


def _texts(asked: dict[str, Any]) -> list[str]:
    return [part.get("text", "") for content in asked["contents"] for part in content["parts"]]


async def test_every_turn_is_told_the_time_and_none_of_it_is_kept(stand: Stand) -> None:
    key, call = stand.call(
        "It is now 1:57 PM.",
        "It is now 1:58 PM. Two kilos then.",
        "Come by any day.",
        words=("what time is it", "two kilos please", "and where are you"),
        speaking=ENGLISH,
    )
    phone = await stand.phone(key)
    for _ in range(3):
        await phone.until_agent_stops()
        phone.say(0.6)
    await phone.until_agent_stops()
    await phone.hang_up()
    report = await report_of(call)
    for asked, words in zip(call.asked, ("what time", "two kilos", "and where"), strict=False):
        texts = _texts(asked)
        assert [t.startswith(CLOCK) for t in texts].count(True) == 1, "only the time now"
        at = next(i for i, t in enumerate(texts) if t.startswith(CLOCK))
        assert at == len(texts) - 2 and texts[-1].startswith(words)
        assert CLOCK not in json.dumps(asked.get("systemInstruction", ""))
    said = said_by(report, "agent")
    assert said[:2] == [OPENING, "It is now 1:57 PM."]


async def test_the_time_nobody_asked_for_is_not_said(stand: Stand) -> None:
    key, call = stand.call(
        "It is now 1:58 PM. Two kilos then.",
        words=("two kilos please",),
        speaking=ENGLISH,
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_stops()
    await phone.hang_up()
    assert said_by(await report_of(call), "agent") == [OPENING, "Two kilos then."]


async def test_a_booked_call_back_is_held_up_to_every_later_turn(stand: Stand) -> None:
    key, call = stand.call(
        Reply(calls=[("arrange_return_call", {"in_minutes": "10"})]),
        "It is booked.",
        "Right.",
        words=("call me in ten minutes", "no make it later"),
        speaking=ENGLISH,
    )
    call.session["tools"] = [
        {
            "name": "arrange_return_call",
            "description": "Book.",
            "properties": {"in_minutes": {"type": "string", "description": "Minutes"}},
            "required": [],
            "url": f"{stand.doubles}/tools/{key}/arrange_return_call",
            "headers": {},
        }
    ]
    booked_for = "Sunday 20 December at 2:10 PM"
    call.tool_answers["arrange_return_call"] = {
        "status": "booked",
        "booked_for": booked_for,
        "say": "It is booked.",
    }
    phone = await stand.phone(key)
    for _ in range(2):
        await phone.until_agent_stops(quiet_s=1.2)
        phone.say(0.6)
    await phone.until_agent_stops()
    await phone.hang_up()
    await report_of(call)
    first, after_the_tool, later = call.asked[:3]
    assert booked_for not in _texts(first)[-2]
    assert not any(text.startswith(CLOCK) for text in _texts(after_the_tool))
    assert "time_in_india" in json.dumps(after_the_tool["contents"][-1]), "the answer brings it"
    assert f"Call back booked for {booked_for}." in _texts(later)[-2]
