"""The model catalogue (`whyb_shared.engine.LLM_MODELS`) and the table of models we used to offer
(`whyb_shared.past_llm_models`)."""

from __future__ import annotations

from datetime import date
from decimal import Decimal

import pydantic
import pytest
from apps.api.agents.model_labels import (
    client_model_label,
    client_model_labels,
    engine_model_from_client,
    engine_model_token,
)
from apps.api.agents.own_model import own_model_choice_id
from apps.api.billing.rates import llm_inr_per_ktok, llm_price_is_billable
from whyb_shared.engine import (
    GOOGLE_DIRECT_MODELS,
    LLM_MODEL_NAMES,
    LLM_MODELS,
    SELECTABLE_LLM_MODELS,
    Evidence,
    LlmModelSpec,
    LlmPrice,
    ModelConfig,
)
from whyb_shared.past_llm_models import (
    PAST_LLM_MODELS,
    PAST_LLM_PROVIDERS,
    PLAN_RATE_MODEL_REFERENCE,
)

EVIDENCE = Evidence(source="a page", read_on=date(2026, 8, 23), verified=True)


def _spec(**changes: object) -> LlmModelSpec:
    fields: dict[str, object] = {
        "model": "m",
        "provider": "google",
        "price": LlmPrice(Decimal("1"), Decimal("2"), EVIDENCE),
        "traps": (),
        "selectable": True,
        "withdrawn_reason": None,
    }
    return LlmModelSpec(**{**fields, **changes})  # type: ignore[arg-type]


def test_the_catalogue_is_the_literal_and_every_model_is_googles() -> None:
    assert frozenset(LLM_MODELS) == GOOGLE_DIRECT_MODELS
    assert all(spec.model == name for name, spec in LLM_MODELS.items())
    assert {spec.provider for spec in LLM_MODELS.values()} == {"google"}


def test_a_price_nobody_here_has_read_cannot_reach_a_bill() -> None:
    """Hard rule 7: with nothing attested, no catalogue figure filed unverified is billable."""
    for name, spec in LLM_MODELS.items():
        assert llm_price_is_billable(name) == spec.price.evidence.verified, name

    with pytest.raises(ValueError, match="non-positive catalogue price"):
        _spec(price=LlmPrice(Decimal("0"), Decimal("2"), EVIDENCE))
    with pytest.raises(ValueError, match="price with no evidence source"):
        _spec(
            price=LlmPrice(
                Decimal("1"),
                Decimal("2"),
                Evidence(source="", read_on=EVIDENCE.read_on, verified=True),
            )
        )


def test_a_withdrawn_model_must_say_why_and_an_offered_one_must_not() -> None:
    with pytest.raises(ValueError, match="gives no reason"):
        _spec(selectable=False, withdrawn_reason=None)
    with pytest.raises(ValueError, match="also carries a withdrawn_reason"):
        _spec(selectable=True, withdrawn_reason="stale")

    for name, spec in LLM_MODELS.items():
        assert bool(spec.withdrawn_reason) is (name not in SELECTABLE_LLM_MODELS), name


def test_the_models_split_on_the_thinking_trap() -> None:
    """Thinking can spend the whole reply on a model that cannot switch it off, which on a call is
    silence. Every model carries the trap; only the ones that can switch it off may run where our
    own code runs the turn."""
    for name, spec in LLM_MODELS.items():
        assert any(t.name == "thinking-tokens-share-the-reply-budget" for t in spec.traps), name
        if "2.5" not in name:
            assert not spec.selectable, name
            assert "thinking" in (spec.withdrawn_reason or "").lower(), name

    assert {"gemini-2.5-flash-lite"} == SELECTABLE_LLM_MODELS


def test_no_agent_can_be_handed_a_model_endpoint() -> None:
    """FAILS IF: `ModelConfig` grows a field for an address, or ignores one passed to it."""
    assert not [name for name in ModelConfig.model_fields if "url" in name or "endpoint" in name]
    with pytest.raises(pydantic.ValidationError):
        ModelConfig(llm_provider="google", llm_base_url="https://evil.example/v1")  # type: ignore[call-arg]
    with pytest.raises(pydantic.ValidationError):
        ModelConfig(llm_provider="openai")  # type: ignore[arg-type]


# --- the models we used to offer ----------------------------------------------


def test_the_history_table_holds_what_the_catalogue_held() -> None:
    """Closed months are read against these figures: a change here re-reads old statements."""
    assert {
        name: (past.provider, past.input_usd_per_mtok, past.output_usd_per_mtok)
        for name, past in PAST_LLM_MODELS.items()
    } == {
        "gpt-4o-mini": ("azure_openai", Decimal("0.15"), Decimal("0.60")),
        "gpt-4.1-mini": ("azure_openai", Decimal("0.40"), Decimal("1.60")),
        "gpt-5.4-mini": ("openai", Decimal("0.75"), Decimal("4.50")),
        "gpt-5.6-luna": ("openai", Decimal("0.20"), Decimal("1.20")),
    }
    assert {past.provider for past in PAST_LLM_MODELS.values()} == set(PAST_LLM_PROVIDERS)
    assert PLAN_RATE_MODEL_REFERENCE == "gpt-4o-mini"


def test_a_past_model_is_known_to_old_rows_and_runs_nowhere() -> None:
    assert not PAST_LLM_MODELS.keys() & LLM_MODELS.keys()
    assert PAST_LLM_MODELS.keys() <= LLM_MODEL_NAMES
    for name in PAST_LLM_MODELS:
        assert not llm_price_is_billable(name)
        with pytest.raises(ValueError, match="not a model this repository knows"):
            llm_inr_per_ktok(name)


def test_an_old_row_reads_in_the_words_it_was_written_in() -> None:
    assert {name: client_model_label(name) for name in PAST_LLM_MODELS} == {
        "gpt-4o-mini": "Standard",
        "gpt-4.1-mini": "Plus",
        "gpt-5.4-mini": "Pro",
        "gpt-5.6-luna": "Plus",
    }
    assert client_model_label("gemini-2.5-flash-lite") == "Standard"
    assert client_model_label("a-name-we-never-had") == "Custom"
    assert client_model_label(None, unclassified="WHYB Voice") == "WHYB Voice"
    assert client_model_labels(["gpt-4.1-mini", "gpt-5.6-luna", "gpt-5.4-mini"]) == ["Plus", "Pro"]


# --- a client's token for a model ---------------------------------------------


def test_engine_tokens_are_opaque_stable_and_name_nothing() -> None:
    token = engine_model_token("gpt-5-mini")
    assert token == engine_model_token("gpt-5-mini")
    assert token.startswith("m_") and "gpt" not in token


async def test_a_token_maps_back_to_our_model_choice_and_anything_else_passes_through() -> None:
    choice = own_model_choice_id(sorted(GOOGLE_DIRECT_MODELS)[0])
    assert await engine_model_from_client(engine_model_token(choice)) == choice
    unknown = engine_model_token("gone")
    assert await engine_model_from_client(unknown) == unknown
    assert await engine_model_from_client(choice) == choice
    assert await engine_model_from_client(None) is None
