"""Everyday English that a caller says on a Telugu or Hindi call, written by the recogniser in the
letters of that call: it means there what it means in English ones."""

from __future__ import annotations

from dataclasses import dataclass

import pytest
from apps.api.compliance.optout import detect_opt_out
from whyb_shared.call_moments import cannot_hear, leaving, moment_of, no_more_calls
from whyb_shared.speech_stops import SpeechRules, SpeechWatch, Spoken
from whyb_shared.turn_checks import asks_question, in_english, says_no


@dataclass(frozen=True)
class Turn:
    speaker: str
    text: str


@pytest.mark.parametrize(
    ("said", "rule"),
    [
        ("డోంట్ కాల్ మీ", "do_not_call"),
        ("డోంట్ కాల్ మీ అగైన్ సార్", "do_not_call"),
        ("స్టాప్ కాలింగ్ మీ", "stop_calling"),
        ("స్టాప్ కాలింగ్", "stop_calling"),
        ("రిమూవ్ మై నంబర్", "remove_my_number"),
        ("डोंट कॉल मी", "do_not_call"),
        ("డోంట్ కాల్ మీ నౌ", None),
        ("కాల్ మీ లేటర్", None),
        ("నాట్ ఇంట్రెస్టెడ్", None),
    ],
)
def test_do_not_call_me_is_heard_in_the_calls_letters(said: str, rule: str | None) -> None:
    """After the call, for the do-not-call list, and in it, for the tool that files it."""
    signal = detect_opt_out([Turn("caller", said)])
    assert (signal.rule if signal else None) == rule
    assert rule is None or no_more_calls(said)


@pytest.mark.parametrize(
    ("said", "moment"),
    [
        ("వన్ మినిట్ సార్", "hold"),
        ("హోల్డ్ ఆన్", "hold"),
        ("वन मिनट", "hold"),
        ("హలో ఆర్ యు దేర్", "there"),
    ],
)
def test_waiting_and_are_you_there(said: str, moment: str) -> None:
    assert moment_of(said) == moment


@pytest.mark.parametrize(
    ("said", "lang", "bye"),
    [
        ("నాట్ ఇంట్రెస్టెడ్", "te", "సరే అండి, థాంక్యూ. ఉంటాను."),
        ("ఐ యామ్ నాట్ ఇంట్రెస్టెడ్", "te", "సరే అండి, థాంక్యూ. ఉంటాను."),
        ("నో సార్", "te", "సరే అండి, థాంక్యూ. ఉంటాను."),
        ("नॉट इंटरेस्टेड", "hi", "ठीक है जी, धन्यवाद।"),
    ],
)
def test_a_no_may_be_answered_with_a_goodbye(said: str, lang: str, bye: str) -> None:
    """The goodbye was held back, and the hang-up refused, because the no was not seen."""
    watch = SpeechWatch(SpeechRules(), language=lang, can_listen=True)
    talk = [
        Spoken("agent", "Hello."),
        Spoken("caller", "x y"),
        Spoken("agent", "We have a new offer. Shall I tell you?"),
        Spoken("caller", said),
    ]
    assert says_no(said)
    assert not watch.ends_too_soon(talk)
    assert watch.reply(talk).offer(bye) == [bye]


def test_a_goodbye_and_a_question() -> None:
    assert leaving("గుడ్ నైట్", previous="x", replies=3) == "goodbye"
    assert asks_question("హౌ మచ్")


@pytest.mark.parametrize(
    "said",
    [
        "రేపు కాల్ చేయండి",
        "వన్ కేజీ కావాలి",
        "నాకు రైట్ సైడ్ నొప్పిగా ఉంది",
        "मुझे एक मिनट दीजिए",
        "not interested",
        "",
    ],
)
def test_a_line_that_is_not_all_english_is_left_as_it_is(said: str) -> None:
    assert in_english(said) == said
    assert not cannot_hear(said)
