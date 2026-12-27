"""Two test calls of 27 Dec 2026 on the loop itself: the time comes off our clock, a goodbye ends
the call once, and a line on which the caller cannot hear is not checked for ever (D-1243). What is
said to each of their lines is `tests/calls_2026_12_27_test.py`'s."""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from whyb_shared.call_clock import time_now

from voice_worker_tests.conftest import Stand, report_of, said_by
from voice_worker_tests.doubles import CallWorld, Reply
from voice_worker_tests.fake_carrier import FakePhone

SPEECH = {"repeats": True, "steps": True, "wording": True, "guesses": True}
ASKED = "సైకిల్ శబ్దం చేస్తోంది"
POINT = "బ్రేక్ చూడాలి, రేపు తీసుకురండి."
BYE = "సరే అండి, ఉంటాను."
HEAR_US = "నా మాట వినిపిస్తోందా అండి?"
#: The founder's last words (27 Dec 2026).
LATER = "సరే అండి, మీకు వీలైనప్పుడు కాల్ చెయ్యండి. ఉంటాను."
LOST = "నా మాట మీకు వినిపించట్లేదు అనుకుంటా. మీరు ఎప్పుడైనా మాకు కాల్ చెయ్యండి, ఉంటాను అండి."


async def _talk(stand: Stand, words: tuple[str, ...], *replies: str, **over: Any) -> _Talked:
    """The caller says each line once the agent is quiet."""
    key, call = stand.call(*replies, words=words, speech=SPEECH, **over)
    phone = await stand.phone(key)
    for _ in words:
        await phone.until_agent_stops()
        phone.say(0.6)
    return phone, call


type _Talked = tuple[FakePhone, CallWorld]


async def _closed_by_us(phone: FakePhone, call: CallWorld) -> list[str]:
    await asyncio.wait_for(phone.closed.wait(), 12)
    report = await report_of(call)
    assert report["end_reason"] == "agent_finished"
    return said_by(report, "agent")[1:]


async def test_the_time_is_told_from_our_clock_with_no_model_asked(stand: Stand) -> None:
    began = datetime.now(UTC)
    asks = ("మరి time time ఎంత అయింది ఇప్పుడు", "నాకు time ఇంగ్లీషులో చెప్పు")
    phone, call = await _talk(stand, asks)
    await phone.until_agent_stops()
    await phone.hang_up()
    _, telugu, english = said_by(await report_of(call), "agent")
    during = [began + timedelta(minutes=n) for n in range(3)]
    assert telugu in [time_now(at, "te-IN") for at in during]
    assert english in [time_now(at, "en-IN") for at in during]
    assert not call.asked


@pytest.mark.parametrize(
    ("going", "last"),
    [
        ("Okay నమస్తే", BYE),
        ("చాల్లే ఇంకా phone పెట్టి", BYE),
        ("ప్రస్తుతానికి పెట్టేయండి మళ్ళీ call చేస్తాను నేను రేపు", LATER),
    ],
    ids=["goodbye", "hang up", "I will call"],
)
async def test_a_goodbye_gets_the_founders_and_the_line_closes(
    stand: Stand, going: str, last: str
) -> None:
    phone, call = await _talk(stand, (ASKED, going), POINT)
    assert await _closed_by_us(phone, call) == [POINT, last]
    assert len(call.asked) == 1


async def test_with_a_wish_beside_it_the_model_says_the_goodbye(stand: Stand) -> None:
    """The model asks for something and never hangs up."""
    asks_on = "మీకు ఇంకేమైనా కావాలా?"
    phone, call = await _talk(stand, (ASKED, "వివరాలు పంపండి, ఉంటాను"), POINT, asks_on, BYE)
    assert await _closed_by_us(phone, call) == [POINT, BYE]
    assert len(call.asked) == 3, "asked again for a goodbye in place of the question"


async def test_never_call_again_is_seen_to_before_the_line_closes(stand: Stand) -> None:
    """The number comes off with the tool, then one goodbye, and no second one."""
    tool, going = "add_number_to_do_not_call", "phone పెట్టేయండి, మళ్ళీ call చేయకండి"
    done = "మీ నంబర్ తీసేశాను. ఉంటాను అండి."
    key, call = stand.call(
        POINT,
        Reply([], calls=[(tool, {})]),
        Reply([done], calls=[("end_call", {})]),
        words=(ASKED, going),
        speech=SPEECH,
    )
    call.session["tools"] = [
        {
            "name": tool,
            "description": "Take their number off.",
            "properties": {},
            "required": [],
            "url": f"{stand.doubles}/tools/{key}/{tool}",
            "headers": {},
        }
    ]
    call.tool_answers[tool] = {"status": "recorded", "say": "Done."}
    phone = await stand.phone(key)
    for _ in range(2):
        await phone.until_agent_stops()
        phone.say(0.6)
    assert await _closed_by_us(phone, call) == [POINT, done]
    assert [name for name, *_ in call.tools] == [tool]
    assert "with a tool if one does it" in str(call.asked[1])
    assert len(call.asked) == 3, "the hang-up is not refused"


async def test_said_again_after_the_goodbye_nothing_more_is_said(stand: Stand) -> None:
    going = (ASKED, "చాల్లే ఇంకా phone పెట్టి", "cut చేసి")
    phone, call = await _talk(stand, going, POINT, manners={"goodbye_wait_ms": 6000})
    assert await _closed_by_us(phone, call) == [POINT, BYE]
    assert len(call.asked) == 1


async def test_a_client_who_lets_no_agent_hang_up_keeps_the_line_open(stand: Stand) -> None:
    going = (ASKED, "Okay నమస్తే")
    phone, call = await _talk(stand, going, POINT, BYE, manners={"end_when_finished": False})
    await phone.until_agent_stops(quiet_s=3.0)
    assert not phone.closed.is_set()
    await phone.hang_up()
    assert (await report_of(call))["end_reason"] == "caller_hung_up"
    assert len(call.asked) == 2, "the model says the goodbye, as before"


async def test_a_caller_who_cannot_hear_is_asked_once_told_again_and_let_go(stand: Stand) -> None:
    deaf = ("hello మీ voice రావట్లేదండి", "మీ మాటలు వినిపించట్లేదండి", "లేదు లేదు వినిపించట్లేదండి")
    phone, call = await _talk(stand, (ASKED, *deaf), POINT)
    heard = await _closed_by_us(phone, call)
    assert heard == [POINT, HEAR_US, POINT, LOST]
    assert len(call.asked) == 1
