"""Our Gemini, switched on for a test: the key, a recorded price for every model and the
data-use record, which is what `agents/assist_leg.google_assist_leg` asks for.

Through `monkeypatch`, so every reader goes back to what it was when the test ends."""

from __future__ import annotations

from datetime import date
from types import MappingProxyType

import pytest
from apps.api.agents import llm_models
from apps.api.billing import rates
from apps.api.core.settings import get_settings
from apps.workers.extraction import GOOGLE_PROVIDER, TenantModelLeg
from whyb_shared.engine import COPILOT_FAST_MODEL_DEFAULT, LLM_MODELS

#: What `google_assist_leg()` answers while `gemini_serves` is in force.
GEMINI_LEG = TenantModelLeg(
    model=COPILOT_FAST_MODEL_DEFAULT, provider=GOOGLE_PROVIDER, serves_dashboard=True
)


def record_gemini_prices(monkeypatch: pytest.MonkeyPatch) -> None:
    """Every Gemini model has a recorded price: the catalogue's own. No Gemini list price is
    billable by itself (hard rule 7), so a test that meters one needs this."""
    priced = MappingProxyType(
        {
            model: rates.LlmPriceAttestation(
                model=model,
                input_usd_per_mtok=spec.price.input_usd_per_mtok,
                output_usd_per_mtok=spec.price.output_usd_per_mtok,
                read_on=date(2026, 10, 1),
                attested_by="the test",
                source="the catalogue",
            )
            for model, spec in LLM_MODELS.items()
        }
    )
    monkeypatch.setattr(rates, "_attestation_reader", lambda: priced)


def gemini_serves(monkeypatch: pytest.MonkeyPatch, *, key: str = "gm-test") -> TenantModelLeg:
    """Our Gemini serves every dashboard job. The prices are the catalogue's, recorded."""
    record_gemini_prices(monkeypatch)
    monkeypatch.setattr(get_settings(), "gemini_api_key", key, raising=False)
    monkeypatch.setattr(llm_models, "_credential_reader", lambda: frozenset({"google"}))
    monkeypatch.setattr(llm_models, "_data_use_reader", lambda: frozenset({"google"}))
    return GEMINI_LEG


def gemini_is_off(monkeypatch: pytest.MonkeyPatch) -> None:
    """No Gemini key and nothing recorded: only the standby can answer."""
    monkeypatch.setattr(get_settings(), "gemini_api_key", None, raising=False)
    monkeypatch.setattr(llm_models, "_credential_reader", None)
    monkeypatch.setattr(llm_models, "_data_use_reader", None)
