"""A sentence that answers the caller's answer with nothing is left out; what must be said stays."""

from __future__ import annotations

import pytest
from whyb_shared.turn_checks import adds_nothing, invites_a_note, without_nothing

TE_GLAD = "\u0c1a\u0c3e\u0c32\u0c3e \u0c38\u0c02\u0c24\u0c4b\u0c37\u0c02 \u0c05\u0c02\u0c21\u0c3f"
TE_NOTED = "\u0c28\u0c4b\u0c1f\u0c4d \u0c1a\u0c47\u0c38\u0c41\u0c15\u0c41\u0c28\u0c4d\u0c28\u0c3e\u0c28\u0c02\u0c21\u0c3f"  # noqa: E501
TE_WRITE_IT = "\u0c28\u0c4b\u0c1f\u0c4d \u0c1a\u0c47\u0c38\u0c41\u0c15\u0c4b\u0c02\u0c21\u0c3f"
TE_OKAY = "\u0c13\u0c15\u0c47 \u0c05\u0c02\u0c21\u0c3f"
TE_GOOD = "\u0c1a\u0c3e\u0c32\u0c3e \u0c2e\u0c02\u0c1a\u0c3f\u0c26\u0c3f \u0c05\u0c02\u0c21\u0c3f"


@pytest.mark.parametrize(
    "text",
    [
        f"{TE_GLAD}.",
        f"\u0c30\u0c46\u0c02\u0c21\u0c41 \u0c28\u0c46\u0c32\u0c32\u0c4d\u0c32\u0c4b \u0c05\u0c28\u0c3f {TE_NOTED}.",  # noqa: E501
        f"{TE_GOOD}.",
        "I am very happy that you are planning to live there.",
        "I have noted that.",
        "Great!",
        "\u092c\u0939\u0941\u0924 \u0905\u091a\u094d\u091b\u093e \u091c\u0940.",
        "\u0926\u094b \u092e\u0939\u0940\u0928\u0947, \u092e\u0948\u0902\u0928\u0947 \u0928\u094b\u091f \u0915\u0930 \u0932\u093f\u092f\u093e.",  # noqa: E501
    ],
)
def test_praise_delight_and_noted_add_nothing(text: str) -> None:
    assert adds_nothing(text)


@pytest.mark.parametrize(
    "text",
    [
        f"{TE_OKAY}.",
        "Okay.",
        "I am sorry to hear that.",
        "Congratulations on the wedding!",
        "The clubhouse is very good for children.",
        "Great Lakes is the name of the project.",
        f"\u0c08 \u0c28\u0c02\u0c2c\u0c30\u0c4d {TE_WRITE_IT}.",
        "I have noted 98480 12345.",
        "Happy to help, goodbye.",
        "",
    ],
)
def test_what_a_person_would_say_or_must_say_stays(text: str) -> None:
    assert not adds_nothing(text)


def test_the_question_behind_the_habit_is_kept() -> None:
    assert without_nothing("Very good, what is your budget?") == "What is your budget?"
    assert without_nothing(f"{TE_GLAD}, what is your budget?") == "What is your budget?"
    assert without_nothing(f"{TE_OKAY}, what is your budget?") is None
    assert without_nothing("What is your budget?") is None


@pytest.mark.parametrize(
    ("text", "said"),
    [
        ("The team will call you tomorrow, I have noted it.", "The team will call you tomorrow."),
        ("Noted sir, the team will share options.", "The team will share options."),
        (f"{TE_OKAY}, {TE_NOTED}.", f"{TE_OKAY}."),
        ("It is 1,50,000 rupees, and very near the metro.", None),
        ("Noted, very good.", None),
    ],
)
def test_a_promise_beside_the_habit_is_kept(text: str, said: str | None) -> None:
    """FAILS IF: leaving out "noted" leaves out what the caller was told with it."""
    assert without_nothing(text) == said


def test_a_booked_time_is_still_read_back() -> None:
    assert not adds_nothing("I have noted your visit at 5 o'clock tomorrow.")
    assert adds_nothing("I have noted two months.")


def test_thanks_a_question_or_a_request_may_be_answered_so() -> None:
    assert invites_a_note("Thank you so much")
    assert invites_a_note("Can you note my number?")
    assert not invites_a_note("In two months")
