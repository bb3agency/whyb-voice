"""The language models we used to offer, and the model the plan rate was struck against.

NOTHING HERE CAN BE CALLED, CHOSEN OR CHARGED FOR (D-1411): the one provider in use and its
models are `whyb_shared.engine.LLM_MODELS`. This table exists so that what was recorded
before stays readable. A `usage_events` row names the model its minutes ran on
(`meta.llm_model`), a past month is re-read from that stamp, and a name nobody knows would lose
its surcharge line and its label: an old statement would print less than it did.

Prices are the vendors' list prices in USD per million tokens, as the catalogue carried them
when these models were on offer. They decide which models a plan's surcharge applied to
(`billing/rates.is_surchargeable_llm_model`) and the frozen language part of the plan rate, and
have no path to `unit_cost_paid`. Never edit a figure here: it would re-read closed months
differently.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from typing import Final


@dataclass(frozen=True, slots=True)
class PastLlmModel:
    """One withdrawn model: who ran it and what it listed at."""

    provider: str
    input_usd_per_mtok: Decimal
    output_usd_per_mtok: Decimal


#: The providers these rows name, as an operator reads them.
PAST_LLM_PROVIDERS: Final[dict[str, str]] = {
    "azure_openai": "Azure OpenAI",
    "openai": "OpenAI",
}

PAST_LLM_MODELS: Final[dict[str, PastLlmModel]] = {
    "gpt-4o-mini": PastLlmModel("azure_openai", Decimal("0.15"), Decimal("0.60")),
    "gpt-4.1-mini": PastLlmModel("azure_openai", Decimal("0.40"), Decimal("1.60")),
    "gpt-5.4-mini": PastLlmModel("openai", Decimal("0.75"), Decimal("4.50")),
    "gpt-5.6-luna": PastLlmModel("openai", Decimal("0.20"), Decimal("1.20")),
}

#: THE MODEL EVERY PLAN'S PER-MINUTE RATE WAS STRUCK AT, and the model the frozen cost floors
#: carry ($0.15 in, $0.60 out). A price reference and never a call.
#:
#: It is not pointed at the Gemini model that answers calls today: that would move both floors
#: and re-read old months against a different base, so a past minute could gain or lose a
#: surcharge nobody agreed to.
PLAN_RATE_MODEL_REFERENCE: Final = "gpt-4o-mini"


__all__ = [
    "PAST_LLM_MODELS",
    "PAST_LLM_PROVIDERS",
    "PLAN_RATE_MODEL_REFERENCE",
    "PastLlmModel",
]
