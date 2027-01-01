"""The words an OLD model choice is read in, and the token a client is given for a model.

Nobody outside this company chooses a model (D-1411). Before that a client could pick a level,
and a past month's surcharge line, a quality report and a knowledge row still name the model it
ran on. A client never reads a model id or the company behind it (D-679), so those places print
the level the model's price put it in, as they did when they were written.
"""

from __future__ import annotations

import hashlib
from collections.abc import Sequence
from decimal import Decimal
from typing import Final

from whyb_shared.engine import GOOGLE_DIRECT_MODELS, LLM_MODELS
from whyb_shared.past_llm_models import PAST_LLM_MODELS

from apps.api.agents.own_model import own_model_choice_id
from apps.api.billing.rates import is_surchargeable_llm_model

#: What a client reads for a model this product never had: a value an operator wrote by hand.
UNTIERED_LABEL: Final = "Custom"

#: The input price at and above which a model read as "Pro".
PRO_INPUT_USD_PER_MTOK: Final = Decimal("0.75")


def client_model_label(model: str | None, *, unclassified: str = UNTIERED_LABEL) -> str:
    """What a client reads in place of a model id, from its price: "Standard" is exactly the set
    the plan surcharge never applied to. `unclassified` is the word for an id outside the
    catalogue, which a caller naming a non-conversation model can make fit."""
    if model is None:
        return unclassified
    spec = LLM_MODELS.get(model)
    past = PAST_LLM_MODELS.get(model)
    if spec is not None:
        listed = spec.price.input_usd_per_mtok
    elif past is not None:
        listed = past.input_usd_per_mtok
    else:
        return unclassified
    if not is_surchargeable_llm_model(model):
        return "Standard"
    return "Pro" if listed >= PRO_INPUT_USD_PER_MTOK else "Plus"


def client_model_labels(models: Sequence[str]) -> list[str]:
    """`client_model_label` over several models, de-duplicated in order."""
    return list(dict.fromkeys(client_model_label(model) for model in models))


# --- Our models, as a client's token -------------------------------------------------------

#: Prefix of the opaque id a client is given for a model.
ENGINE_MODEL_TOKEN_PREFIX: Final = "m_"


def engine_model_token(model_id: str) -> str:
    """The id a client sees for a model. Deterministic, so the token in an agent's read-back
    matches the picker row; it names nothing a client could read."""
    digest = hashlib.sha256(model_id.encode("utf-8")).hexdigest()[:16]
    return f"{ENGINE_MODEL_TOKEN_PREFIX}{digest}"


async def engine_model_from_client(value: str | None) -> str | None:
    """Our model choice (`byok:<id>`, `agents/own_model`) a client's token names.

    Anything that is not a token, or a token no model of ours matches, passes through
    unchanged — `engine_choice.require_engine_choice` then refuses it as it refuses any
    unknown id, so this adds no second refusal path.
    """
    if value is None or not value.startswith(ENGINE_MODEL_TOKEN_PREFIX):
        return value
    return next(
        (
            own_model_choice_id(model)
            for model in sorted(GOOGLE_DIRECT_MODELS)
            if engine_model_token(own_model_choice_id(model)) == value
        ),
        value,
    )


__all__ = [
    "ENGINE_MODEL_TOKEN_PREFIX",
    "PRO_INPUT_USD_PER_MTOK",
    "UNTIERED_LABEL",
    "client_model_label",
    "client_model_labels",
    "engine_model_from_client",
    "engine_model_token",
]
