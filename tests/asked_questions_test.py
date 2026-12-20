"""How often a question has been put, and whether it may be put again (D-1166)."""

from __future__ import annotations

import pytest
from whyb_shared.asked_questions import asked_too_often, may_ask, same_question, times_asked
from whyb_shared.call_moments import moment_of

PHONE = "Is your phone Android or iPhone?"
PHONE_AGAIN = "Are you using an Android phone or an iPhone?"


@pytest.mark.parametrize(
    ("a", "b", "same"),
    [
        (PHONE, PHONE_AGAIN, True),
        ("Which day suits you for the visit?", "Which time suits you for the visit?", False),
        ("What is your name?", "What is your address?", False),
        ("Do you want the brakes or the gears checked?", "Shall I book you in?", False),
    ],
)
def test_one_question_is_told_from_another(a: str, b: str, same: bool) -> None:
    assert same_question(a, b) is same_question(b, a) is same


def test_a_question_they_heard_begin_counts() -> None:
    assert times_asked(PHONE, ["Hello.", "Is your phone", PHONE]) == 2
    assert times_asked(PHONE, ["Hello.", "Is your"]) == 0, "too little to tell"


@pytest.mark.parametrize(
    ("said", "alone", "allowed"),
    [
        ("he bought it in the city", True, False),
        ("who are you", False, False),
        ("which one is cheaper to run", True, True),
        ("my android is an old one", False, True),
        ("say that again", False, True),
        ("please do it for me", False, True),
    ],
)
def test_a_third_asking_is_for_a_caller_who_came_back_to_it_or_needs_it(
    said: str, alone: bool, allowed: bool
) -> None:
    before = ["How can I help?", PHONE, PHONE_AGAIN]
    assert may_ask(PHONE, said=said, agent_lines=before, alone=alone) is allowed
    assert may_ask(PHONE, said=said, agent_lines=before[:2], alone=alone), "a second is always let"


def test_what_is_not_a_question_let_be() -> None:
    step = "Will you open the Chrome browser?"
    before = [step, step]
    assert not may_ask(step, said="hm", agent_lines=before, alone=True)
    assert may_ask(
        step, said="hm", agent_lines=before, alone=True, steps=["Open the Chrome browser"]
    )
    figure = "Is it 4 people?"
    assert may_ask(figure, said="hm", agent_lines=[figure, figure], alone=True)
    found = ["Which day?", "Which day?"]
    assert may_ask("Which day?", said="hm", agent_lines=found, alone=True, found=True)
    given = [PHONE, PHONE, "Tap the menu."]
    assert may_ask(PHONE, said="okay", agent_lines=given, alone=True), "it checks what they did"


def test_a_whole_call_names_each_asking_that_should_not_have_been() -> None:
    found = asked_too_often(
        [
            ("agent", "Hello, how can I help?"),
            ("caller", "hello"),
            ("agent", PHONE),
            ("caller", "put it over there"),
            ("agent", "Is your phone"),
            ("caller", "who are you"),
            ("agent", f"We are a shop. {PHONE}"),
            ("caller", "it is an android"),
            ("agent", PHONE),
        ]
    )
    assert [(p.question, p.times, p.at) for p in found] == [(PHONE, 3, 6)]


@pytest.mark.parametrize(
    ("said", "moment"),
    [
        ("Hello? Hello, hello.", "hello"),
        ("హలో. హలో.", "hello"),
        ("Hello, are you there?", "there"),
        ("can you hear me", "hear_me"),
        ("are you listening to me", "listening"),
        ("హలో. ఒక్క నిమిషం, ఒక్క నిమిషం.", "hold"),
        ("wait, let me finish", "let_me"),
        ("I'm back", "back"),
        ("hello what is the price", None),
        ("wait, what is the price", None),
        ("okay", None),
        ("", None),
    ],
)
def test_a_moment_about_the_call_is_a_line_with_nothing_else_in_it(
    said: str, moment: str | None
) -> None:
    assert moment_of(said) == moment
