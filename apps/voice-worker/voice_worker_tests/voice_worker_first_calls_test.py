"""The first real calls on our own loop, 19 Dec 2026, replayed against the doubles.

The words are the redacted transcripts'. The model's are what it said on those calls, so these show
what the loop does with such an answer, not that the model would give it again."""

from __future__ import annotations

import asyncio
import time
from typing import Any

import pytest

from voice_worker_tests.conftest import Stand, report_of, said_by
from voice_worker_tests.doubles import CallWorld, Reply
from voice_worker_tests.fake_carrier import FakePhone

OPENING = "నమస్తే అండి, రైతు ఖాతా నుండి మాట్లాడుతున్నాను. ఇప్పుడు మాట్లాడటానికి వీలుగా ఉందా?"
CAN_YOU_SEE_IT = "కనిపించిందా అండి?"
ON_THE_LINE = "లైన్ లో ఉన్నారా అండి?"
USES_IT = "మీరు రైతు ఖాతా యాప్ వాడుతున్నారా?"
FEE = "దానికి ఏదో ఫీజు పెట్టారు కదండీ."
GOODBYE = "రైతు ఖాతా గురించి అడిగినందుకు thanks అండి, సెలవు."
ANSWER = "ఫీజు గురించి మా టీమ్ మీకు వివరంగా చెప్తారు అండి."
ON = {"repeats": True, "steps": True, "wording": True, "guesses": True}
#: "Give quiet callers time" (`agents/give_callers_time.py`), as the campaign carried it.
PATIENT: dict[str, Any] = {
    "nudge_after_s": 20,
    "nudge_count": 3,
    "nudge_phrase": CAN_YOU_SEE_IT,
    "end_after_silence_s": 120,
}
UNANSWERED: dict[str, Any] = {
    "plain_nudge_phrase": ON_THE_LINE,
    "unanswered_ask_s": 3,
    "unanswered_asks": 2,
}
PLACED: dict[str, Any] = {"direction": "outbound", "first_words": OPENING, "speech": ON}


# -- call A: nobody speaks after the opening ---------------------------------------------------


async def test_call_a_an_unanswered_opening_is_asked_after_twice_and_let_go(stand: Stand) -> None:
    key, call = stand.call(
        words=("హలో",), manners={**PATIENT, **UNANSWERED, "wait_to_open_ms": 2000}, **PLACED
    )
    phone = await stand.phone(key)
    phone.say(0.4)
    await phone.until_agent_stops()
    opened_until = phone.last_sound_at
    await asyncio.wait_for(phone.closed.wait(), 25)
    assert time.monotonic() - opened_until < 18
    report = await report_of(call)
    assert said_by(report, "agent") == [OPENING, ON_THE_LINE, ON_THE_LINE]
    assert (report["end_reason"], report["cut_off"]) == ("silence", False)
    assert not call.asked, "nothing of it needs the model"
    # What says the line was silent and not that somebody went unheard.
    assert (report["wordless_sounds"], report["own_voice_heard"]) == (0, 0)
    assert 200 <= report["caller_loud_ms"] <= 600, "their hello and no more"


async def test_a_question_asked_again_counts_as_one_of_the_two(stand: Stand) -> None:
    again = "ఇప్పుడు మాట్లాడొచ్చా అండి?"
    key, call = stand.call(
        again, manners={**PATIENT, **UNANSWERED, "reask_after_ms": 1500}, **PLACED
    )
    phone = await stand.phone(key)
    await asyncio.wait_for(phone.closed.wait(), 25)
    report = await report_of(call)
    assert said_by(report, "agent") == [OPENING, again, ON_THE_LINE]
    assert len(call.asked) == 1


async def test_sounds_nobody_could_read_are_counted_and_do_not_hold_the_line(stand: Stand) -> None:
    key, call = stand.call(
        words=("",) * 12, manners={**PATIENT, **UNANSWERED, "unanswered_asks": 1}, **PLACED
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    for _ in range(12):
        if phone.closed.is_set():
            break
        phone.say(0.6)
        await asyncio.sleep(1.6)
    await asyncio.wait_for(phone.closed.wait(), 5)
    report = await report_of(call)
    assert report["end_reason"] == "silence"
    assert report["wordless_sounds"] >= 3 and report["caller_loud_ms"] >= 1500


async def test_an_api_from_before_keeps_the_settings_it_sends(stand: Stand) -> None:
    key, call = stand.call(manners={**PATIENT, "nudge_after_s": 2, "nudge_count": 1}, **PLACED)
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    await phone.until_agent_stops()
    await phone.hang_up()
    assert said_by(await report_of(call), "agent") == [OPENING, CAN_YOU_SEE_IT]


@pytest.mark.parametrize(
    ("last", "asked"),
    [
        ("Open the Play Store now.", CAN_YOU_SEE_IT),
        ("Do you use the app?", ON_THE_LINE),
    ],
)
async def test_can_you_see_it_is_asked_only_after_something_to_do(
    stand: Stand, last: str, asked: str
) -> None:
    key, call = stand.call(
        last,
        words=("yes tell me",),
        manners={**PATIENT, **UNANSWERED, "nudge_after_s": 2, "nudge_count": 1},
        speaking={"language": "en-IN"},
        **PLACED,
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_stops()
    await phone.until_agent_stops()
    await phone.hang_up()
    assert said_by(await report_of(call), "agent")[1:] == [last, asked]


# -- call B: a worry answered with a goodbye ---------------------------------------------------


async def _call_b(
    stand: Stand, *replies: Reply | str, last: str = FEE, turns: int = 2
) -> tuple[FakePhone, CallWorld]:
    key, call = stand.call(USES_IT, *replies, words=("అవును చెప్పండి", last), **PLACED)
    phone = await stand.phone(key)
    for _ in range(turns):
        await phone.until_agent_stops()
        phone.say(0.6)
    await phone.until_agent_stops(quiet_s=1.0)
    return phone, call


def _told(call: CallWorld) -> str:
    """What the hang-up was answered with."""
    return str(call.asked[2]["contents"][-1])


async def test_call_b_a_worry_is_answered_and_not_hung_up_on(stand: Stand) -> None:
    phone, call = await _call_b(stand, Reply([GOODBYE], calls=[("end_call", {})]), ANSWER)
    await asyncio.sleep(1.8)
    assert not phone.closed.is_set(), "the line is still theirs"
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent") == [OPENING, USES_IT, ANSWER], "and no goodbye was heard"
    assert "not_ended" in _told(call) and "answer it as your instructions say" in _told(call)
    assert GOODBYE not in "".join(call.spoken), "nor paid for"
    assert {"kind": "goodbye_while_asking", "action": "retried", "count": 1} in report[
        "speech_stops"
    ]


async def test_call_b_said_in_two_sentences_still_goes_on(stand: Stand) -> None:
    bye = Reply(["మీ టైమ్ కి thanks అండి. ", "సెలవు."], calls=[("end_call", {})])
    phone, call = await _call_b(stand, bye, ANSWER)
    await asyncio.sleep(1.8)
    assert not phone.closed.is_set()
    await phone.hang_up()
    said = " ".join(said_by(await report_of(call), "agent"))
    assert said.endswith(ANSWER) and "సెలవు" not in said


async def test_call_b_a_goodbye_without_hanging_up_is_asked_again_too(stand: Stand) -> None:
    phone, call = await _call_b(stand, GOODBYE, ANSWER)
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent") == [OPENING, USES_IT, ANSWER]


async def test_a_model_that_still_says_goodbye_is_believed(stand: Stand) -> None:
    """The caller wanted to stop in words no list of ours holds."""
    bye = Reply([GOODBYE], calls=[("end_call", {})])
    phone, call = await _call_b(stand, bye, bye, last="నాకు ఇప్పుడు అసలు కుదరదు అండి బయట ఉన్నాను")
    await asyncio.wait_for(phone.closed.wait(), 5)
    report = await report_of(call)
    assert report["end_reason"] == "agent_finished"
    assert said_by(report, "agent") == [OPENING, USES_IT, GOODBYE], "once"
    assert len(call.asked) == 3
    kinds = {stop["kind"] for stop in report["speech_stops"]}
    assert "goodbye_while_asking" not in kinds, "it was no mistake"


async def test_a_caller_who_is_done_is_let_go_at_once(stand: Stand) -> None:
    bye = Reply([GOODBYE], calls=[("end_call", {})])
    phone, call = await _call_b(stand, bye, last="సరే అండి థాంక్స్")
    await asyncio.wait_for(phone.closed.wait(), 5)
    report = await report_of(call)
    assert report["end_reason"] == "agent_finished"
    assert len(call.asked) == 2, "and the model is not asked again"


# -- the founder's test call: "I will call you" is no call back to them ------------------------


async def test_a_caller_who_will_ring_us_is_booked_no_call_back(stand: Stand) -> None:
    key, call = stand.call(
        Reply(calls=[("arrange_return_call", {"date": "tomorrow"})]),
        "సరే అండి, ఎప్పుడైనా కాల్ చేయండి.",
        words=("ఇంతవరకు చాల్లే, నేను మళ్ళీ ఫోన్ చేస్తాను మీకు కావాల్సినప్పుడు.",),
        **PLACED,
    )
    call.session["tools"] = [
        {
            "name": "arrange_return_call",
            "description": "Book a call back.",
            "properties": {"date": {"type": "string", "description": "The day"}},
            "required": ["date"],
            "url": f"{stand.doubles}/tools/{key}/arrange_return_call",
            "headers": {},
        }
    ]
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_stops()
    await phone.hang_up()
    report = await report_of(call)
    assert report["tool_runs"] == [], "our API was never asked"
    assert "not_booked" in str(call.asked[1]["contents"][-1])


async def test_a_caller_who_will_take_our_call_is_booked_one(stand: Stand) -> None:
    key, call = stand.call(
        Reply(calls=[("arrange_return_call", {"date": "tomorrow"})]),
        "సరే అండి, ఎప్పుడైనా కాల్ చేయండి.",
        words=("Yes, I will take your call tomorrow at five.",),
        **PLACED,
    )
    call.session["tools"] = [
        {
            "name": "arrange_return_call",
            "description": "Book a call back.",
            "properties": {"date": {"type": "string", "description": "The day"}},
            "required": ["date"],
            "url": f"{stand.doubles}/tools/{key}/arrange_return_call",
            "headers": {},
        }
    ]
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_stops()
    await phone.hang_up()
    report = await report_of(call)
    assert [run["name"] for run in report["tool_runs"]] == ["arrange_return_call"]
    assert "not_booked" not in str(call.asked[1]["contents"][-1])


# -- calls C and D: a person who picks up and says nothing -------------------------------------

CHECKED: dict[str, Any] = {"leave_on_voicemail": True, "wait_to_open_ms": 2000}


async def test_the_mailbox_check_runs_inside_the_wait_for_a_hello(stand: Stand) -> None:
    key, _ = stand.call(manners=CHECKED, **PLACED)
    phone = await stand.phone(key)
    await phone.until_agent_speaks(5)
    assert phone.first_sound_at is not None
    assert 1.8 < phone.first_sound_at - phone.connected_at < 2.7, "not the one and then the other"


async def test_a_mailbox_that_begins_within_the_wait_hears_nothing(stand: Stand) -> None:
    key, call = stand.call(words=("please leave a message",), manners=CHECKED, **PLACED)
    call.machine.append("voicemail")
    phone = await stand.phone(key)
    await asyncio.sleep(1.4)
    phone.say(1.5)
    await asyncio.wait_for(phone.closed.wait(), 10)
    report = await report_of(call)
    assert (report["end_reason"], phone.heard_seconds) == ("voicemail", 0)
