"""How often a question has been put, and whether it may be put again (D-1166)."""

from __future__ import annotations

import pytest
from whyb_shared.asked_questions import (
    asked_too_often,
    may_ask,
    offers_passed_over,
    presses,
    same_question,
    times_asked,
)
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


# --- an offer passed over ----------------------------------------------------------------

HELP = "Do you need help installing the app?"
HELP_SAID = "If you need help installing the app, tell me and I will guide you."
HELP_SHALL = "You are on Android, so shall I help you with installing it?"


@pytest.mark.parametrize("again", [HELP, HELP_SAID, HELP_SHALL])
@pytest.mark.parametrize(
    "said",
    [
        "What is this, who made it?",
        "So this is just a promotion, is it?",
        "Why do you keep saying that?",
        "I did not understand",
        "I am not interested",
    ],
)
def test_an_offer_met_with_a_question_a_doubt_or_a_no_is_not_made_again(
    said: str, again: str
) -> None:
    passed = offers_passed_over([("agent", HELP), ("caller", said)])
    assert passed == [HELP]
    assert presses(again, passed)


@pytest.mark.parametrize("said", ["yes please", "okay", "How do I install it?"])
def test_an_offer_taken_up_may_be_made_again(said: str) -> None:
    lines = [("agent", HELP), ("caller", "what is it?"), ("agent", "An app."), ("caller", said)]
    before = offers_passed_over(lines[:2])  # type: ignore[arg-type]
    assert before == [HELP]
    if said.endswith("?"):
        assert offers_passed_over([("agent", HELP), ("caller", said)]) == []
    else:
        assert offers_passed_over(lines) == []  # type: ignore[arg-type]


@pytest.mark.parametrize(
    "other",
    [
        "Shall I send the details on WhatsApp?",
        "How can I help you?",
        "Do you need anything else?",
        "Shall I book the app demo for 5?",
        "The app keeps your accounts.",
    ],
)
def test_another_offer_or_a_plain_answer_is_not_the_same_offer(other: str) -> None:
    assert not presses(other, [HELP])


def test_a_whole_call_names_each_offer_made_again() -> None:
    found = asked_too_often(
        [
            ("agent", "Hello, how can I help?"),
            ("caller", "you rang me yesterday"),
            ("agent", HELP),
            ("caller", "who are you, what is this?"),
            ("agent", f"It is an app for accounts. {HELP_SHALL}"),
            ("caller", "so it is only a promotion?"),
            ("agent", f"It is free. {HELP_SAID}"),
        ]
    )
    assert [(p.question, p.times, p.at) for p in found] == [(HELP_SHALL, 2, 4), (HELP_SAID, 3, 6)]


def test_a_step_they_were_given_is_no_offer_made_again() -> None:
    lines = [
        ("agent", HELP),
        ("caller", "what is it?"),
        ("agent", "Open the Play Store."),
        ("caller", "where is it?"),
        ("agent", "If you want to install the app, tap Install."),
    ]
    assert asked_too_often(lines, steps=["Open the Play Store"]) == []  # type: ignore[arg-type]
