"""Every Gemini call Pip makes says how hard to think, in a level that model takes, and what
the thinking cost is on the bill (D-1316)."""

from __future__ import annotations

from typing import Any, get_args

import pytest
from whyb_shared.engine import (
    COPILOT_FAST_MODEL_DEFAULT,
    COPILOT_HARD_MODEL_DEFAULT,
    GEMINI_THINKING_LEVELS,
    GOOGLE_DIRECT_MODELS,
    ThinkingLevel,
    accepted_thinking_level,
)

from apps.api.copilot import service
from apps.workers import chat, gemini_native

LEVELS: tuple[ThinkingLevel, ...] = get_args(ThinkingLevel)
BUDGETED = sorted(m for m in GOOGLE_DIRECT_MODELS if m.startswith("gemini-2.5"))


def _leg(model: str) -> chat.ChatLeg:
    return chat.ChatLeg(url="https://x/chat", api_key="k", wire_model=model, dialect="google")


def test_every_gemini_model_we_allow_has_its_levels_on_file() -> None:
    assert set(GEMINI_THINKING_LEVELS) == set(GOOGLE_DIRECT_MODELS)


@pytest.mark.parametrize("model", sorted(GOOGLE_DIRECT_MODELS))
@pytest.mark.parametrize("effort", ["off", *LEVELS])
def test_no_level_is_sent_that_the_model_refuses(model: str, effort: Any) -> None:
    """FAILS IF: `minimal` reaches the hard model, which Google answers with a 400."""
    wire = chat.thinking_wire(_leg(model), effort)
    accepted = {str(k): v for k, v in GEMINI_THINKING_LEVELS.items()}[model]
    assert wire in accepted or (wire == "none" and model in BUDGETED)


def test_the_hard_model_thinks_as_little_as_it_can_when_asked_for_less() -> None:
    assert accepted_thinking_level(COPILOT_HARD_MODEL_DEFAULT, "minimal") == "low"
    assert accepted_thinking_level(COPILOT_FAST_MODEL_DEFAULT, "minimal") == "minimal"
    assert accepted_thinking_level("a-model-nobody-listed", "minimal") == "low"


def test_the_native_surface_is_told_the_same_in_its_own_words() -> None:
    """The PDF path. A 2.5 model takes a budget there and refuses a level."""
    assert gemini_native.thinking_config(COPILOT_HARD_MODEL_DEFAULT, "minimal") == {
        "thinkingLevel": "LOW"
    }
    assert gemini_native.thinking_config(COPILOT_FAST_MODEL_DEFAULT, "low") == {
        "thinkingLevel": "LOW"
    }
    for model in BUDGETED:
        assert gemini_native.thinking_config(model, "medium") == {"thinkingBudget": 8_192}
    body = gemini_native.request_body(
        [{"role": "user", "content": "hi"}],
        tools=None,
        temperature=None,
        max_tokens=10,
        thinking={"thinkingLevel": "LOW"},
    )
    assert body["generationConfig"] == {
        "maxOutputTokens": 10,
        "thinkingConfig": {"thinkingLevel": "LOW"},
    }


def test_the_streamed_request_carries_the_level(monkeypatch: pytest.MonkeyPatch) -> None:
    body = chat._request_body(
        _leg(COPILOT_FAST_MODEL_DEFAULT),
        [],
        temperature=None,
        response_format=None,
        tools=None,
        tool_choice=None,
        stream=True,
        reasoning_effort="low",
    )
    assert body["reasoning_effort"] == "low"
    seen: dict[str, Any] = {}
    monkeypatch.setattr(gemini_native, "stream", lambda *a, **k: seen.update(k))
    service.native_turn(_leg(COPILOT_FAST_MODEL_DEFAULT), [], [], "medium")
    assert seen["thinking"] == "medium"
    assert seen["max_tokens"] == service.answer_ceiling("medium")


@pytest.mark.parametrize(
    ("usage", "output"),
    [
        # Google's total holds the thinking its completion count is reported to leave out.
        ({"prompt_tokens": 100, "completion_tokens": 40, "total_tokens": 940}, 840),
        # A completion count that already holds it is not counted twice.
        ({"prompt_tokens": 100, "completion_tokens": 840, "total_tokens": 940}, 840),
        # Azure and Sarvam: the total is the plain sum.
        ({"prompt_tokens": 100, "completion_tokens": 40, "total_tokens": 140}, 40),
        ({"prompt_tokens": 100, "completion_tokens": 40}, 40),
    ],
)
def test_thinking_tokens_are_on_the_bill_once(usage: dict[str, int], output: int) -> None:
    """FAILS IF: a Gemini answer that thought is recorded at its visible words only, so the
    ledger is below Google's invoice (hard rule 7)."""
    counted = chat.usage_from_body({"usage": usage})
    assert counted is not None
    assert (counted.prompt_tokens, counted.output_tokens) == (100, output)
