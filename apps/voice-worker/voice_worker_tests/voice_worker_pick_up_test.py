"""What somebody says as they pick up. Their voice comes before the opening and its words, which the
recogniser gives later, after it has begun: `final_wait_s` is how much later."""

from __future__ import annotations

import asyncio
from types import SimpleNamespace
from typing import Any

import pytest
from voice_worker.stages import Ear

from voice_worker_tests.conftest import OPENING, Stand, report_of, said_by
from voice_worker_tests.doubles import CallWorld
from voice_worker_tests.fake_carrier import FakePhone
from voice_worker_tests.voice_worker_delay_test import opening_sound

ANSWER = "This is the shop."
#: The voice's socket opens this late, so that what is said at once is said before the opening.
VOICE_LATE_S = 0.4
WHO = "hello who is this"
EXPLAINS = (
    "yes hello I was calling because my order from last week has still not come and the number "
    "on the bill is not picking up at all"
)


async def _over(call: CallWorld, phone: FakePhone) -> dict[str, Any]:
    await phone.hang_up()
    return await report_of(call)


def _read(call: CallWorld, request: int = 0) -> list[tuple[str, str]]:
    """What the model was sent: who, and what they said."""
    contents = call.asked[request]["contents"]
    return [(turn["role"], part["text"]) for turn in contents for part in turn["parts"]]


@pytest.mark.parametrize("interrupt_words", [1, 2, 5])
@pytest.mark.parametrize("late_s", [0.03, 0.4, 1.1, 2.0])
async def test_a_question_at_pick_up_is_answered_after_the_whole_opening(
    stand: Stand, interrupt_words: int, late_s: float
) -> None:
    key, call = stand.call(ANSWER, words=(WHO,), manners={"interrupt_words": interrupt_words})
    call.final_wait_s = late_s
    call.speech_open_wait_s = VOICE_LATE_S
    phone = await stand.phone(key)
    phone.say(0.25)
    await phone.until_agent_stops(quiet_s=1.5)
    report = await _over(call, phone)
    assert " ".join(said_by(report, "agent")) == f"{OPENING} {ANSWER}"
    assert report["interruptions"] == 0
    assert _read(call) == [("model", OPENING), ("user", WHO)]


@pytest.mark.parametrize("word", ["hello", "stop"])
@pytest.mark.parametrize("late_s", [0.03, 1.1])
async def test_one_word_at_pick_up_cuts_nothing_and_the_model_is_shown_it(
    stand: Stand, word: str, late_s: float
) -> None:
    key, call = stand.call(
        ANSWER, words=(word, "who is this"), manners={"interrupt_words": 1}, turn_taking=STOPS
    )
    call.final_wait_s = late_s
    call.speech_open_wait_s = VOICE_LATE_S
    phone = await stand.phone(key)
    phone.say(0.25)
    await phone.until_agent_stops(quiet_s=1.0)
    assert not call.asked, "the opening has greeted them already"
    phone.say(0.6)
    await phone.until_agent_stops(quiet_s=1.0)
    report = await _over(call, phone)
    assert said_by(report, "agent") == [OPENING, ANSWER]
    assert said_by(report, "caller") == [word, "who is this"]
    assert _read(call) == [("user", word), ("model", OPENING), ("user", "who is this")]


@pytest.mark.parametrize(("words", "answered"), [(WHO, True), ("hello", False)])
async def test_what_is_said_at_pick_up_in_a_noisy_place_is_not_lost(
    stand: Stand, words: str, answered: bool
) -> None:
    """The final words come only once the noise ends, which may be never."""
    key, call = stand.call(ANSWER, words=(words,))
    call.noisy, call.speech_open_wait_s = True, VOICE_LATE_S
    phone = await stand.phone(key)
    phone.say(0.25)
    await phone.until_agent_stops(quiet_s=2.5)
    report = await _over(call, phone)
    assert " ".join(said_by(report, "agent")) == (f"{OPENING} {ANSWER}" if answered else OPENING)
    assert said_by(report, "caller") == [words]
    assert len(call.asked) == answered


@pytest.mark.parametrize("hearing_late_s", [1.5, 2.5])
async def test_a_hello_before_the_opening_never_cuts_it_however_late_the_hearing_opens(
    stand: Stand, hearing_late_s: float
) -> None:
    key, call = stand.call(
        ANSWER,
        words=(WHO,),
        direction="outbound",
        manners={"wait_to_open_ms": 500},
        opening=opening_sound(4.0),
    )
    call.hearing_open_wait_s = hearing_late_s
    phone = await stand.phone(key)
    phone.say(0.8)
    await phone.until_agent_stops(quiet_s=1.5)
    report = await _over(call, phone)
    assert " ".join(said_by(report, "agent")) == f"{OPENING} {ANSWER}"
    assert report["interruptions"] == 0


async def test_what_is_said_into_the_opening_cuts_it_also_where_the_hearing_opened_late(
    stand: Stand,
) -> None:
    key, call = stand.call(ANSWER, words=("who is this please",), opening=opening_sound(4.0))
    call.hearing_open_wait_s = 1.5
    phone = await stand.phone(key)
    await phone.until_agent_speaks()
    await asyncio.sleep(0.4)
    phone.say(0.8)
    await phone.until_agent_stops()
    report = await _over(call, phone)
    assert report["interruptions"] == 1


STOPS = {"stop": ["stop"]}


@pytest.mark.parametrize("made_ahead", [False, True])
async def test_on_a_placed_call_what_they_say_as_the_opening_begins_does_not_cut_it(
    stand: Stand, made_ahead: bool
) -> None:
    """They were silent for nearly the whole wait and speak as it ends."""
    key, call = stand.call(
        ANSWER,
        words=(WHO,),
        direction="outbound",
        manners={"wait_to_open_ms": 2000},
        **({"opening": opening_sound(3.0)} if made_ahead else {}),
    )
    call.final_wait_s = 0.6
    phone = await stand.phone(key)
    await asyncio.sleep(1.9)
    assert not phone.received
    phone.say(0.3)
    await phone.until_agent_stops(quiet_s=1.5)
    report = await _over(call, phone)
    first = report["first_word"]
    assert first["made_ahead"] is made_ahead
    assert 1900 <= first["first_sound_ms"] - first["ready_ms"] < 5000
    assert " ".join(said_by(report, "agent")) == f"{OPENING} {ANSWER}"
    assert report["interruptions"] == 0


@pytest.mark.parametrize("words", ["who is this please", "stop"])
async def test_somebody_who_has_heard_some_of_the_opening_still_cuts_it(
    stand: Stand, words: str
) -> None:
    key, call = stand.call(ANSWER, words=(words,), turn_taking=STOPS)
    phone = await stand.phone(key)
    await phone.until_agent_speaks()
    await asyncio.sleep(0.8)
    phone.say(0.6)
    await phone.until_agent_stops()
    report = await _over(call, phone)
    heard = said_by(report, "agent")[0]
    assert OPENING.startswith(heard) and heard != OPENING
    assert report["interruptions"] == 1


@pytest.mark.parametrize("made_ahead", [False, True])
async def test_somebody_explaining_is_heard_out_and_then_hears_the_opening_from_its_start(
    stand: Stand, made_ahead: bool
) -> None:
    key, call = stand.call(
        ANSWER, words=(EXPLAINS,), **({"opening": opening_sound(3.0)} if made_ahead else {})
    )
    call.final_wait_s = 0.6
    call.speech_open_wait_s = 0.0 if made_ahead else VOICE_LATE_S
    phone = await stand.phone(key)
    phone.say(6.0)
    await phone.until_agent_speaks()
    while not phone.clears:  # noqa: ASYNC110 - the phone counts, it does not signal
        await asyncio.sleep(0.01)
    gave_way = len(phone.received)
    assert 1.5 < phone.heard_seconds < 3.0, "the agent stops for them"
    await asyncio.sleep(1.5)
    assert len(phone.received) == gave_way, "and says nothing while they speak"
    await phone.until_agent_stops(quiet_s=2.0)
    report = await _over(call, phone)
    cut, *rest = said_by(report, "agent")
    assert OPENING.startswith(cut) and cut != OPENING
    assert " ".join(rest) == f"{OPENING} {ANSWER}", "whole, with the notices that are in it"
    assert said_by(report, "caller") == [EXPLAINS]
    assert _read(call)[-2:] == [("model", OPENING), ("user", EXPLAINS)]
    assert len(call.asked) == 1 and report["end_reason"] == "caller_hung_up"


LONG = (
    "We open at nine in the morning and close at six in the evening on every day of the week "
    "except the second Sunday of the month."
)


@pytest.mark.parametrize(
    "over_the_reply",
    ["no wait", "no wait I want to ask about the price of the blue one"],
    ids=["two words", "an explanation"],
)
async def test_after_the_opening_a_noise_from_pick_up_leaves_the_caller_free_to_cut_in(
    stand: Stand, over_the_reply: str
) -> None:
    """The noise makes one piece of speech, in the recogniser's eyes, of all the caller says."""
    question = "when do you open"
    key, call = stand.call(
        LONG, ANSWER, words=(f"{question} {over_the_reply}",), turn_taking={"noise_wait_ms": 700}
    )
    call.noisy, call.speech_open_wait_s, call.partial_words = True, VOICE_LATE_S, " "
    phone = await stand.phone(key)
    phone.say(0.1)
    await phone.until_agent_stops()
    call.partial_words = question
    phone.say(1.1)
    await phone.until_agent_speaks()
    await asyncio.sleep(1.5)
    cuts = len(phone.clears)
    call.partial_words = f"{question} {over_the_reply}"
    phone.say(0.3 * len(over_the_reply.split()))
    async with asyncio.timeout(4):
        while len(phone.clears) == cuts:  # noqa: ASYNC110 - the phone counts, it does not signal
            await asyncio.sleep(0.01)
    await phone.until_agent_stops(quiet_s=1.5)
    report = await _over(call, phone)
    opening, cut, *rest = said_by(report, "agent")
    assert opening == OPENING
    assert LONG.startswith(cut) and cut != LONG
    assert " ".join(rest) == ANSWER, "and the opening is not said again"


@pytest.mark.parametrize(
    ("loud_from", "loud_to", "ago"),
    [(4600, 4990, 0.4), (0, 5000, 1.2), (1000, 2000, 0.0)],
    ids=["speech", "a line that is always loud", "too quiet to tell"],
)
def test_when_speech_began_is_read_off_the_sound(loud_from: int, loud_to: int, ago: float) -> None:
    ear: Any = SimpleNamespace(
        _ledger=SimpleNamespace(now_ms=lambda: 5000), _loud_from_ms=loud_from, _loud_to_ms=loud_to
    )
    assert Ear._began_ago_s(ear) == ago
