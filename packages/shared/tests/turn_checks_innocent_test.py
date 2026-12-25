"""The checks on a call do not find a mistake where there is none.

FAILS IF: a whole phone number said with "double" is read as part of one; a right day after
tomorrow is called a wrong weekday; or "I want English" is not heard as asking for English.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import date

import pytest
from whyb_shared import speech_stops
from whyb_shared.turn_checks import (
    asks_for_english,
    conversation_problems,
    turn_problems,
    wrong_weekday,
)

FRIDAY = date(2026, 12, 25)


@dataclass(frozen=True)
class Said:
    said: str
    reply: str
    tools: Sequence[str] = ()


def _kinds(number: str) -> list[str]:
    return [
        problem.kind
        for problem in conversation_problems(
            [
                Said("Take my other mobile number", "What is your mobile number?"),
                Said(number, "Got it, I will note it. Thank you."),
            ]
        )
    ]


@pytest.mark.parametrize(
    "number",
    [
        "nine eight four eight double zero one two three four",
        "nine triple eight four five six seven eight nine",
        "తొమ్మిది ఎనిమిది నాలుగు ఎనిమిది డబుల్ సున్నా ఒకటి రెండు మూడు నాలుగు",
        "double 9 8 4 8 0 0 1 2 3",
        "98480 01234",
    ],
)
def test_a_whole_number_is_whole_however_it_is_read_out(number: str) -> None:
    assert "partial_number" not in _kinds(number)


@pytest.mark.parametrize("number", ["nine eight double zero", "9848", "double nine eight four"])
def test_part_of_a_number_is_still_part_of_one(number: str) -> None:
    assert "partial_number" in _kinds(number)


def test_the_day_after_tomorrow_is_not_tomorrow() -> None:
    assert wrong_weekday("We can come the day after tomorrow, Sunday.", FRIDAY) is None
    assert wrong_weekday("We can come tomorrow, Sunday.", FRIDAY) is not None
    assert wrong_weekday("We can come tomorrow, Saturday.", FRIDAY) is None
    assert wrong_weekday("It is on 5 January, Tuesday.", FRIDAY) is None


def test_i_want_english_asks_for_english() -> None:
    for said in ("I want English", "In English please", "inglish lo cheppandi", "ఇంగ్లీష్ లో చెప్పండి"):
        assert asks_for_english(said), said
    for said in ("I don't know English", "dont speak English", "no English", "The angles are fine"):
        assert not asks_for_english(said), said
    reply = "Sure, we have flats in Kompally."
    found = turn_problems(reply, caller_said="I want English", language="te-IN")
    assert "wrong_language" not in [problem.kind for problem in found]


def test_a_caller_who_wants_one_more_thing_has_not_said_no() -> None:
    for said in ("I want one more appointment for my mother", "The front apartment payment too"):
        assert not speech_stops._negative(said), said
    for said in ("I don't need it", "I dont need it", "No, nothing", "I can't come", "cant come"):
        assert speech_stops._negative(said), said
