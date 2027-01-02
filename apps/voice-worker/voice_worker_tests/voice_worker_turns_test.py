"""Whose turn it is and how soon it is answered, on whole calls and by the rules alone."""

from __future__ import annotations

import asyncio
import time
from contextlib import suppress
from typing import Any

import numpy as np
import pytest
from voice_worker.ambience import Ambience, office
from voice_worker.letters import in_the_letters_of, language_of
from voice_worker.manners import Conductor
from voice_worker.providers import _without_lead_in
from voice_worker.stages import Turns, answered_words
from voice_worker.turn_taking import CallerWords
from whyb_shared import voice_lines
from whyb_shared.said_aloud import said_aloud
from whyb_shared.voice_session import TurnTaking, VoiceSession

from voice_worker_tests.conftest import OPENING, Stand, report_of, said_by, session_for
from voice_worker_tests.doubles import RATE, VOICE_CHARS_PER_S, CallWorld, Reply, tone, was_sent
from voice_worker_tests.fake_carrier import FakePhone

WORDS = {
    "listening": ["haan", "जी", "haan ji", "హా", "అవును", "okay", "yes", "right", "hmm"],
    "stop": ["wait", "ఆగండి"],
    "more_to_come": ["and", "కానీ", "my"],
    "digits": ["nine", "eight", "four", "సున్నా"],
    "digit_pairs": {
        "अट्ठानवे": "98",
        "छिहत्तर": "76",
        "चौवन": "54",
        "दस": "10",
        "ninety": "90",
        "forty": "40",
    },
    "number_question": "phone number",
}
LONG = (
    "We open at nine in the morning and close at six in the evening on every day of the week "
    "except the second Sunday of the month."
)
HELLO = "Hello, this is the shop. What is your phone number?"


def rules(**over: object) -> CallerWords:
    return CallerWords(TurnTaking(**{**WORDS, **over}))  # type: ignore[arg-type]


# -- by the rules alone ----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("said", "listens"),
    [
        ("Haan ji.", True),
        ("హా, అవును, okay!", True),
        ("hmmmm", True),
        ("okay sir", True),
        ("Haan ji, madam.", True),
        ("హా సార్", True),
        ("जी सर", True),
        ("యెస్ సార్", True),
        ("राइट", True),
        ("sir", False),
        ("haan sir but how much", False),
        ("haan but how much", False),
        ("", False),
    ],
)
def test_what_only_shows_the_caller_is_listening(said: str, listens: bool) -> None:
    assert rules().only_listening(said) is listens


@pytest.mark.parametrize(
    ("said", "agent", "wait"),
    [
        ("I want it on Saturday", "When?", 0),
        ("I want it and", "When?", 1200),
        ("నాకు రేపు కావాలి కానీ", "", 1200),
        ("can you and?", "", 0),
        ("the blue one,", "", 1200),
        ("98480", "Your phone number please?", 2500),
        ("it is 98", "Your phone number please?", 2500),
        ("9848 012345", "Your phone number please?", 0),
        ("0 98480", "Your phone number please?", 2500),
        ("09848 012345", "Your phone number please?", 0),
        ("+91 98480 12345", "Your phone number please?", 0),
        ("nine eight four nine eight", "Your name?", 2500),
        ("अट्ठानवे छिहत्तर", "Your phone number please?", 2500),
        ("अट्ठानवे छिहत्तर चौवन दस छिहत्तर", "Your phone number please?", 0),
        ("ninety eight forty", "Your phone number please?", 2500),
        (
            "ninety eight forty eight ninety eight forty eight ninety",
            "Your phone number please?",
            0,
        ),
        ("दस", "Your phone number please?", 0),
        ("flat 702", "Your address?", 0),
        ("85,000", "How much?", 0),
        ("2026", "Which year?", 0),
    ],
)
def test_how_long_a_caller_is_waited_for(said: str, agent: str, wait: int) -> None:
    assert rules().wait_ms(said, agent) == wait
    assert rules(mode="timer").wait_ms(said, agent) == 0


def test_a_hindi_word_is_known_in_each_way_it_is_written() -> None:
    known = rules(
        listening=["ज़रूर", "समझ गई"],
        stop=["सुनिए", "होल्ड कीजिए"],
        more_to_come=["और", "कि मैं"],
        digits=["पाँच"],
        digit_pairs={"अड़सठ": "68", "पैंतीस": "35"},
    )
    assert all(map(known.only_listening, ("ज़रूर", "जरूर", "समझ गयी")))
    assert all(map(known.asks_to_stop, ("सुनिये", "होल्ड कीजिये")))
    asked = "आपका फोन नंबर बताइए"
    assert known.wait_ms("अडसठ पैंतीस पांच", asked) == known.wait_ms("अड़सठ पैंतीस पाँच", asked) > 0


def test_the_agents_own_voice_is_told_from_the_caller_choosing() -> None:
    line = "Shall I book you for Saturday morning or for Sunday evening?"
    words = rules()
    assert words.is_echo("book you for Saturday morning", line)
    assert not words.is_echo("Sunday evening", line), "that is an answer"
    assert words.repeats("Sunday evening", line)
    assert not words.is_echo("no, I said Monday at ten", line)


def test_a_word_that_stops_the_agent_is_short() -> None:
    assert rules().asks_to_stop("ఆగండి") and rules().asks_to_stop("wait wait")
    assert rules().asks_to_stop("one more, wait sir")
    assert rules().asks_to_stop("వెయిట్ వెయిట్"), "English in the letters of the call"
    assert not rules().asks_to_stop("I can wait until Monday for it")


def test_a_reply_is_in_the_language_of_its_letters() -> None:
    others = ["hi-IN", "en-IN"]
    assert language_of("మీ order ready అండి", "te-IN", others) == "te-IN"
    assert language_of("आपका order ready है", "te-IN", others) == "hi-IN"
    assert language_of("Your order is ready now.", "te-IN", others) == "en-IN"
    assert language_of("OK, Main Road.", "te-IN", others) == "te-IN"
    assert language_of("आपका order", "te-IN", []) == "te-IN", "an agent of one language"
    lines = ["ఒక్క సెకండ్ అండి", "एक मिनट जी"]
    assert in_the_letters_of("आपका order ready है", lines) == ["एक मिनट जी"]
    assert in_the_letters_of("Hello there.", lines) == lines


@pytest.mark.parametrize(
    ("written", "said"),
    [
        ("Call 9848012345.", "Call nine eight four eight zero, one two three four five."),
        (
            "నంబర్ +91 98480-12345 అండి",
            "నంబర్ nine eight four eight zero, one two three four five అండి",
        ),
        (
            "Your id is 123412341234.",
            "Your id is one two three four, one two three four, one two three four.",
        ),
        ("It is ₹1500 on 14 August 2026.", "It is fifteen hundred rupees on 14 August 2026."),
        ("That is 25,00,000 rupees.", "That is twenty five lakhs."),
        ("₹12500000 in all", "one crore twenty five lakhs in all"),
        ("12500000 రూపాయలు", "12500000 రూపాయలు"),
    ],
)
def test_phone_numbers_are_said_digit_by_digit(written: str, said: str) -> None:
    assert said_aloud(written, "te-IN") == said


def test_a_voice_starts_with_its_first_sound() -> None:
    quiet = np.full(RATE // 2, 40, dtype=np.int16).tobytes()
    started = _without_lead_in(quiet + tone(0.2))
    assert 0.2 < len(started) / (RATE * 2) < 0.25, "a breath is kept in front of it"
    assert _without_lead_in(quiet) == b""
    assert _without_lead_in(tone(0.1)) == tone(0.1)


async def test_the_office_is_under_the_voice_and_has_no_seam() -> None:
    loop = office("office").astype(np.int32)
    steps = np.abs(np.diff(loop))
    assert abs(int(loop[0]) - int(loop[-1])) <= steps.max(), "its end meets its beginning"
    under = Ambience("office", 15)
    await under.start(RATE)
    mixed = np.frombuffer(await under.mix(bytes(RATE * 2 * 30)), dtype=np.int16).astype(float)
    level = 20 * np.log10(np.sqrt(np.mean(mixed**2)) / 32768)
    assert -45 < level < -33
    quiet = np.abs(office("office-quiet").astype(float)).mean()
    assert quiet < np.abs(office("office").astype(float)).mean()
    loud = np.frombuffer(await under.mix(tone(0.1, loud=32767)), dtype=np.int16)
    assert loud.max() <= 32767 and loud.min() >= -32768


# -- on whole calls ----------------------------------------------------------------------------


async def _over(call: CallWorld, phone: FakePhone) -> dict[str, Any]:
    await phone.hang_up()
    return await report_of(call)


async def _one_turn(stand: Stand, early: bool) -> dict[str, int]:
    key, call = stand.call(
        Reply(["We close at six."], wait_s=0.7),
        words=("when do you close",),
        turn_taking={**WORDS, "early_answers": early},
    )
    call.final_wait_s = 0.8
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(1.0)
    await phone.until_agent_stops(quiet_s=1.2)
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent") == [OPENING, "We close at six."]
    assert said_by(report, "caller") == ["when do you close"]
    assert len(call.asked) == 1
    assert was_sent(call.asked[0]) == [("model", OPENING), ("user", "when do you close")]
    timing: dict[str, int] = report["timings"][0]
    return timing


async def test_the_model_starts_before_the_last_words_are_in(stand: Stand) -> None:
    """The recogniser takes 0.8 s after the pause and the model 0.7 s. One after the other they
    are 1.75 s with the pause; at once they are the longer of the two."""
    late, soon = await _one_turn(stand, False), await _one_turn(stand, True)
    assert late["asked_ms"] >= late["heard_ms"] >= 1000
    assert soon["asked_ms"] < 500 < soon["decided_ms"]
    assert late["answer_audio_ms"] - soon["answer_audio_ms"] > 500
    for timing in (late, soon):
        assert timing["decided_ms"] <= timing["first_sentence_ms"] <= timing["answer_audio_ms"]
        assert timing["asked_ms"] < timing["first_token_ms"] <= timing["first_sentence_ms"]


async def test_an_early_answer_does_not_wait_for_words_already_written(
    stand: Stand, monkeypatch: pytest.MonkeyPatch
) -> None:
    """A recogniser that gives the end of speech and the last words together has the turn written
    before the early request reaches the model: a wait for one more message is then for nothing."""
    waits: list[float] = []
    let_it_out = Turns._let_it_out

    async def timed(self: Turns, *asked: Any) -> None:
        began = time.monotonic()
        await let_it_out(self, *asked)
        waits.append(time.monotonic() - began)

    monkeypatch.setattr(Turns, "_let_it_out", timed)
    key, call = stand.call(
        "One.",
        "Two.",
        "Three.",
        words=("when are you open", "and on sunday please", "thank you so much"),
        hearing={"provider": "plivo", "model": "mayna-v1", "stand_in_model": "saaras:v4"},
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    for _ in range(3):
        phone.say(0.8)
        await phone.until_agent_speaks()
        await phone.until_agent_stops()
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent")[1:] == ["One.", "Two.", "Three."]
    assert len(waits) == 3 and max(waits) < 0.1, waits
    # Each answer still stands behind the words it answers.
    said = [turn["speaker"] for turn in report["turns"]]
    assert said == ["agent", *["caller", "agent"] * 3]


async def test_an_early_answer_to_other_words_is_never_said(stand: Stand) -> None:
    key, call = stand.call(
        Reply(["Yes, on Saturday."], wait_s=0.1),
        Reply(["Yes, on Sunday."], wait_s=0.1),
        words=("are you open on Sunday",),
    )
    call.partial_words, call.final_wait_s = "are you open on Saturday", 0.6
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(1.2)
    await phone.until_agent_stops()
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent")[1:] == ["Yes, on Sunday."]
    assert [c["contents"][-1]["parts"][0]["text"] for c in call.asked] == [
        "are you open on Saturday",
        "are you open on Sunday",
    ]
    assert len(report["timings"]) == 1
    assert report["spend"]["input_tokens"] == 2000, "the one thrown away is charged too"


async def test_a_tool_waits_for_the_turn_to_be_over_and_runs_once(stand: Stand) -> None:
    key, call = stand.call(
        Reply(calls=[("book", {"day": "Sunday"})]),
        "Booked for Sunday.",
        words=("book me for Sunday",),
        tools=[
            {
                "name": "book",
                "description": "Book a day.",
                "properties": {"day": {"type": "string", "description": "The day"}},
                "required": ["day"],
                "url": "",
                "headers": {},
            }
        ],
    )
    call.session["tools"][0]["url"] = f"{stand.doubles}/tools/{key}/book"
    call.final_wait_s = 0.6
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(1.0)
    await phone.until_agent_stops(quiet_s=1.0)
    await phone.hang_up()
    report = await report_of(call)
    assert [name for name, _, _ in call.tools] == ["book"]
    assert said_by(report, "agent")[-1] == "Booked for Sunday."


async def _in_two_breaths(
    stand: Stand, first: str, second: str, gap_s: float, **over: object
) -> tuple[dict[str, object], object]:
    key, call = stand.call(
        "Very good.",
        "Anything else?",
        words=(first, second),
        first_words=HELLO,
        turn_taking={**WORDS, **over},
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.8)
    await asyncio.sleep(0.8 + gap_s)
    phone.say(0.8)
    await phone.until_agent_stops(quiet_s=1.5)
    await phone.hang_up()
    return await report_of(call), call


@pytest.mark.parametrize(
    ("first", "second"), [("I want it tomorrow and", "also on Sunday"), ("98480", "12345")]
)
async def test_a_pause_in_the_middle_is_not_answered(stand: Stand, first: str, second: str) -> None:
    report, call = await _in_two_breaths(stand, first, second, 0.9)
    assert said_by(report, "agent") == [HELLO, "Very good."]  # type: ignore[arg-type]
    assert call.asked[-1]["contents"][-1]["parts"][0]["text"] == f"{first} {second}"  # type: ignore[attr-defined]
    assert len(call.asked) == 1  # type: ignore[attr-defined]


async def test_on_silence_alone_the_pause_ends_the_turn(stand: Stand) -> None:
    _, call = await _in_two_breaths(stand, "I want it and", "on Sunday", 0.9, mode="timer")
    assert len(call.asked) == 2  # type: ignore[attr-defined]


async def test_a_caller_who_had_no_more_to_say_is_answered_after_the_wait(stand: Stand) -> None:
    key, call = stand.call("Yes?", words=("I want it and",), turn_taking=WORDS)
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.8)
    await phone.until_agent_stops()
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent")[-1] == "Yes?"
    assert 1200 <= report["timings"][0]["decided_ms"] - report["timings"][0]["heard_ms"] < 1500


async def test_the_model_is_asked_whether_the_caller_has_finished(stand: Stand) -> None:
    key, call = stand.call(
        "Like what?",
        "Two on Sunday.",
        words=("I would like", "two for Sunday"),
        turn_taking={**WORDS, "mode": "check"},
    )
    call.finished.extend(["MORE", "FINISHED"])
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.8)
    await asyncio.sleep(1.7)
    phone.say(0.8)
    await phone.until_agent_stops()
    await phone.hang_up()
    report = await report_of(call)
    assert call.checked == [
        f"Agent: {OPENING}\nCaller: I would like",
        f"Agent: {OPENING}\nCaller: I would like two for Sunday",
    ]
    assert said_by(report, "agent")[1:] == ["Two on Sunday."]
    answered = [c["contents"][-1]["parts"][0]["text"] for c in call.asked]
    assert answered[-1] == "I would like two for Sunday"
    assert report["spend"]["input_tokens"] == 1000 * len(call.asked) + 240


async def test_a_check_that_does_not_answer_holds_nobody_up(stand: Stand) -> None:
    key, call = stand.call("Yes.", words=("are you open",), turn_taking={**WORDS, "mode": "check"})
    call.finished_wait_s = 5.0
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.8)
    await phone.until_agent_speaks(2.6)


async def test_listening_never_stops_the_agent_and_wait_does(stand: Stand) -> None:
    key, call = stand.call(
        LONG,
        "Sorry, go on.",
        words=("your hours", "haan ji haan ji okay", "wait"),
        turn_taking=WORDS,
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_speaks()
    await asyncio.sleep(0.8)
    turns = len(phone.clears)
    phone.say(0.9)
    await asyncio.sleep(1.9)
    assert len(phone.clears) == turns, "three words, and the agent went on"
    phone.say(0.5)
    await asyncio.sleep(0.9)
    assert len(phone.clears) == turns + 1, "one word, and it stopped"
    await phone.until_agent_stops()
    await phone.hang_up()
    report = await report_of(call)
    assert " ".join(said_by(report, "caller")) == "your hours haan ji haan ji okay wait"
    assert report["interruptions"] == 1
    assert len(call.asked) == 2


async def _over_the_end(stand: Stand, words: str) -> tuple[dict[str, object], CallWorld]:
    """Somebody says `words` while the agent says the last of its line."""
    key, call = stand.call(LONG, "Then nine it is.", words=("your hours", words))
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_speaks()
    await asyncio.sleep(LONG.index("except") / VOICE_CHARS_PER_S)
    phone.say(1.6)
    await phone.until_agent_stops(quiet_s=1.2)
    await phone.hang_up()
    return await report_of(call), call


async def test_the_agents_own_voice_coming_back_is_not_the_caller(stand: Stand) -> None:
    report, call = await _over_the_end(stand, "the second Sunday of the")
    assert said_by(report, "agent") == [OPENING, LONG]
    assert said_by(report, "caller") == ["your hours"], "nobody said it"
    assert len(call.asked) == 1


async def test_a_caller_who_repeats_what_was_offered_is_answered(stand: Stand) -> None:
    report, call = await _over_the_end(stand, "nine in the morning")
    assert said_by(report, "caller") == ["your hours", "nine in the morning"]
    assert said_by(report, "agent")[-1] == "Then nine it is."
    assert len(call.asked) == 2


async def test_a_sound_with_no_words_does_not_stop_the_agent(stand: Stand) -> None:
    key, call = stand.call(words=("",), manners={"interrupt_words": 1})
    phone = await stand.phone(key)
    await phone.until_agent_speaks()
    await asyncio.sleep(0.4)
    phone.say(0.4)
    await phone.until_agent_stops()
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent") == [OPENING] and not phone.clears


@pytest.mark.parametrize("over_the_agent", [True, False])
async def test_words_taken_back_leave_no_silence_where_they_stopped_the_agent(
    stand: Stand, over_the_agent: bool
) -> None:
    """The recogniser shows words and ends with none. The agent had stopped for them, and three
    seconds went by before anything was said; on a quiet line they are asked to say it again, as
    anybody is who spoke and was not understood (D-1358)."""
    key, call = stand.call(
        LONG, "Yes, I am here.", words=("when do you open", "hello are you there")
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_speaks()
    if over_the_agent:
        await asyncio.sleep(1)
    else:
        await phone.until_agent_stops()
    call.empty_finals = 1
    phone.say(1.0)
    await asyncio.sleep(1.0)
    stopped, sent = time.monotonic(), len(phone.received)
    with suppress(TimeoutError):
        async with asyncio.timeout(4.5):
            while len(phone.received) == sent:  # noqa: ASYNC110 - the phone keeps a buffer
                await asyncio.sleep(0.01)
    waited = time.monotonic() - stopped
    assert waited < 1.2
    if not over_the_agent:
        await phone.until_agent_stops()
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "caller")[1:] == (["hello are you there"] if over_the_agent else [])
    if not over_the_agent:
        assert said_by(report, "agent")[-1] == voice_lines.said("say_again", "te-IN").text


async def test_a_noise_that_goes_on_does_not_hold_the_answer_back(stand: Stand) -> None:
    key, call = stand.call(
        "We are.", words=("are you open",), turn_taking={**WORDS, "noise_wait_ms": 900}
    )
    call.noisy = True
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(1.0)
    await phone.until_agent_speaks(3.0)
    await phone.until_agent_stops()
    call.noisy = False
    await asyncio.sleep(0.6)
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "caller") == ["are you open"], "once, though the final words came later"
    assert len(call.asked) == 1


@pytest.mark.parametrize(
    ("partial", "final", "left"),
    [
        ("are you open", "Are you open?", ""),
        ("book twentyfive", "book twenty five", ""),
        ("book twenty five", "book twentyfive please", "please"),
        ("ఇరవై ఐదు కావాలి", "ఇరవైఐదు కావాలి", ""),
        ("are you open", "are you open on Sunday", "on Sunday"),
        ("are you open today", "are you", ""),
        ("", "are you open", "are you open"),
    ],
)
def test_what_was_answered_is_told_from_what_came_after_it(
    partial: str, final: str, left: str
) -> None:
    words = final.split()
    assert " ".join(words[answered_words(words, partial) :]) == left


async def test_words_written_otherwise_in_the_end_are_not_answered_twice(stand: Stand) -> None:
    key, call = stand.call(
        "Kept.", words=("keep twenty five",), turn_taking={**WORDS, "noise_wait_ms": 700}
    )
    call.noisy, call.partial_words = True, "keep twentyfive"
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.5)
    await phone.until_agent_stops()
    call.noisy = False
    await asyncio.sleep(1.5)
    report = await _over(call, phone)
    assert said_by(report, "caller") == ["keep twentyfive"]
    assert len(call.asked) == 1


CHOICE = "We have a place in the morning and one later on. Morning or evening?"


@pytest.mark.parametrize("word", ["evening", "haan"])
async def test_a_word_over_the_end_of_a_question_is_answered_through_a_noise(
    stand: Stand, word: str
) -> None:
    key, call = stand.call(
        CHOICE,
        "Done.",
        words=("book me in", word),
        turn_taking=WORDS,
        manners={"nudge_after_s": 3, "nudge_count": 1, "nudge_phrase": "Are you there?"},
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.8)
    await phone.until_agent_speaks()
    await asyncio.sleep(len(CHOICE) / VOICE_CHARS_PER_S - 1.2)
    call.noisy = True
    phone.say(0.4)
    await phone.until_agent_stops()
    stopped = time.monotonic()
    await phone.until_agent_speaks(3.0)
    assert time.monotonic() - stopped < 2.0
    await phone.until_agent_stops()
    call.noisy = False
    await asyncio.sleep(0.8)
    report = await _over(call, phone)
    assert said_by(report, "agent")[1:] == [CHOICE, "Done."], "and nobody asks if they are there"
    assert said_by(report, "caller") == ["book me in", word], "once, though it came twice"
    assert len(call.asked) == 2


async def test_nobody_is_asked_if_they_are_there_while_their_words_wait(stand: Stand) -> None:
    key, call = stand.call(
        "Yes.",
        words=("are you open",),
        turn_taking={**WORDS, "noise_wait_ms": 5000},
        manners={"nudge_after_s": 3, "nudge_count": 1, "nudge_phrase": "Are you there?"},
    )
    call.noisy = True
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.8)
    await phone.until_agent_stops(quiet_s=1.0)
    report = await _over(call, phone)
    assert said_by(report, "agent") == [OPENING, "Yes."]


async def test_a_word_in_the_middle_of_a_line_is_not_answered_through_a_noise(
    stand: Stand,
) -> None:
    key, call = stand.call(
        LONG, words=("your hours", "okay"), turn_taking={**WORDS, "noise_wait_ms": 700}
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.6)
    await phone.until_agent_speaks()
    call.noisy = True
    phone.say(0.4)
    await phone.until_agent_stops(quiet_s=1.5)
    report = await _over(call, phone)
    assert said_by(report, "agent") == [OPENING, LONG]
    assert said_by(report, "caller") == ["your hours", "okay"]
    assert len(call.asked) == 1


async def test_after_an_unanswered_question_they_are_asked_if_they_are_there(
    stand: Stand,
) -> None:
    key, call = stand.call(
        "Which day suits you?",
        first_words="Hello. What day shall I book?",
        manners={
            "reask_after_ms": 1500,
            "nudge_after_s": 4,
            "nudge_count": 1,
            "nudge_phrase": "Are you there?",
            "end_after_silence_s": 10,
        },
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    asked_at = phone.last_sound_at
    await phone.until_agent_speaks(4.0)
    assert 1.4 < time.monotonic() - asked_at < 2.6
    await phone.until_agent_stops()
    await asyncio.sleep(2)
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent") == ["Hello. What day shall I book?", "ఉన్నారా అండి?"]
    assert not call.asked, "the question is not put again, and the model is not asked for one"


@pytest.mark.parametrize(
    ("ends_after_s", "asked_after_s"), [(20, 10.0), (14, 10.0), (12, 6.0), (10, 5.0)]
)
def test_they_are_asked_before_a_silent_line_closes(
    ends_after_s: int, asked_after_s: float
) -> None:
    """The check comes first, and leaves the time a nudge leaves (`nudge_answer_ms`)."""
    session = VoiceSession(
        **session_for("x", "http://x", manners={"end_after_silence_s": ends_after_s})
    )
    conductor = Conductor.__new__(Conductor)
    conductor._manners = session.manners
    assert conductor._presence_wait_ms(10_000) == asked_after_s * 1000
    assert asked_after_s + session.manners.nudge_answer_ms / 1000 <= ends_after_s


async def test_nothing_is_asked_again_after_a_statement(stand: Stand) -> None:
    key, call = stand.call(first_words="We are closed today.", manners={"reask_after_ms": 500})
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    await asyncio.sleep(1.5)
    await phone.hang_up()
    await report_of(call)
    assert not call.asked


async def test_the_office_sounds_through_the_call_and_counts_as_nobodys_words(
    stand: Stand,
) -> None:
    key, call = stand.call(
        "We close at six.",
        words=("when do you close",),
        manners={"background_sound": "office", "background_volume_pct": 15},
    )
    phone = await stand.phone(key)
    await asyncio.sleep(len(OPENING) / VOICE_CHARS_PER_S + 1.5)
    phone.say(1.0)
    await asyncio.sleep(3.5)
    await phone.hang_up()
    report = await report_of(call)
    assert said_by(report, "agent") == [OPENING, "We close at six."]
    opening = report["turns"][0]
    heard_s = (opening["end_ms"] - opening["start_ms"]) / 1000
    assert heard_s == pytest.approx(len(OPENING) / VOICE_CHARS_PER_S, abs=0.4)
    assert 0 < report["timings"][0]["first_audio_ms"] < 1500
    assert phone.heard_seconds > 6.0, "the line is never silent"
    pieces = np.frombuffer(bytes(phone.received), dtype=np.int16).astype(float)
    levels = [np.abs(pieces[at : at + RATE // 5]).mean() for at in range(0, len(pieces), RATE // 5)]
    assert min(levels[:-1]) > 50


async def test_a_long_look_up_is_not_silent(stand: Stand) -> None:
    key, call = stand.call(
        Reply(["Let me see. "], calls=[("look", {})]),
        "It is here.",
        words=("is it here",),
        manners={
            "filler_lines": ["One moment.", "Still looking."],
            "filler_after_ms": 800,
            "filler_repeat_ms": 900,
        },
        tools=[
            {
                "name": "look",
                "description": "Look.",
                "properties": {},
                "required": [],
                "url": "",
                "headers": {},
            }
        ],
    )
    call.session["tools"][0]["url"] = f"{stand.doubles}/tools/{key}/look"
    call.session["turn_taking"] = {"early_answers": False}
    call.tool_wait_s = 4.0
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    phone.say(0.8)
    await phone.until_agent_stops(quiet_s=2.0)
    await phone.hang_up()
    report = await report_of(call)
    said = " ".join(said_by(report, "agent")[1:])
    assert said == "Let me see. One moment. Still looking. It is here."


@pytest.mark.parametrize("voice", ["sarvam", "cartesia"])
async def test_the_voice_follows_the_caller_to_another_language(stand: Stand, voice: str) -> None:
    key, call = stand.call(
        "आपका order ready है।",
        words=("मेरा order",),
        voice=voice,
        first_words="నమస్కారం అండి, చెప్పండి.",
        speaking={"other_languages": ["hi-IN", "en-IN"], "read_numbers_as": "en-IN"},
    )
    phone = await stand.phone(key)
    await phone.until_agent_stops()
    told = "language_code" if voice == "sarvam" else "language"
    assert call.speech_config[told] == "te-IN"
    phone.say(0.8)
    await phone.until_agent_stops()
    assert call.speech_config[told] == "hi-IN"
    if voice == "cartesia":
        # How figures are read was said of Telugu alone.
        assert "normalization" not in call.speech_config
    await phone.hang_up()
