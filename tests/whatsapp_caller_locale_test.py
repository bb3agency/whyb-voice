"""`whatsapp.caller_locale`: one caller's language, among the languages a template is
approved in, else English."""

from __future__ import annotations

import pytest
from apps.api.whatsapp.caller_locale import caller_locale, language_head

APPROVED = ("en", "hi", "te")


@pytest.mark.parametrize(
    ("call_language", "agent_language", "expected"),
    [
        ("hi-IN", "te-IN", "hi"),  # the call's language wins over the agent's
        (None, "te-IN", "te"),  # no language read on the call: the agent's
        ("", "hi-IN", "hi"),
        ("ta-IN", "te-IN", "en"),  # the caller's language is unapproved: English
        (None, "kn-IN", "en"),
        (None, None, "en"),
    ],
)
def test_the_callers_language_among_the_approved_ones(
    call_language: str | None, agent_language: str | None, expected: str
) -> None:
    assert (
        caller_locale(APPROVED, call_language=call_language, agent_language=agent_language)
        == expected
    )


def test_a_template_approved_in_english_only_never_names_another_language() -> None:
    assert caller_locale(("en",), call_language="te-IN", agent_language="te-IN") == "en"
    assert caller_locale(("en",), call_language="en-IN", agent_language="te-IN") == "en"


@pytest.mark.parametrize(
    ("tag", "head"), [("te-IN", "te"), ("en_US", "en"), ("HI", "hi"), (None, ""), ("", "")]
)
def test_language_head(tag: str | None, head: str) -> None:
    assert language_head(tag) == head


def test_a_summarised_call_with_no_local_summary_was_english() -> None:
    # `summary_language` is NULL for an English call; a Telugu agent's English caller is
    # not sent the Telugu template.
    approved = ("en", "hi", "te")
    assert (
        caller_locale(approved, call_language=None, agent_language="te-IN", call_summarised=True)
        == "en"
    )
    # A call never summarised (a missed call) defers to the agent's language.
    assert caller_locale(approved, call_language=None, agent_language="te-IN") == "te"
