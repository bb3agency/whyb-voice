"""WHICH OF OUR LANGUAGE MODELS MAY RUN, AND WHERE.

Nobody outside this company chooses a model (D-1411): an operator sets the one that answers
calls (`agents/own_model.py`) and the ones Pip and the dashboard run on
(`Settings.copilot_*_model`), and all of them are Google's. This module is the one predicate
both sides ask before a model is used.

THREE CONDITIONS, AND ONLY ONE OF THEM IS IN SOURCE

1. **Merit** — this repository permits the model for that job: its request-field traps are ones
   we mitigate, and it sits in a cost tier the job can carry. A reviewed commit
   (`whyb_shared.engine.LLM_MODELS`).
2. **The key** — our Google key is installed.
3. **The price is billable** — an operator has attested what this account actually pays
   (`billing/rates.py` owns it). `llm_inr_per_ktok` raises on a model nobody priced, so using
   one would surface that raise on a metering path after the vendor was paid: a charge we can
   never record (hard rule 7).

`unofferable_reason()` says which condition failed, in one sentence an operator can act on,
because the three have three different fixes.

A FUNCTION, NEVER A CONSTANT: a key installed at 14:00 and a price attested at 14:05 change the
answer twice with no release, and a module-level set would answer for the process's first
second forever.

WHAT THIS MODULE DOES NOT DO: it holds no key, stores no attestation and reads no database. The
ops console owns both and reaches this module through the installed readers below, so the money
module never imports the console and every rule here runs in a test without a database.
"""

from __future__ import annotations

from collections.abc import Callable
from typing import Final, Literal

from whyb_shared.engine import (
    LLM_MODELS,
    OFF_CALL_LLM_MODELS,
    OWN_MODEL_CALL_LLM_MODELS,
    SELECTABLE_LLM_MODELS,
    LlmProvider,
)
from whyb_shared.model_lifecycle import MODEL_LIFECYCLE

from apps.api.billing.rates import llm_price_is_billable

#: WHO a "why this cannot be chosen" sentence is written for.
#:
#: An OPERATOR needs the actionable ground (a missing key, an unattested price) because fixing
#: it is theirs. A CLIENT has no ops console and no keys, so the ground tells them to do
#: something impossible; they are told the one thing they can act on. The split is chosen at
#: the ROUTE by realm, never inferred from a role, so an operator viewing a client's own screen
#: (read-only, D-22) sees exactly what the client sees.
LlmReasonAudience = Literal["operator", "client"]

# --- WHICH PROVIDERS THIS PLATFORM HOLDS A CREDENTIAL FOR -----------------------------
#
# `apps/api/ops/` owns where a key lives and who may write one; this module owns the question
# whether it is installed right now. The seam is one installed function, like
# `billing/rates.install_llm_price_attestations`.

#: A function returning every provider whose credential this platform holds. Installed by ops.
LlmCredentialReader = Callable[[], frozenset[LlmProvider]]

_credential_reader: LlmCredentialReader | None = None


def install_llm_credential_reader(reader: LlmCredentialReader | None) -> None:
    """Register where installed-credential state comes from. `None` uninstalls.

    The reader is synchronous and closes over a refreshed snapshot, because its callers sit on
    a publish path and behind a screen and none of them can await."""
    global _credential_reader
    _credential_reader = reader


def installed_llm_providers() -> frozenset[LlmProvider]:
    """The providers this platform holds a key for today; none with no reader installed."""
    return _credential_reader() if _credential_reader is not None else frozenset()


NO_CREDENTIAL_REASON: Final = (
    "this platform holds no API key for the provider that serves this model, so a call on it "
    "would authenticate against nothing — install the provider's key in the ops console"
)
NO_ATTESTED_PRICE_REASON: Final = (
    "nobody has recorded what this model costs on this account, and an unpriced minute is "
    "unmetered spend rather than a free one — enter the input and output price from the "
    "vendor invoice in the ops console"
)

#: Why our own model on a call may not run a model Google limits to earlier users (D-817).
#: Our Google project is a new one for Gemini 2.5: it answers 404 "no longer available to
#: new users" on both 2.5 models (live test, 18 Oct 2026), so the caller would hear an
#: apology on every turn.
ACCESS_RESTRICTED_REASON: Final = (
    "Google limits who may call this model, and our Google project gets 'no longer available "
    "to new users' on it, so a call on it would fail. Choose a model a new Google project can "
    "call"
)

#: What a model outside the catalogue is refused with, a withdrawn company's among them.
NOT_RUN_HERE_REASON: Final = "this platform does not run it"


def unofferable_reason(
    model: str, *, off_call: bool = False, own_model_call: bool = False
) -> str | None:
    """Why `model` cannot be used here, for an operator, or `None` when it can.

    The order is by whose problem it is: a provider with no key cannot be fixed by attesting a
    price, so the key is reported first and the reader is sent to one action at a time.

    `off_call` asks for our text jobs off calls (`OFF_CALL_LLM_MODELS`, D-786); the key and the
    billable price are asked exactly as for a call. `own_model_call` asks for calls on our
    Google key (`OWN_MODEL_CALL_LLM_MODELS`, D-817), where a model Google limits to earlier
    users (`ModelLifecycle.access_restriction`) is refused before the key is asked, because no
    key or price makes it answer our project.
    """
    if own_model_call:
        merit = OWN_MODEL_CALL_LLM_MODELS
    else:
        merit = OFF_CALL_LLM_MODELS if off_call else SELECTABLE_LLM_MODELS
    spec = LLM_MODELS.get(model)
    if spec is None or model not in merit:
        # A withdrawn model carries its own sentence, a better one than any generic phrasing.
        return (spec.withdrawn_reason if spec else None) or NOT_RUN_HERE_REASON
    if own_model_call and MODEL_LIFECYCLE[model].access_restriction:
        return ACCESS_RESTRICTED_REASON
    if spec.provider not in installed_llm_providers():
        return NO_CREDENTIAL_REASON
    if not llm_price_is_billable(model):
        return NO_ATTESTED_PRICE_REASON
    return None


#: The console settings that choose the assistant's models, judged by
#: `off_call_offerable_models` wherever they are shown.
ASSISTANT_MODEL_SETTINGS: Final = frozenset(
    {"copilot_fast_model", "copilot_planning_model", "copilot_hard_model"}
)


def off_call_offerable_models() -> frozenset[str]:
    """The models our text jobs off calls (Pip, photo reading, the dashboard assists) may run
    right now."""
    return frozenset(
        model for model in OFF_CALL_LLM_MODELS if unofferable_reason(model, off_call=True) is None
    )


def own_model_offerable_models() -> frozenset[str]:
    """The Google models a call on our key may run right now (D-817). This is what an operator
    may put an agent on and what the console default must be."""
    return frozenset(
        model
        for model in OWN_MODEL_CALL_LLM_MODELS
        if unofferable_reason(model, own_model_call=True) is None
    )


# --- MAY A CLIENT'S OWN CONTENT GO TO THIS PROVIDER? ----------------------------------
#
# A different question from "is the model offerable", under a different regime: a screen's
# content, a photographed page or a lead's details leave only for an account whose terms say
# the vendor does not train on them. Google's position is a property of OUR project's tier, so
# an operator attests it (`ops/dashboard_data_use_routes.py`, OPERATIONS §2 gate 41). Calls are
# NOT governed by this: they have a disclosed notice and an attestation of their own (D-839).

#: A function returning every provider whose data-use terms an operator has attested permit the
#: dashboard assist. Installed by ops, exactly like `LlmCredentialReader` above.
LlmDashboardDataUseReader = Callable[[], frozenset[LlmProvider]]

_data_use_reader: LlmDashboardDataUseReader | None = None


def install_dashboard_data_use_reader(reader: LlmDashboardDataUseReader | None) -> None:
    """Register where dashboard data-use attestations come from. `None` uninstalls."""
    global _data_use_reader
    _data_use_reader = reader


def dashboard_data_use_attested() -> frozenset[LlmProvider]:
    """The providers an operator has attested are on a tier the vendor does not train on.

    With no reader installed the answer is empty, which means "nobody has attested", never
    "the operator said no"."""
    return _data_use_reader() if _data_use_reader is not None else frozenset()


NO_DATA_USE_ATTESTATION_REASON: Final = (
    "nobody has attested that this platform's account with this provider is on a tier where "
    "the vendor does not train on submitted prompts and responses, and that nothing on that "
    "account opts our content back into the free-tier terms — the dashboard assistant sends "
    "a client's screen content, so both answers are needed; record them in the ops console "
    "(for Google, the Billing Tier column on AI Studio's Projects page, and Gemini API "
    "Logs/Datasets sharing OFF)"
)


def client_content_data_use_reason(
    provider: LlmProvider, *, attested: frozenset[LlmProvider] | None = None
) -> str | None:
    """Why a CLIENT'S OWN CONTENT may not be sent to `provider`, or `None` when it may.

    `attested` lets a caller ask about state it has already read, and the ops console must pass
    it: the default is the in-process snapshot, at most one poll stale, and an operator who has
    just recorded an attestation and is shown the ground it cleared has been told their write
    did not land.
    """
    permitted = dashboard_data_use_attested() if attested is None else attested
    return None if provider in permitted else NO_DATA_USE_ATTESTATION_REASON


__all__ = [
    "ACCESS_RESTRICTED_REASON",
    "ASSISTANT_MODEL_SETTINGS",
    "NOT_RUN_HERE_REASON",
    "NO_ATTESTED_PRICE_REASON",
    "NO_CREDENTIAL_REASON",
    "NO_DATA_USE_ATTESTATION_REASON",
    "LlmCredentialReader",
    "LlmDashboardDataUseReader",
    "LlmReasonAudience",
    "client_content_data_use_reason",
    "dashboard_data_use_attested",
    "install_dashboard_data_use_reader",
    "install_llm_credential_reader",
    "installed_llm_providers",
    "off_call_offerable_models",
    "own_model_offerable_models",
    "unofferable_reason",
]
