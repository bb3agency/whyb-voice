"""D-694: the assistant's model tier is decided by a stated, deterministic rule, and a tier
whose model cannot be sold or sent to is handed to the selector as a leg that cannot serve."""

from __future__ import annotations

from typing import get_args

import pytest
from whyb_shared.engine import GoogleDirectModel

from apps.api.agents import assist_leg
from apps.api.copilot import model_tiers
from apps.api.core.settings import get_settings


@pytest.mark.parametrize(
    "question",
    [
        "how many leads came in today?",
        "what does this field mean",
        "mark this lead hot",
        "ఈ రోజు ఎన్ని కాల్స్ వచ్చాయి?",
        "आज कितने कॉल आए?",
        "ee roju enni calls vachayi?",
    ],
)
def test_ordinary_questions_take_the_fast_tier(question: str) -> None:
    assert model_tiers.route_tier(question) == "fast"


@pytest.mark.parametrize(
    "question",
    [
        "find yesterday's missed calls and then mark those leads as contacted",
        "every morning call back the leads we missed",
        "Set up a weekly summary routine",
        "1. make an agent\n2. give it a script",
        # The same requests in Telugu and Hindi, in their own scripts and in Latin letters:
        # they used to reach this tier only by being long.
        "ప్రతి రోజూ ఉదయం మిస్ అయిన కాల్స్ చూడు",
        "రవికి కాల్ చేయమని గుర్తు చేయి",
        "हर सोमवार मुझे हॉट लीड भेजो",
        "मुझे कल याद दिलाना",
        "prathi roju missed calls chudu",
        "har roz missed calls dekho",
        "x" * model_tiers.LONG_QUESTION_CHARS,
    ],
)
def test_multi_step_routine_and_long_requests_take_the_planning_tier(question: str) -> None:
    assert model_tiers.route_tier(question) == "planning"


def test_a_background_job_always_plans() -> None:
    assert model_tiers.route_tier("hi", background=True) == "planning"


def test_markers_match_whole_words_only() -> None:
    """`daily` must not fire inside another word, or a fast question pays planning rates."""
    assert model_tiers.route_tier("what is the dailyness of this") == "fast"


def test_the_settings_are_typed_to_the_google_leg() -> None:
    """ "Gemini only at first", held by the type the console validates against."""
    fields = type(get_settings()).model_fields
    for name in ("copilot_fast_model", "copilot_planning_model", "copilot_hard_model"):
        assert get_args(fields[name].annotation) == get_args(GoogleDirectModel)
    assert get_settings().copilot_fast_model in get_args(GoogleDirectModel)
    assert get_settings().copilot_azure_fallback is True


def test_an_unofferable_tier_model_is_a_leg_that_does_not_serve(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Price and credential first: an unpriced model that answered would raise on the meter
    after the provider was paid (hard rule 7), so the selector must never be handed one as
    serving."""
    monkeypatch.setattr(assist_leg, "off_call_offerable_models", lambda: frozenset())
    leg = model_tiers.tier_leg("fast")
    assert leg.serves_dashboard is False
    assert leg.provider == "google"
    assert leg.account_chose_model is False
    assert leg.blocked_reason


def test_the_planning_markers_are_the_founder_s_data_file() -> None:
    """The words live in `planning_markers.json` beside Pip's other word lists, not in code."""
    from apps.api.copilot import word_lists

    assert "remind me" in word_lists.planning_markers().words
    assert model_tiers.route_tier("Remind me to call Ravi") == "planning"
    assert model_tiers.route_tier("Is Ravi's lead hot?") == "fast"


def test_each_tier_thinks_as_the_console_says(monkeypatch: pytest.MonkeyPatch) -> None:
    """FAILS IF: a tier runs on Google's own default, `minimal`, as every one did."""
    assert [model_tiers.tier_thinking(tier) for tier in ("fast", "planning", "hard")] == ["low"] * 3
    assert model_tiers.tier_thinking("planning", background=True) == "medium"
    monkeypatch.setattr(get_settings(), "copilot_fast_thinking", "high")
    monkeypatch.setattr(get_settings(), "copilot_background_thinking", "low")
    assert model_tiers.tier_thinking("fast") == "high"
    assert model_tiers.tier_thinking("planning", background=True) == "low"
