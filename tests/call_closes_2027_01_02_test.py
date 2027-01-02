"""The calls of 2 Jan 2027, 6:43 and 6:45 pm (the business renamed): the agent said the script's
close, the caller said "okay, thank you", and the line stayed open until they put the phone down."""

from __future__ import annotations

import pytest
from whyb_shared.call_script import (
    SCRIPT_SCHEMA_VERSION,
    CallScript,
    ConversationStage,
    StepExamples,
    compile_call_script,
    compiled_closes,
)
from whyb_shared.speech_stops import SpeechRules, SpeechWatch, Spoken

TE_CLOSE = "సరే అండి, మా sales team మీకు call చేసి time confirm చేస్తారు. Thank you అండి."
EN_CLOSE = "Our sales team will call to confirm the time. Thank you."
HI_CLOSE = "हमारी टीम आपको call करके time confirm करेगी। धन्यवाद जी।"
TE_RATE = "square feet rate నా దగ్గర లేదు. మా sales team మీకు call చేసి చెప్తారు."


def _prompt(*, examples: bool = False, words: bool = True) -> str:
    lines = {"te-IN": TE_CLOSE, "en-IN": EN_CLOSE, "hi-IN": HI_CLOSE}
    shown = {tag: StepExamples(turns=[line]) for tag, line in lines.items()}
    stages = [
        ConversationStage(
            id="day",
            name="Visit day",
            instruction="Ask which day they can visit.",
            scripts={"te-IN": "మీరు ఏ రోజు రాగలరు అండి? Thank you."},
            otherwise="close",
        ),
        ConversationStage(
            id="close",
            name="Close",
            instruction="Say the team will call to confirm, and thank them.",
            scripts=lines if words and not examples else {},
            examples=shown if words and examples else {},
            otherwise="end",
        ),
    ]
    script = CallScript(
        schema_version=SCRIPT_SCHEMA_VERSION, stages=stages, ending="Thank them and say goodbye."
    )
    return compile_call_script(script, languages=["te-IN", "en-IN", "hi-IN"])


def _watch(language: str, prompt: str) -> SpeechWatch:
    return SpeechWatch(SpeechRules(), language=language, given=prompt)


def _talk(close: str, *said: str) -> list[Spoken]:
    lines = [
        Spoken("agent", "Hello, this is Asha from Lakeside Homes. Is now a good time?"),
        Spoken("caller", "yes tell me"),
        Spoken("agent", "Which day can you visit?"),
        Spoken("caller", "Monday evening five"),
        Spoken("agent", close),
    ]
    return [*lines, *(Spoken("caller", line) for line in said)]


@pytest.mark.parametrize("examples", [False, True])
def test_the_words_of_the_closing_step_are_read_from_what_the_call_runs_on(examples: bool) -> None:
    found = compiled_closes(_prompt(examples=examples))
    # A call shows example turns in two languages at most.
    assert TE_CLOSE in found and set(found) <= {TE_CLOSE, EN_CLOSE, HI_CLOSE}


@pytest.mark.parametrize(
    ("language", "close", "said"),
    [
        ("te-IN", TE_CLOSE, "okay okay అండి thank you."),
        (
            "te-IN",
            "సరే అండి, మా సేల్స్ టీమ్ మీకు కాల్ చేసి టైమ్ కన్ఫర్మ్ చేస్తారు. థాంక్యూ అండి.",
            "okay okay అండి thank you.",
        ),
        ("te-IN", TE_CLOSE, "సరే"),
        ("te-IN", TE_CLOSE, "ఆ. okay అండి bye"),
        ("en-IN", EN_CLOSE, "okay thank you"),
        ("en-IN", "Our team will call you to confirm the time for Monday. Thank you!", "okay"),
        ("hi-IN", HI_CLOSE, "हाँ ठीक है, धन्यवाद"),
    ],
)
def test_the_close_and_an_okay_end_the_call(language: str, close: str, said: str) -> None:
    """FAILS IF: the line stays open after the script's close and the caller's okay."""
    watch = _watch(language, _prompt())
    talk = _talk(close, said)
    assert watch.ending(talk) == "goodbye"
    if language == "te-IN":
        assert watch.parting(talk, "goodbye", language), "said with no wait for the model"
    assert watch.said_its_close(_talk(close))


@pytest.mark.parametrize(
    ("close", "said"),
    [
        (TE_CLOSE, "ఒక్క నిమిషం, rate ఎంత?"),
        (TE_CLOSE, "okay thank you, one more thing"),
        (TE_CLOSE, "okay, Monday కాదు Tuesday వస్తాను"),
        (TE_CLOSE, "okay, మళ్ళీ ఎప్పుడు call చేస్తారు?"),
        (EN_CLOSE, "okay, but what is the price?"),
        # No close of the script's: an answer, a thank you half way through, and a question.
        (TE_RATE, "okay"),
        ("Thank you అండి.", "okay"),
        ("Thank you, I have noted your budget.", "okay thank you"),
        (f"{TE_CLOSE} మీ పేరు చెప్తారా?", "okay"),
    ],
)
def test_nobody_who_has_more_to_say_is_cut(close: str, said: str) -> None:
    """FAILS IF: a caller who asks, adds something, or is still in the middle is hung up on."""
    assert _watch("te-IN", _prompt()).ending(_talk(close, said)) is None


def test_thanks_for_an_answer_given_after_the_close_ends_the_call() -> None:
    watch = _watch("te-IN", _prompt())
    asked = [*_talk(TE_CLOSE, "site ఎక్కడ ఉంది?"), Spoken("agent", "శంకర్పల్లి దగ్గర ఉంది అండి.")]
    assert watch.ending([*asked, Spoken("caller", "okay thank you")]) == "goodbye"
    assert watch.ending([*asked, Spoken("caller", "okay")]) is None
    assert watch.ending([*asked, Spoken("caller", "okay thank you, rate ఎంత?")]) is None


@pytest.mark.parametrize("line", [TE_RATE, "Thank you అండి.", f"{TE_CLOSE} మీ పేరు చెప్తారా?"])
def test_silence_closes_the_line_only_after_the_close(line: str) -> None:
    assert not _watch("te-IN", _prompt()).said_its_close(_talk(line))


def test_silence_does_not_close_while_they_are_still_to_be_answered() -> None:
    watch = _watch("te-IN", _prompt())
    assert not watch.said_its_close(_talk(TE_CLOSE, "okay"))
    assert not watch.said_its_close([*_talk("x")[:4], Spoken("agent", TE_CLOSE, cut=True)])
    assert not watch.said_its_close([Spoken("agent", TE_CLOSE)])


def test_a_script_with_no_words_for_its_close_needs_thanks_from_both() -> None:
    watch = _watch("en-IN", _prompt(words=False))
    assert watch.ending(_talk(EN_CLOSE, "okay thank you")) == "goodbye"
    assert watch.ending(_talk(EN_CLOSE, "okay")) is None
    assert watch.ending(_talk("Thank you.", "okay thank you")) is None
    wished = "You are booked for Monday at 5. Thank you for your time. Have a good day."
    assert watch.ending(_talk(wished, "okay")) == "goodbye"
    assert watch.ending(_talk(wished, "okay, can I bring my wife?")) is None
    assert watch.said_its_close(_talk(wished)) and not watch.said_its_close(_talk(EN_CLOSE))
