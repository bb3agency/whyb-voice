"""What our call loop does with a sentence that would be a mistake, one kind at a time, and what is
kept of it. Whole recorded calls are `speech_stops_replay_test.py`'s."""

from __future__ import annotations

import uuid
from collections.abc import Sequence
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.agents.call_mistakes import LESSONS, mistakes_in
from apps.api.agents.speech_stops import keep_speech_stops, speech_stops_by_kind
from apps.api.agents.turn_checks import without_lines
from apps.api.core.platform_config import LIVE, applies_rule
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import admin_session, tenant_session
from apps.api.engine import voice_sessions
from apps.api.engine.voice_parts import one_report
from apps.api.ops.config_catalog import FIELD_META
from sqlalchemy import text
from tests.conftest import create_org_with_receptionist
from tests.own_loop_pipecat_settings_test import session as built_session
from tests.speech_stops_replay import Line
from whyb_shared import call_words, spoken_style
from whyb_shared.call_script import (
    CallScript,
    ConversationStage,
    ProcedureStep,
    check_wait,
    compile_call_script,
    compiled_waits,
)
from whyb_shared.said_aloud import Wording
from whyb_shared.speech_stops import (
    HANDLING,
    LISTEN_MARK,
    NOTE_MAX_CHARS,
    SAY_AGAIN_MARK,
    Note,
    OpenStep,
    ReplyGate,
    SpeechRules,
    SpeechStop,
    SpeechWatch,
    Spoken,
    without_brackets,
)
from whyb_shared.spoken_guard import spoken_swapped
from whyb_shared.spoken_style import PublishedEntry, PublishedLanguage
from whyb_shared.voice_session import CallReport

OPENING = "Hello, this is Asha from the shop. Can we talk now?"
OFF = SpeechRules(repeats=False, steps=False, wording=False, guesses=False)


def talk(*lines: str, opening: str = OPENING) -> list[Spoken]:
    """The opening, then caller and agent in turn."""
    said = [Spoken("agent", opening)]
    for at, line in enumerate(lines):
        said.append(Spoken("agent" if at % 2 else "caller", line))
    return said


def watching(rules: SpeechRules | None = None, **over: Any) -> SpeechWatch:
    return SpeechWatch(rules or SpeechRules(), language="en-IN", **over)


def reply(spoken: Sequence[Spoken], *sentences: str, rules: SpeechRules | None = None) -> Reply:
    watch = watching(rules)
    gate = watch.reply(spoken)
    said = [text for sentence in sentences for text in gate.offer(sentence)]
    return Reply(watch, gate, said)


class Reply:
    def __init__(self, watch: SpeechWatch, gate: ReplyGate, said: list[str]) -> None:
        self.watch, self.gate, self.said = watch, gate, said
        #: Whether the loop asks for another answer, read before the reply is closed.
        self.asks_again = gate.needs_another or gate.only_reacted
        self.why = gate.held_kind
        self.whole = [*said, *gate.close()]

    def stopped(self, kind: str) -> bool:
        return any(s.kind == kind and s.action == "dropped" for s in self.watch.stops())


# --- every kind has an answer ------------------------------------------------------------


def test_every_kind_counted_on_calls_has_a_way_it_is_stopped_or_a_reason_it_is_not() -> None:
    assert set(HANDLING) == set(LESSONS) and len(HANDLING) == 36
    for kind, handling in HANDLING.items():
        assert handling.why, kind
        assert bool(handling.ways) == (handling.group is not None), kind


# --- dropped -----------------------------------------------------------------------------

PRICE = "The room is on the first floor with a balcony."


@pytest.mark.parametrize(
    ("kind", "spoken", "written", "said"),
    [
        pytest.param(
            "said_again",
            talk("I see", PRICE, "that is nice"),
            [PRICE, "Shall I book it for you?"],
            ["Shall I book it for you?"],
            id="a line said before",
        ),
        pytest.param(
            "restated",
            talk("I see", PRICE, "that is nice"),
            ["The room with a balcony is on the first floor.", "Shall I book it?"],
            ["Shall I book it?"],
            id="the last point in the same words",
        ),
        pytest.param(
            "repeated_turn",
            talk("that is all"),
            ["Thank you for calling.", "Goodbye.", "Thanks, bye."],
            ["Thank you for calling.", "Goodbye."],
            id="a second goodbye",
        ),
        pytest.param(
            "repeated_turn",
            talk("okay"),
            ["I will call you on Monday at ten thirty.", "Monday at ten thirty."],
            ["I will call you on Monday at ten thirty."],
            id="a figure heard in the same reply",
        ),
        pytest.param(
            "opened_again",
            talk("yes tell me"),
            ["Namaste, which area are you looking in?"],
            ["which area are you looking in?"],
            id="a second greeting",
        ),
        pytest.param(
            "same_opening",
            talk(
                "two rooms", "Okay, which area?", "near the lake", "Okay, by when?", "in two months"
            ),
            ["Okay, I will note that down."],
            ["I will note that down."],
            id="the same reaction a third time",
        ),
        pytest.param(
            "same_opening",
            talk(
                "two rooms",
                "Great, which area?",
                "near the lake",
                "Sure, by when?",
                "in two months",
            ),
            ["Perfect.", "Is it for your family?"],
            ["Is it for your family?"],
            id="a reaction of its own after two others",
        ),
        pytest.param(
            "offered_more_too_soon",
            talk("my name is Ravi", "Noted. Anything else?", "it is for my mother"),
            ["I have written that down.", "Is there anything else?"],
            ["I have written that down."],
            id="a second anything else",
        ),
        pytest.param(
            "asked_done_too_soon",
            talk("okay"),
            ["Tap the menu.", "Did it open?"],
            ["Tap the menu."],
            id="asked if it is done at once",
        ),
        pytest.param(
            "asks_when_done",
            talk("okay"),
            ["Tap the menu.", "Tell me when it is done."],
            ["Tap the menu."],
            id="asked to say when it is done",
        ),
        pytest.param(
            "several_actions",
            talk("okay"),
            ["Open Chrome.", "Type the address of our site.", "Tap the search button."],
            ["Open Chrome."],
            id="the next step waits",
        ),
        pytest.param(
            "caller_line",
            talk("I want chilli"),
            ["Do you want whole chilli or powder?", "Powder.", "How much of it?"],
            ["Do you want whole chilli or powder?"],
            id="its answer to its own question",
        ),
        pytest.param(
            "suggested_answer",
            talk("no I did not"),
            ["Why have you not started the app?", "Was it hard to start the app?"],
            ["Why have you not started the app?"],
            id="a guess at the answer",
        ),
        pytest.param(
            "goodbye_while_asking",
            talk("what time do you open?"),
            ["We open at nine.", "Thank you, goodbye."],
            ["We open at nine."],
            id="a goodbye to a caller who asked",
        ),
        pytest.param(
            "brackets",
            talk("okay"),
            ["(Waiting for your reply.)", "Which area?"],
            ["Which area?"],
            id="a direction to itself",
        ),
    ],
)
def test_a_sentence_that_would_be_a_mistake_is_not_said(
    kind: str, spoken: list[Spoken], written: list[str], said: list[str]
) -> None:
    done = reply(spoken, *written)
    assert done.whole == said
    assert done.stopped(kind)
    assert not done.asks_again
    # Off, every sentence is said as it was written.
    assert reply(spoken, *written, rules=OFF).whole == written


# --- never dropped -----------------------------------------------------------------------


@pytest.mark.parametrize(
    ("spoken", "written"),
    [
        pytest.param(
            talk("I see", "The rent is nine thousand rupees a month.", "oh okay then"),
            ["The rent is nine thousand rupees a month.", "Shall I book it?"],
            id="a price",
        ),
        pytest.param(
            talk("I see", "We are open until 9 pm every day.", "my name is Ravi"),
            ["We are open until 9 pm every day.", "Shall I book it?"],
            id="a time",
        ),
        pytest.param(
            talk("tell me", PRICE, "say that again please"), [PRICE], id="asked to repeat"
        ),
        pytest.param(talk("tell me", PRICE, "what?"), [PRICE], id="did not hear"),
        pytest.param(
            talk("tell me", PRICE, "which floor is the room on?"), [PRICE], id="an answer"
        ),
        pytest.param(
            talk("hi", "I am an AI assistant of the shop.", "so you are an AI"),
            ["Yes.", "I am an AI assistant of the shop."],
            id="the answer about being an AI",
        ),
        pytest.param(
            talk("hi", "This call is recorded for quality.", "so it is recorded"),
            ["This call is recorded for quality."],
            id="the answer about being recorded",
        ),
        pytest.param(
            talk("okay", "The shop is open on Sunday for you.", "I will come on Sunday then"),
            ["The shop is not open on Sunday for you.", "Shall we say Monday?"],
            id="a correction of one word",
        ),
        pytest.param(
            talk("okay"), ["Tap Share.", "Do not tap Delete."], id="a warning beside the step"
        ),
        pytest.param(
            talk("tell me all the steps"), ["Open Chrome.", "Type the address."], id="asked for all"
        ),
        pytest.param(
            talk("saved", "Now tap the Save button there.", "saved it", "Add the next one.", "yes"),
            ["Now tap the Save button there."],
            id="the same step for another form",
        ),
        pytest.param(
            talk("so you open on Sundays, right?", "Yes, we do.", "till late?", "Yes, till nine."),
            [],
            id="nothing",
        ),
        pytest.param(
            talk("a", "Yes, sure.", "b", "Yes, sure we do.", "is the shop open on Sunday?"),
            ["Yes, it is open."],
            id="yes to a question",
        ),
        pytest.param(talk("that is all"), ["Thank you, Ravi.", "Goodbye, Ravi."], id="one close"),
        pytest.param(
            talk("okay bye"),
            ["Thank you for calling.", "Thank you, your table is under Ravi."],
            id="thanks that says something new",
        ),
    ],
)
def test_what_the_caller_needs_is_always_said(spoken: list[Spoken], written: list[str]) -> None:
    assert reply(spoken, *written).whole == written


def test_what_a_tool_found_is_said_though_it_was_said_before() -> None:
    spoken = talk("is it free", PRICE, "check again for me okay")
    found = [*spoken, Spoken("agent", "Let me look."), Spoken("tool", "")]
    assert reply(found, PRICE).whole == [PRICE]


def test_a_line_the_caller_spoke_over_may_be_said_again() -> None:
    spoken = [Spoken("agent", OPENING), Spoken("caller", "hm"), Spoken("agent", PRICE, cut=True)]
    assert reply([*spoken, Spoken("caller", "go on I am here")], PRICE).whole == [PRICE]


# --- asked again -------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("why", "spoken", "written"),
    [
        ("said_again", talk("I see", PRICE, "that is nice"), [PRICE]),
        (
            "asked_again",
            talk("okay", "Which area do you want?", "okay"),
            ["Which area do you want?"],
        ),
        (
            "asked_answered",
            talk("okay", "Which part of the city suits you?", "near the lake"),
            ["Which part of the city suits you, Madhapur side?"],
        ),
        ("offered_more_too_soon", talk("that's all"), ["Do you need anything else?"]),
        ("goodbye_while_asking", talk("when do you open?"), ["Goodbye."]),
    ],
)
def test_the_model_is_asked_again_only_when_nothing_is_left(
    why: str, spoken: list[Spoken], written: list[str]
) -> None:
    done = reply(spoken, *written)
    assert done.said == [] and done.asks_again and done.why == why
    assert written[0] in done.gate.again_note() or done.gate.held_kind == ""
    # With no other answer the original is said: never silence.
    assert done.whole == written
    second = done.gate.second()
    assert second.offer(written[0]) == [] and not second.needs_another, "never a third time"
    off = reply(spoken, *written, rules=SpeechRules(ask_again=False))
    assert not off.asks_again and off.whole == written


def test_a_question_put_again_beside_something_new_is_said_with_it() -> None:
    spoken = talk("okay", "Which area do you want?", "okay")
    written = ["Which area do you want?", "We have rooms near the lake."]
    assert reply(spoken, *written).whole == written


def test_a_bare_reaction_is_said_and_followed_up() -> None:
    done = reply(talk("my name is Ravi"), "Okay.")
    assert done.said == ["Okay."] and done.asks_again
    assert "only reacted" in done.gate.again_note()
    for busy in (
        talk("one minute please"),
        talk("is it okay?"),
        talk("okay bye"),
        talk("okay", "Tap the menu.", "I am doing it"),
    ):
        assert not reply(busy, "Okay.").asks_again


# --- notes -------------------------------------------------------------------------------

STEPS = [
    OpenStep(action="Tap Register", wait_for="The form is open"),
    OpenStep(action="Tap Submit", wait_for="They see a tick mark"),
]


def _on_a_step(said: str) -> str:
    watch = watching(SpeechRules(steps_waiting=STEPS))
    gate = watch.reply(talk("ready"))
    gate.offer("Tap Register.")
    gate.over()
    note = watch.note(talk("ready", "Tap Register.", said))
    return note.text if note else ""


def test_the_model_is_told_which_step_is_open_and_what_it_waits_for() -> None:
    bare = _on_a_step("okay")
    assert "Tap Register" in bare and "The form is open" in bare
    assert "do not give the next step" in bare
    shown = _on_a_step("a form came up")
    assert "If they show it, give the next step, one only" in shown
    assert _on_a_step("say that again") == ""


def test_the_next_step_given_on_a_bare_okay_is_held_and_asked_for_again() -> None:
    watch = watching(SpeechRules(steps_waiting=STEPS))
    gate = watch.reply(talk("ready"))
    gate.offer("Tap Register.")
    gate.over()
    gate = watch.reply(talk("ready", "Tap Register.", "okay"))
    assert gate.offer("Now tap Submit.") == []
    assert gate.needs_another and gate.held_kind == "moved_on_unconfirmed"
    assert gate.offer("What do you see on the screen?") == ["What do you see on the screen?"]


def test_a_step_the_caller_spoke_over_is_still_to_be_given() -> None:
    watch = watching(SpeechRules(steps_waiting=STEPS))
    gate = watch.reply(talk("ready"))
    gate.offer("Tap Register.")
    gate.over()
    cut = [*talk("ready"), Spoken("agent", "Tap", cut=True), Spoken("caller", "wait I am here")]
    note = watch.note(cut)
    assert note is not None and note.kinds == () and 'heard only "Tap"' in note.text
    assert "this step" not in note.text


@pytest.mark.parametrize(
    ("kind", "spoken", "words"),
    [
        ("opened_again", talk("yes go on"), "do neither again"),
        ("picked_for_them", talk("yes", "Okay.", "call me back later"), "which day and time"),
        (
            "picked_for_them",
            talk("a flat", "Do you want two or three rooms?", "the nice kind"),
            "pick none",
        ),
        ("guessed_place", talk("yes", "Tap the menu.", "where is it?"), "only if your steps"),
        (
            "ignored_change",
            talk("yes", "Choose Telugu there.", "I do not want Telugu, I want English"),
            "go back and change it",
        ),
        (
            "same_closing",
            talk(
                "a",
                "The rooms are nice, will you come?",
                "b",
                "We are near, so will you come?",
                "c",
            ),
            "other words",
        ),
    ],
)
def test_the_model_is_told_of_a_mistake_this_turn_invites(
    kind: str, spoken: list[Spoken], words: str
) -> None:
    note = watching().note(spoken)
    assert note is not None and kind in note.kinds and words in note.text
    assert len(note.text) <= NOTE_MAX_CHARS
    assert watching(OFF).note(spoken) is None


@pytest.mark.parametrize("placed", [False, True])
@pytest.mark.parametrize(
    "said", ["hello", "hello?", "are you there", "can you hear me", "హలో", "हैलो", "hold on", "bye"]
)
def test_a_caller_may_speak_before_the_agent_has_said_anything(said: str, placed: bool) -> None:
    """How a typed chat begins, and a practice caller. The hello of one had no note to be given, so
    "Try it" answered an owner's "hello" with an error and a whole run of tests was lost."""
    watch = SpeechWatch(SpeechRules(), language="en-IN", can_listen=True, placed=placed)
    note = watch.note([Spoken("caller", said)])
    if said not in ("hold on", "bye"):
        assert note is None


def test_a_reply_that_got_through_is_followed_by_one_line_and_once() -> None:
    watch = watching(given="We sell rooms. Open the menu.", can_search=True)
    spoken = talk("tell me", "Okay.", "I am new here")
    for sentence in ("We are new too.", "The shop is by the lake.", "Many people walk here."):
        assert (gate := watch.reply(spoken)).offer(sentence)
    gate = watch.reply(spoken)
    for sentence in ("We are new too.", "The shop is by the lake.", "Many people walk here."):
        gate.offer(sentence)
    gate.over()
    said = " ".join(gate._said)
    after = [*spoken, Spoken("agent", said), Spoken("caller", "that is good")]
    note = watch.note(after)
    assert note is not None and note.kinds == ("too_long",)
    watch.note_used(note)
    assert {(s.kind, s.action) for s in watch.stops()} == {("too_long", "noted")}
    gate = watch.reply(after)
    gate.offer("Shall I show you around?")
    gate.over()
    assert watch.note([*after, Spoken("agent", "Shall I?"), Spoken("caller", "yes do")]) is None


def test_the_founders_lines_are_said_as_he_gave_them() -> None:
    said = call_words.table("call_moments.said")
    written = {("te", m): lines for m, lines in said["te"].items() if lines}
    assert written == {
        ("te", "hello"): ("చెప్పండి.",),
        ("te", "there"): ("హా ఉన్నానండి.",),
        ("te", "hear_me"): ("హా, వినిపిస్తోందండి.",),
        ("te", "listening"): ("హా, వింటున్నానండి.",),
        ("te", "hold"): ("సరేనండి.",),
        ("te", "back"): ("హా, చెప్పండి.",),
        ("te", "let_me"): ("సరే, చెప్పండి.",),
    }, "the lines he approved, letter for letter, and none he did not"
    for (line,) in written.values():
        assert Wording("te-IN").line(line) == Wording("te-IN").reply(line) == line


@pytest.mark.parametrize(
    ("said", "line"),
    [
        ("హలో.", "చెప్పండి."),
        ("hello, are you there?", "హా ఉన్నానండి."),
        ("హలో, మీరు ఎక్కడ ఉన్నారు?", ""),
        ("okay", ""),
        ("can you hear me", "హా, వినిపిస్తోందండి."),
        ("are you listening", "హా, వింటున్నానండి."),
        ("ఒక్క నిమిషం", "సరేనండి."),
        ("లైన్‌లో ఉన్నారా?", "హా ఉన్నానండి."),
        ("హలో, నా మాట వినిపిస్తోందా?", "హా, వినిపిస్తోందండి."),
        ("ఆ, చెప్పండి.", ""),
        ("నేను చెప్పేది వినండి.", "సరే, చెప్పండి."),
        ("వినండి", "సరే, చెప్పండి."),
        ("ఒక్క నిమిషం, ధర ఎంత", ""),
    ],
)
def test_a_check_of_the_line_has_a_line_of_its_own(said: str, line: str) -> None:
    watch = watching()
    spoken = talk("a flat", "Near the lake?", said)
    assert watch.line_answer(spoken, "te-IN") == line
    assert watch.line_answer(spoken, "ta-IN") == "", "where nobody wrote one the model answers"
    if line:
        watch.line_said(line)
        again = watch.line_answer(spoken, "te-IN")
        assert again != line and bool(again) is (said != "ఒక్క నిమిషం")
    cut = [Spoken("agent", "Hello, this", cut=True), *spoken[1:]]
    assert watch.line_answer(cut, "te-IN") == "", "the notices in the opening were not heard"


ASKS = {
    "you_there": "ఉన్నారా అండి?",
    "hear_us": "నా మాట వినిపిస్తోందా అండి?",
    "you_break": "sorry అండి, మీ వాయిస్ కట్ అవుతోంది. మళ్ళీ చెప్తారా?",
    "louder_please": "కొంచెం గట్టిగా చెప్తారా అండి?",
    "say_again": "sorry అండి, మళ్ళీ చెప్తారా?",
    "clear_now": "ఇప్పుడు అర్థమైందా అండి?",
}


def test_what_the_agent_asks_is_in_the_founders_words_or_the_models() -> None:
    asks = call_words.table("call_moments.asks")
    assert {key: " ".join(lines) for key, lines in asks["te"].items()} == ASKS
    assert not any(lines for lines in asks["en"].values())
    for line in ASKS.values():
        assert Wording("te-IN").line(line) == Wording("te-IN").reply(line) == line


CHECKED_ONCE = talk("a flat", "Near the lake?", "హలో", "చెప్పండి.", "హలో హలో")


@pytest.mark.parametrize(
    ("spoken", "asks"),
    [
        pytest.param(CHECKED_ONCE, True, id="again after a whole answer"),
        pytest.param(CHECKED_ONCE[:4], False, id="the first check"),
        pytest.param(
            [*CHECKED_ONCE[:4], Spoken("agent", "చెప్పండి.", cut=True), CHECKED_ONCE[5]],
            False,
            id="the answer was not heard whole",
        ),
        pytest.param(
            [*CHECKED_ONCE[:5], Spoken("caller", "హలో ధర ఎంత")], False, id="a question with it"
        ),
        pytest.param(
            [*CHECKED_ONCE, Spoken("agent", ASKS["hear_us"]), Spoken("caller", "హలో")],
            False,
            id="asked already",
        ),
    ],
)
def test_can_you_hear_me_is_asked_only_of_one_who_checks_again(
    spoken: list[Spoken], asks: bool
) -> None:
    watch = SpeechWatch(SpeechRules(), language="te-IN")
    assert (watch.line_answer(spoken, "te-IN") == ASKS["hear_us"]) is asks
    note = watching().note(spoken)
    assert (note is not None and "ask once if they can hear you" in note.text) is asks


SCRAPS = talk("a flat", "We have two.", "that thing only there like before")


def test_what_was_not_understood_is_asked_for_once_and_then_otherwise() -> None:
    def told(spoken: list[Spoken], language: str) -> Note | None:
        return SpeechWatch(SpeechRules(), language=language, can_listen=True).note(spoken)

    first = told(SCRAPS, "te-IN")
    assert first is not None and first.may_say_again and SAY_AGAIN_MARK in first.text
    again = told([*SCRAPS, Spoken("agent", ASKS["say_again"]), SCRAPS[-1]], "te-IN")
    assert again is not None and not again.may_say_again and SAY_AGAIN_MARK not in again.text
    assert "the one part you missed" in again.text
    own_words = told(SCRAPS, "en-IN")
    assert own_words is not None and not own_words.may_say_again
    assert "never blaming the line" in own_words.text
    asked = told([*SCRAPS[:-1], Spoken("caller", "how much is that one")], "te-IN")
    assert asked is None or not asked.may_say_again, "a question is answered"


@pytest.mark.parametrize(
    "said",
    [
        "hello hello",
        "are you there",
        "how much is it",
        "please send it to me",
        "it is four of them",
        "my number is 98765",
        "okay",
        "one minute",
        "no thank you",
        "I did not hear that",
        "near the lake",
    ],
)
def test_silence_is_never_offered_where_an_answer_is_owed(said: str) -> None:
    spoken = talk("a flat", "Near the lake or the station?", said)
    watch = SpeechWatch(SpeechRules(), language="en-IN", can_listen=True)
    note = watch.note(spoken)
    assert note is None or (not note.may_listen and LISTEN_MARK not in note.text)


@pytest.mark.parametrize(
    ("said", "reply_", "asks"),
    [
        ("sorry I did not understand", "You pay once and keep it.", True),
        ("sorry I did not understand", "You pay once. Shall I book it?", False),
        ("sorry I did not understand", "Tap Register on the screen.", False),
        ("sorry I did not understand", "Okay.", False),
        ("అర్థం కాలేదు", "You pay once and keep it.", True),
        ("నాకు అర్థం కావట్లేదు అండి", "You pay once and keep it.", True),
        ("ఏమీ అర్థం కాలేదు", "You pay once and keep it.", True),
        ("అర్థమైంది", "You pay once and keep it.", False),
        ("I see", "You pay once and keep it.", False),
    ],
)
def test_is_it_clear_now_follows_only_an_explanation_to_one_who_was_lost(
    said: str, reply_: str, asks: bool
) -> None:
    spoken = talk("a flat", "It is a lease.", said)
    watch = SpeechWatch(SpeechRules(), language="te-IN")
    watch.note(spoken)
    assert (watch.ask_if_clear(spoken, reply_, "te-IN") == ASKS["clear_now"]) is asks
    later = [*spoken, Spoken("agent", f"{reply_} {ASKS['clear_now']}"), Spoken("caller", said)]
    assert watch.ask_if_clear(later, reply_, "te-IN") == "", "never twice running"


def test_they_are_back_only_after_a_wait() -> None:
    back = talk("a flat", "Near the lake?", "ఒక్క నిమిషం", "సరేనండి.", "ఇప్పుడు చెప్పండి.")
    assert watching().line_answer(back, "te-IN") == "హా, చెప్పండి."


@pytest.mark.parametrize(
    ("said", "words"),
    [("one minute please wait", "asked you to wait"), ("listen to me", "hear them out")],
)
def test_asked_to_wait_or_to_listen_the_agent_asks_nothing(said: str, words: str) -> None:
    spoken = talk("a flat", "Near the lake or the station?", said)
    note = watching().note(spoken)
    assert note is not None and words in note.text
    done = reply(spoken, "Sure, go ahead.", "Is it near the lake?")
    assert done.whole == ["Sure, go ahead."]


def test_a_question_they_asked_to_be_heard_out_on_is_dropped() -> None:
    question = "Near the lake or the station?"
    later = talk("a flat", question, "listen to me", "Go ahead.", "my uncle has a shop in town")
    assert reply(later, "That is good.", question).whole == ["That is good."]
    back = [*later[:-1], Spoken("caller", "it has to be near the station")]
    again = "Is it nearer to the lake or to the station?"
    assert reply(later, again).said == [] and reply(back, again).said == [again], "they came back"


def test_an_ordinary_turn_sends_nothing() -> None:
    plain = talk(
        "yes", "Which area do you want?", "near the lake", opening="Hello, how can I help?"
    )
    assert watching().note(plain) is None


# --- words -------------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("written", "said"),
    [
        ("Take the basic plan (500 rupees).", "Take the basic plan, 500 rupees."),
        ("Open the Play Store (Android) now.", "Open the Play Store, Android, now."),
        ("(Waiting for your reply.)", ""),
        ("[pause]", ""),
        ("(Five hundred rupees.)", "Five hundred rupees."),
        ("No brackets here.", "No brackets here."),
    ],
)
def test_brackets_go_and_what_they_held_stays(written: str, said: str) -> None:
    assert without_brackets(written) == said


def test_a_swap_that_ends_politely_does_not_say_the_polite_word_twice() -> None:
    formal, spoken = next(
        (f, s)
        for f, s in spoken_style.style_for("te-IN").word_swaps  # type: ignore[union-attr]
        if " " in s and not s.startswith("(")
    )
    polite = spoken.split()[-1]
    assert spoken_swapped(f"{formal} {polite}.", "te-IN") == f"{spoken}."


def test_a_thinking_line_is_not_how_the_agent_opens() -> None:
    assert without_lines("One moment. The price is ten.", ["One moment."]) == "The price is ten."
    assert without_lines("The price is ten.", ["One moment."]) == "The price is ten."
    turns = [("agent", OPENING)]
    for at in range(3):
        turns += [("caller", f"tell me more of part {at}"), ("agent", f"One moment. Part {at}.")]
    lines = [Line(i, who, words) for i, (who, words) in enumerate(turns)]
    assert "same_opening" in mistakes_in(lines, language="en-IN")
    fitted = [Line(t.idx, t.speaker, without_lines(t.text, ["One moment."])) for t in lines]
    assert "same_opening" not in mistakes_in(fitted, language="en-IN")


# --- what a call is sent -----------------------------------------------------------------


def test_the_steps_a_call_is_sent_are_the_ones_its_compiled_script_waits_at() -> None:
    steps = [
        ProcedureStep(action="Open Chrome."),
        ProcedureStep(action="Type shop.com", wait_for="The user confirms the page is open."),
        ProcedureStep(action="Tap Install", wait_for=check_wait("an icon on the screen")),
    ]
    stage = ConversationStage(id="a", name="Set up", instruction="Guide them.", procedure=steps)
    compiled = compile_call_script(CallScript(schema_version=2, stages=[stage]))
    waits = [("Type shop.com", "The page is open"), ("Tap Install", "an icon on the screen")]
    assert compiled_waits(compiled) == waits
    assert compiled_waits("We open at 10. Then we close at 9.") == []
    sent = voice_sessions.speech_rules(compiled).steps_waiting
    assert [(step.action, step.wait_for) for step in sent] == waits


SWITCHES = {
    "own_loop_stop_repeats": "repeats",
    "own_loop_stop_steps": "steps",
    "own_loop_stop_wording": "wording",
    "own_loop_stop_guesses": "guesses",
    "own_loop_ask_again": "ask_again",
}


@pytest.mark.parametrize(("setting", "rule"), SWITCHES.items())
def test_each_group_is_a_live_switch_that_is_on(
    monkeypatch: pytest.MonkeyPatch, setting: str, rule: str
) -> None:
    assert getattr(get_settings(), setting) is True
    assert applies_rule(setting).applies == LIVE and setting in FIELD_META
    assert getattr(built_session().speech, rule) is True
    monkeypatch.setattr(get_settings(), setting, False)
    assert getattr(built_session().speech, rule) is False


def test_the_waits_for_another_answer_are_live_settings(monkeypatch: pytest.MonkeyPatch) -> None:
    speech = built_session().speech
    assert (speech.ask_again_limit_ms, speech.ask_again_filler_ms) == (2000, 700)
    monkeypatch.setattr(get_settings(), "own_loop_ask_again_limit_ms", 1500)
    monkeypatch.setattr(get_settings(), "own_loop_ask_again_filler_ms", 400)
    speech = built_session().speech
    assert (speech.ask_again_limit_ms, speech.ask_again_filler_ms) == (1500, 400)
    for setting in ("own_loop_ask_again_limit_ms", "own_loop_ask_again_filler_ms"):
        assert applies_rule(setting).applies == LIVE and setting in FIELD_META


def test_the_founders_swaps_and_word_lists_go_with_every_call() -> None:
    shipped = built_session().word_swaps
    assert shipped.keys() == {"te-IN"} and len(shipped["te-IN"]) > 50
    retired = shipped["te-IN"][0][0]
    entries = {
        ("swap", "zzqword"): PublishedEntry(
            {"formal": "zzqword", "spoken": "send", "in_prompt": False, "in_speech": True},
            approved=True,
        ),
        ("swap", retired): PublishedEntry(None, approved=True),
    }
    try:
        spoken_style.install_published({"te-IN": PublishedLanguage(entries=entries)})
        swaps = built_session().word_swaps["te-IN"]
        assert ("zzqword", "send") in swaps and retired not in {formal for formal, _ in swaps}
        call_words.install({"turn_checks._OFFERS_MORE": "zzqmore"})
        assert built_session().edited_words == {"turn_checks._OFFERS_MORE": "zzqmore"}
    finally:
        spoken_style.install_published(None)
        call_words.install(None)
    assert built_session().edited_words == {}


def test_lists_too_long_to_send_leave_the_loop_on_its_own(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(voice_sessions, "EDITED_WORDS_MAX", 1)
    assert built_session().edited_words is None


# --- what is kept ------------------------------------------------------------------------


def _report(part: int, **over: Any) -> CallReport:
    ended = datetime.now(UTC) + timedelta(seconds=part)
    return CallReport(
        engine_call_id="pipecat:t:c",
        carrier_call_id="x",
        end_reason="agent_finished",
        answered_at=ended - timedelta(seconds=30),
        ended_at=ended,
        prompt_sha256="0",
        part=part,
        **over,
    )


def test_the_parts_of_a_call_are_counted_together() -> None:
    again = SpeechStop(kind="said_again", action="dropped", count=2)
    noted = SpeechStop(kind="too_long", action="noted", count=1)
    whole = one_report(
        [
            _report(0, speech_stops=[again], fillers=["One moment."], second_answers_asked=1),
            _report(1, speech_stops=[again, noted], fillers=["One moment."]),
        ]
    )
    assert whole.speech_stops == [again.model_copy(update={"count": 4}), noted]
    assert whole.fillers == ["One moment."] and whole.second_answers_asked == 1


async def _call_of_a_client(stops: list[SpeechStop], started: datetime) -> tuple[uuid.UUID, Any]:
    made = await create_org_with_receptionist(
        name="Stopped Estates",
        slug=f"stp-{uuid.uuid4().hex[:8]}",
        vertical_template="real_estate",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant, call = uuid.UUID(str(made["id"])), uuid7()
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "started_at, created_at, updated_at) VALUES (:id, :t, :a, :e, 'inbound', "
                "'completed', :s, now(), now())"
            ),
            {"id": call, "t": tenant, "a": made["agent_id"], "e": f"e{call}", "s": started},
        )
        # Twice, as a call read again is.
        await keep_speech_stops(session, call_id=call, stops=stops)
        await keep_speech_stops(session, call_id=call, stops=stops)
        await keep_speech_stops(session, call_id=call, stops=[])
    return tenant, call


@pytest.mark.rls
async def test_the_board_counts_every_clients_stops_and_a_client_sees_only_its_own() -> None:
    now = datetime.now(UTC)
    since = now - timedelta(minutes=5)
    async with admin_session() as session:
        before = await speech_stops_by_kind(session, since)
    dropped = SpeechStop(kind="said_again", action="dropped", count=2)
    retried = SpeechStop(kind="said_again", action="retried", count=1)
    noted = SpeechStop(kind="too_long", action="noted", count=7)
    one, _ = await _call_of_a_client([dropped, noted], now)
    _, theirs = await _call_of_a_client([retried], now)
    await _call_of_a_client([dropped], now - timedelta(days=2))

    async with admin_session() as session:
        after = await speech_stops_by_kind(session, since)
    assert after["said_again"] - before.get("said_again", 0) == 3
    assert after.get("too_long", 0) == before.get("too_long", 0), "a reminder is not a stop"
    async with tenant_session(one) as session:
        seen = await session.execute(
            text("SELECT count(*) FROM calls WHERE id = :c AND speech_stops IS NOT NULL"),
            {"c": theirs},
        )
        assert seen.scalar_one() == 0
        mine = await session.execute(text("SELECT speech_stops FROM calls"))
        assert mine.scalar_one() == [dropped.model_dump(), noted.model_dump()]


# --- who, why and what for (D-1171) ------------------------------------------------------


@pytest.mark.parametrize(
    ("said", "only"),
    [
        ("who are you, you rang me", True),
        ("what would I do with it, what for?", True),
        ("what is this?", True),
        ("ఏంటి అసలు మీరు ఎవరు? నాకు ఫోన్ చేశారు, నేను కట్ చేశాను.", True),
        ("నేనేం చేస్తాను, ఇంకెందుకండి?", True),
        ("मुझे क्यों?", True),
        ("why is it not opening?", False),
        ("ఇది ఎందుకు ఓపెన్ అవ్వట్లేదు?", False),
        ("ఎందుకంటే నాకు టైం లేదు", False),
        ("what is that button", False),
        ("who are you? how much is it?", False),
        ("how do I install it?", False),
        ("நீங்கள் யார்?", False),
    ],
)
def test_who_why_and_what_for_are_told_from_a_wish_for_help(said: str, only: bool) -> None:
    spoken = talk(said)
    note = watching().note(spoken)
    assert (note is not None and "answer just that" in note.text) is only


WHO = talk("who are you, you rang me")


@pytest.mark.parametrize(
    ("written", "said"),
    [
        (["We repair cycles.", "Is yours a road or a city cycle?"], ["We repair cycles."]),
        (["We repair cycles.", "Now open the app."], ["We repair cycles."]),
        # What is only told is said, however it names a thing they could do.
        (
            ["We repair cycles.", "You can open the list on any phone."],
            ["We repair cycles.", "You can open the list on any phone."],
        ),
        (
            ["I am an AI assistant of the shop.", "This call is recorded."],
            ["I am an AI assistant of the shop.", "This call is recorded."],
        ),
        # With nothing else the reply is not swallowed.
        (["Is yours a road or a city cycle?"], ["Is yours a road or a city cycle?"]),
    ],
)
def test_behind_that_answer_nothing_is_asked_or_given_to_do(
    written: list[str], said: list[str]
) -> None:
    assert reply(WHO, *written).whole == said


def test_a_reply_that_only_asks_is_asked_for_again_with_the_reason() -> None:
    gate = watching().reply(WHO)
    assert gate.offer("Is yours a road or a city cycle?") == []
    assert gate.needs_another and "does not answer them" in gate.again_note()


def test_a_why_in_the_middle_of_a_step_leaves_the_step_alone() -> None:
    watch = watching(SpeechRules(steps_waiting=STEPS))
    gate = watch.reply(talk("ready"))
    gate.offer("Tap Register.")
    gate.over()
    spoken = talk("ready", "Tap Register.", "what for?")
    gate = watch.reply(spoken)
    said = [s for t in ("It opens your account.", "Tap Register.") for s in gate.offer(t)]
    assert said == ["It opens your account.", "Tap Register."]


@pytest.mark.parametrize(
    ("said", "kept"),
    [
        ("no actually I am not interested, I do not need it at all", False),
        ("లేదు యాక్చువల్లీ నాకు ఇంట్రెస్ట్ లేదండి, నాకు అవసరం లేదు అది.", False),
        ("కట్ చేయండి కాల్.", False),
        ("I am not interested in that one, what else do you have?", True),
        ("you people put some fee on it, I have heard", True),
    ],
)
def test_the_agent_may_hang_up_on_a_no_however_long_it_is(said: str, kept: bool) -> None:
    assert watching().ends_too_soon(talk("who is this", "We repair cycles.", said)) is kept


# --- an offer that was passed over (22 Dec 2026) -------------------------------------------

HELP = "Do you need help installing the app?"
HELP_SAID = "If you need help installing the app, tell me and I will guide you."


def test_an_offer_passed_over_is_not_heard_again_as_a_question_or_a_statement() -> None:
    spoken = talk("you rang me yesterday", HELP, "So this is just a promotion, is it?")
    for again in (HELP_SAID, "Shall I help you with installing it?"):
        got = reply(spoken, "It is free for every farmer.", again)
        assert got.whole == ["It is free for every farmer."]
        assert got.stopped("asked_again")


def test_a_reply_that_is_only_the_offer_is_asked_for_again() -> None:
    gate = watching().reply(talk("hello", HELP, "Is there some fee on it?"))
    assert gate.offer(HELP_SAID) == [] and gate.needs_another
    assert "an offer they have passed over" in gate.again_note()


def test_the_model_is_told_which_offer_to_let_be() -> None:
    note = watching().note(talk("hello", HELP, "Is there some fee on it?"))
    assert note is not None and HELP in note.text and "Do not offer" in note.text
    taken = watching().note(talk("hello", HELP, "yes, please help me"))
    assert taken is None or HELP not in taken.text


def test_an_offer_is_free_again_once_taken_up_or_where_the_rule_is_off() -> None:
    taken = talk("hello", HELP, "is it free?", "Yes, it is free.", "okay good")
    assert HELP_SAID in reply(taken, HELP_SAID).whole
    passed = talk("hello", HELP, "is it free?")
    assert HELP_SAID in reply(passed, "It is free.", HELP_SAID, rules=OFF).whole


def test_a_third_telling_in_the_same_words_is_not_heard() -> None:
    about = "The app keeps the farm expenses and sales of small farmers."
    spoken = talk("what is it?", about, "and what does it do?", about, "who has made this for us?")
    got = reply(spoken, about, "Our own team has made it.")
    assert got.whole == ["Our own team has made it."]
    once = talk("what is it?", about, "and what does it do for a farmer?")
    assert about in reply(once, about).whole
