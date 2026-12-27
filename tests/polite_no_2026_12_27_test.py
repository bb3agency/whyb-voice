"""A caller who says no, or that there is nothing more, is let go with a goodbye.

Telugu says "nothing" with the word for "what", so it was read as a question, and the word lists
held the blunt "no" and not the polite one. The agent's goodbye was held back, its hang-up refused,
and the model told that they had not finished."""

from __future__ import annotations

import pytest
from whyb_shared.speech_stops import SpeechRules, SpeechWatch, Spoken
from whyb_shared.turn_checks import asks_question

HELLO = "నమస్తే అండి, శ్రీ డెంటల్ నుంచి మాట్లాడుతున్నాను."
BOOKED = "మీ అపాయింట్‌మెంట్ రేపు పదకొండు గంటలకు బుక్ అయింది."
BYE = {
    "te": "సరే అండి, థాంక్యూ. ఉంటాను.",
    "hi": "ठीक है जी, धन्यवाद। नमस्ते।",
    "en": "Okay, thank you. Goodbye.",
}


def a_call(previous: str, said: str, lang: str = "te") -> tuple[SpeechWatch, list[Spoken]]:
    watch = SpeechWatch(SpeechRules(), language=f"{lang}-IN", can_listen=True)
    return watch, [
        Spoken("agent", HELLO),
        Spoken("caller", "సరే చెప్పండి"),
        Spoken("agent", previous),
        Spoken("caller", said),
    ]


@pytest.mark.parametrize("asked", [f"{BOOKED} ఇంకేమైనా కావాలా అండి?", BOOKED], ids=["asked", "told"])
@pytest.mark.parametrize(
    "said",
    [
        "ఏం లేదండి",
        "ఏం లేదు అండి",
        "ఏమి లేదు",
        "ఏం వద్దండి",
        "ఏం అవసరం లేదు",
        "వద్దండి",
        "లేదండి",
        "అక్కర్లేదండి",
        "ఇప్పుడు వద్దండి",
        "ఇప్పుడు కాదండి",
        "ఆ చాలు",
    ],
)
def test_a_polite_no_is_let_go_with_a_goodbye(asked: str, said: str) -> None:
    watch, talk = a_call(asked, said)
    assert not watch.ends_too_soon(talk)
    assert watch.reply(talk).offer(BYE["te"]) == [BYE["te"]]


@pytest.mark.parametrize(
    ("said", "lang"),
    [
        ("रहने दीजिए", "hi"),
        ("छोड़िए", "hi"),
        ("बाद में देखेंगे", "hi"),
        ("maybe later", "en"),
        ("some other time", "en"),
        ("not required", "en"),
        ("nope", "en"),
        ("alright then", "en"),
    ],
)
def test_so_is_one_in_hindi_and_english(said: str, lang: str) -> None:
    watch, talk = a_call("We have a new offer. Shall I tell you?", said, lang)
    assert not watch.ends_too_soon(talk)
    assert watch.reply(talk).offer(BYE[lang]) == [BYE[lang]]


@pytest.mark.parametrize(
    "said",
    ["ఏం చేయాలి", "ఎందుకు లేదు", "ఏం లేదు, ఎంత అవుతుంది", "ఫీజు ఎంత అండి", "ఏం కావాలి అండి"],
)
def test_a_question_is_still_one(said: str) -> None:
    assert asks_question(said)
    watch, talk = a_call(BOOKED, said)
    assert watch.ends_too_soon(talk)
