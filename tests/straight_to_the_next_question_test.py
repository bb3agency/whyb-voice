"""After an ordinary answer the agent asks the next thing: no praise, no delight, no "I have noted
it" (founder, 2 Jan 2027: "no human would say that"). In each language calls are made in."""

from __future__ import annotations

from typing import Any

import pytest
from tests.speech_stops_test import talk
from whyb_shared import call_words
from whyb_shared.number_reading import read_number
from whyb_shared.speech_stops import SpeechRules, SpeechWatch
from whyb_shared.turn_checks import adds_nothing

WORDS: dict[str, dict[str, list[str]]] = call_words.table("turn_checks.adds_nothing")


def _reply(language: str, caller: str, *written: str) -> tuple[list[str], bool]:
    """What is said of `written` after `caller` answered, and whether another answer is asked."""
    watch = SpeechWatch(SpeechRules(), language=language)
    gate = watch.reply(talk("Yes, tell me", "When do you need it?", caller))
    said = [text for sentence in written for text in gate.offer(sentence)]
    again = gate.needs_another or gate.only_reacted
    return [*said, *gate.close()], again


CASES: list[Any] = [
    pytest.param(
        "te-IN",
        "రెండు నెలల్లో",
        ["మీరు రెండు నెలల్లో అనుకుంటున్నారు అని నోట్ చేసుకున్నానండి.", "మీ బడ్జెట్ ఎంత అనుకుంటున్నారు?"],
        ["మీ బడ్జెట్ ఎంత అనుకుంటున్నారు?"],
        id="property-te",
    ),
    pytest.param(
        "te-IN",
        "మా అమ్మాయికి, పదో తరగతి",
        ["చాలా సంతోషం అండి.", "ఏ సబ్జెక్ట్‌కి ట్యూషన్ కావాలి?"],
        ["ఏ సబ్జెక్ట్‌కి ట్యూషన్ కావాలి?"],
        id="coaching-te",
    ),
    pytest.param(
        "hi-IN",
        "दो दिन से दाँत में दर्द है",
        ["मैंने नोट कर लिया है।", "आप कल सुबह आ सकते हैं?"],
        ["आप कल सुबह आ सकते हैं?"],
        id="clinic-hi",
    ),
    pytest.param(
        "hi-IN",
        "पाँच किलो",
        ["बहुत बढ़िया जी।", "डिलीवरी कहाँ चाहिए?"],
        ["डिलीवरी कहाँ चाहिए?"],
        id="shop-hi",
    ),
    pytest.param(
        "en-IN",
        "In two months",
        ["I am very happy that you are planning it.", "What is your budget?"],
        ["What is your budget?"],
        id="property-en",
    ),
    pytest.param(
        "en-IN",
        "For my son, tenth class",
        ["Very good, which subject does he need?"],
        ["Which subject does he need?"],
        id="coaching-en",
    ),
]


@pytest.mark.parametrize(("language", "caller", "written", "said"), CASES)
def test_the_question_comes_with_nothing_before_it(
    language: str, caller: str, written: list[str], said: list[str]
) -> None:
    heard, again = _reply(language, caller, *written)
    assert heard == said
    assert not again


@pytest.mark.parametrize(
    ("language", "caller", "written"),
    [
        ("te-IN", "చాలా థాంక్స్ అండి", "సంతోషం అండి."),
        ("hi-IN", "बहुत धन्यवाद", "मुझे खुशी हुई।"),
        ("en-IN", "Please note it down", "I have noted that."),
        ("en-IN", "My mother is in hospital", "I am sorry to hear that."),
        ("en-IN", "My sister got married", "Congratulations to her!"),
        ("te-IN", "రెండు నెలల్లో", "ఓకే అండి."),
    ],
)
def test_what_a_person_would_say_there_is_still_said(
    language: str, caller: str, written: str
) -> None:
    heard, _ = _reply(language, caller, written, "Shall we go on?")
    assert " ".join(heard).startswith(written.rstrip(".!।"))


@pytest.mark.parametrize("language", sorted(WORDS))
def test_every_language_with_a_list_is_heard(language: str) -> None:
    """FAILS IF: a phrase listed for a language is not found in a sentence that is only that."""
    assert set(WORDS[language]) == {"delight", "praise", "noted"}
    for part, phrases in WORDS[language].items():
        for phrase in phrases:
            assert adds_nothing(f"{phrase}."), (language, part)


def test_a_language_with_no_list_is_still_spoken() -> None:
    """FAILS IF: a call in a language we have no words for loses a sentence or breaks."""
    heard, again = _reply("ne-IN", "दुई महिनामा", "हजुर, बजेट कति छ?")
    assert heard and not again


@pytest.mark.parametrize("amount", ["too crores", "Too crores andi", "రెండు కోట్లు అండి", "दो करोड़ जी"])
def test_an_amount_written_as_it_sounded_is_read(amount: str) -> None:
    """FAILS IF: "two crores" heard as "too crores", or with a polite word after it, is lost."""
    read = read_number(amount)
    assert read is not None and read.value == 20_000_000


@pytest.mark.parametrize("words", ["too late", "me too", "to crores", "too much"])
def test_an_ordinary_too_is_no_number(words: str) -> None:
    assert read_number(words) is None
