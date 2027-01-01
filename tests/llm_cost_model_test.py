"""The INR cost model for the LLM legs: every model priced, and no silent default.

A cost function that prices the DEFAULT model while the process runs ANOTHER is a metering defect
with no other detector: it does not crash or fail a type check, and it writes rows onto an
append-only ledger (hard rule 4) that cannot be corrected afterwards. So the whole chain takes the
model explicitly and none of it defaults, asserted from the SIGNATURES because that is the
property.

Money is `Decimal` end to end (hard rule 7). The DB-backed half is `tests/ai_quota_test.py`.
"""

from __future__ import annotations

import dataclasses
import inspect
from datetime import date
from decimal import Decimal
from typing import Any

import pytest
from apps.api.billing.ai_quota import (
    AiQuota,
    assist_nominal_inr,
    record_ai_assist_usage,
    reference_assist_cost_inr,
)
from apps.api.billing.rates import (
    MONEY_Q,
    PLANNING_USD_INR,
    PRICED_LLM_MODELS,
    ROUNDING,
    LlmPriceAttestation,
    install_llm_price_attestations,
    llm_cost_inr_per_minute,
    llm_inr_per_ktok,
    llm_price_is_billable,
    llm_reference_inr_per_ktok,
)
from apps.api.core.settings import get_settings
from tests.gemini_serving import record_gemini_prices
from whyb_shared.engine import LLM_MODELS, SELECTABLE_LLM_MODELS
from whyb_shared.past_llm_models import PAST_LLM_MODELS, PLAN_RATE_MODEL_REFERENCE

#: Two of our own models, 2.5 times apart: a wrong one cannot pass for the right one.
CHEAP_MODEL = "gemini-2.5-flash-lite"
DEAR_MODEL = "gemini-3.1-flash-lite"


def list_price_usd_per_mtok(model: str) -> dict[str, Decimal]:
    """The vendor's published dollars for `model`, never retyped here."""
    price = PAST_LLM_MODELS[model] if model in PAST_LLM_MODELS else LLM_MODELS[model].price
    return {"in": price.input_usd_per_mtok, "out": price.output_usd_per_mtok}


#: The published curve, ₹/min at 1, 5 and 10 minutes, per model: the figures TRD §10.1 quotes and
#: `scripts/check_docs_drift.py` scores the doc against.
#:
#: PINNED AS LITERALS ON PURPOSE, exactly as `tests/ai_quota_test.py` pins the reference
#: assist: this is the number a founder reasons about margin from and the number a doc
#: repeats in prose, so a change to the price table, the exchange rate, the reference
#: conversation or the rounding mode must be a deliberate edit to this block rather than
#: something a derivation quietly absorbs. A test that re-derived the figure would pass on
#: any of those changes and tell nobody the published number had moved.
PUBLISHED_CURVE: dict[str, dict[int, Decimal]] = {
    "gpt-4o-mini": {1: Decimal("0.1021"), 5: Decimal("0.1638"), 10: Decimal("0.2411")},
    "gemini-2.5-flash-lite": {
        1: Decimal("0.0678"),
        5: Decimal("0.1089"),
        10: Decimal("0.1602"),
    },
}


# --- 1. the price table covers exactly the models the console can select ---------------


def test_every_model_a_call_may_run_has_a_published_price_and_so_does_the_plan_rate() -> None:
    """Both directions: a model with no price is a `ValueError` at metering time, and a price for
    nothing is a number that rots until it is quoted by mistake."""
    assert SELECTABLE_LLM_MODELS | {PLAN_RATE_MODEL_REFERENCE} == PRICED_LLM_MODELS
    assert set(PUBLISHED_CURVE) == PRICED_LLM_MODELS, (
        "a model was added or removed and this file's published curve was not updated"
    )


def test_the_rupee_table_derives_from_the_one_published_dollar_price() -> None:
    """The derivation, not the numbers, so the test survives a price change and the
    numbers do not.

    The defect it exists for: INR literals with the exchange rate already folded in. Two
    surfaces price the same models (the in-call leg and the dashboard assist), the vendor
    publishes dollars, and a constant that has already multiplied cannot be corrected when
    either half moves.
    """
    for model in PRICED_LLM_MODELS:
        usd = list_price_usd_per_mtok(model)
        inr = llm_reference_inr_per_ktok(model)
        assert set(inr) == {"in", "out"}, model
        for leg, usd_per_mtok in usd.items():
            expected = (usd_per_mtok * PLANNING_USD_INR / Decimal("1000")).quantize(
                MONEY_Q, rounding=ROUNDING
            )
            assert inr[leg] == expected, f"{model}/{leg}"
            # NUMERIC(12,4) is what `unit_cost_paid` stores; a fifth decimal is a price
            # the ledger would silently round.
            assert inr[leg] == inr[leg].quantize(MONEY_Q)
            assert inr[leg] > 0


def test_the_two_models_are_priced_far_enough_apart_to_be_worth_distinguishing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The non-vacuity guard: "the wrong model was priced" can only fail if the prices differ."""
    record_gemini_prices(monkeypatch)
    cheap, dear = llm_inr_per_ktok(CHEAP_MODEL), llm_inr_per_ktok(DEAR_MODEL)
    for leg in ("in", "out"):
        assert dear[leg] / cheap[leg] > Decimal("2.4"), leg


# --- 2. nothing in the chain will price a model it was not given ----------------------

#: Every entry point that turns tokens into rupees. Each must take `model` and none may
#: default it. Listed rather than discovered so that adding a fifth without a decision is
#: a visible edit here.
PRICING_ENTRY_POINTS = (
    llm_inr_per_ktok,
    llm_cost_inr_per_minute,
    reference_assist_cost_inr,
    assist_nominal_inr,
)


@pytest.mark.parametrize("fn", PRICING_ENTRY_POINTS, ids=lambda f: f.__name__)
def test_no_cost_function_defaults_to_a_model(fn: Any) -> None:
    """READ OFF THE SIGNATURE, because the default's absence IS the property.

    A test that merely called each function with each model would stay green the day
    somebody adds a default model "for convenience" — and that
    edit is the whole defect: every existing caller keeps compiling, every existing test
    keeps passing, and the callers that should have been updated to pass the live model
    silently price the shipped default instead.
    """
    parameter = inspect.signature(fn).parameters.get("model")
    assert parameter is not None, f"{fn.__name__} does not take a model at all"
    assert parameter.default is inspect.Parameter.empty, (
        f"{fn.__name__} defaults its model to {parameter.default!r} — a caller's silence "
        "must never read as a claim about which model is deployed"
    )


def test_the_per_minute_curve_will_not_be_called_without_a_model() -> None:
    """`model` is KEYWORD-ONLY there as well as undefaulted: `llm_cost_inr_per_minute(10)`
    reads like a complete question and is not one, and a positional third argument at a
    call site would be a model that looks like a duration."""
    assert (
        inspect.signature(llm_cost_inr_per_minute).parameters["model"].kind
        is inspect.Parameter.KEYWORD_ONLY
    )
    with pytest.raises(TypeError):
        llm_cost_inr_per_minute(10)  # type: ignore[call-arg]


def test_an_unpriced_model_is_refused_rather_than_approximated() -> None:
    """Both fallbacks are worse than the error: the default's price under-bills the dearer
    model, and a zero makes a leg look free. The message names what IS priced, because the
    reader hitting this is looking at a model identifier read back off a historical ledger
    row and needs to know the set has moved."""
    for unpriced in ("gpt-4o", "", "GPT-4O-MINI", "gemini-9.9-imaginary"):
        with pytest.raises(ValueError, match="not a model this repository knows"):
            llm_inr_per_ktok(unpriced)
        with pytest.raises(ValueError, match="no published reference price"):
            llm_reference_inr_per_ktok(unpriced)
        with pytest.raises(ValueError, match="no published reference price"):
            llm_cost_inr_per_minute(5, model=unpriced)


def test_a_catalogue_price_is_never_billable_however_selectable_the_model_is() -> None:
    """Hard rule 7: `llm_inr_per_ktok` opens on an operator's attestation, or on a catalogue figure
    somebody read from the vendor, and no Gemini figure here is filed as read.

    FAILS IF: it ever falls back to `LlmPrice`, or an entry is re-labelled `verified=True` to quiet
    it."""
    for model in LLM_MODELS:
        assert not llm_price_is_billable(model), model
        with pytest.raises(ValueError, match="no billable price"):
            llm_inr_per_ktok(model)
    for model in SELECTABLE_LLM_MODELS:
        assert llm_reference_inr_per_ktok(model)["in"] > 0, model


def test_an_attestation_sets_the_bill_and_leaves_the_reference_alone() -> None:
    model = CHEAP_MODEL
    reference = llm_reference_inr_per_ktok(model)["in"]
    attested = LlmPriceAttestation(
        model=model,
        input_usd_per_mtok=Decimal("0.165"),
        output_usd_per_mtok=Decimal("0.66"),
        read_on=date(2026, 8, 23),
        attested_by="founder",
        source="Google Cloud invoice",
    )
    install_llm_price_attestations(lambda: {model: attested})
    try:
        assert llm_inr_per_ktok(model)["in"] > reference
        assert llm_reference_inr_per_ktok(model)["in"] == reference
    finally:
        install_llm_price_attestations(None)


# --- 3. the published curve --------------------------------------------------------


@pytest.mark.parametrize("model", sorted(PRICED_LLM_MODELS))
def test_the_published_per_minute_curve_is_what_the_cost_model_computes(model: str) -> None:
    """The figures TRD §10.1 quotes, pinned. `scripts/check_docs_drift.py` holds the
    DOC to the function; this holds the FUNCTION to the decision it was published under,
    so a change to the reference conversation or the rounding mode cannot move a number a
    founder has already reasoned from without somebody editing this block."""
    for minutes, expected in PUBLISHED_CURVE[model].items():
        assert llm_cost_inr_per_minute(minutes, model=model) == expected


@pytest.mark.parametrize("model", sorted(PRICED_LLM_MODELS))
def test_the_leg_costs_more_per_minute_on_a_longer_call(model: str) -> None:
    """TRD §6.1: the full conversation is resent every turn, so input tokens grow through
    the call and a single "₹x/min" is a blended average a long call skews above. The shape
    is the finding and it is a property of the workload, not of the price — so it holds on
    every model, and a model whose curve went flat would mean the reference conversation
    had lost its history term."""
    curve = [llm_cost_inr_per_minute(n, model=model) for n in (1, 5, 10)]
    assert curve[0] < curve[1] < curve[2], curve
    with pytest.raises(ValueError):
        llm_cost_inr_per_minute(0, model=model)


# --- 4. the assist chain carries the model with the money -----------------------------


def test_an_assist_cannot_be_metered_at_a_price_that_disagrees_with_its_model() -> None:
    """THE STRUCTURAL FIX, asserted structurally.

    `record_ai_assist_usage` used to take the two per-ktok prices AND the model as three
    independent arguments — three values a caller kept in step by hand. Any caller that
    reached for the default's price while naming the configured model would write
    `unit_cost_paid` disagreeing with its own `meta.model`, on an append-only table, for
    every assist. The price is now derived from the model inside the writer, so that row
    is unrepresentable; this test is what stops a "convenience" override putting the hole
    back.
    """
    parameters = inspect.signature(record_ai_assist_usage).parameters
    assert "model" in parameters
    assert parameters["model"].default is inspect.Parameter.empty
    priced = [name for name in parameters if "price" in name or "cost" in name]
    assert not priced, (
        f"{priced} lets a caller state a price beside a model; the two can then disagree "
        "on a ledger row nobody can UPDATE"
    )


def test_the_assist_estimate_names_the_model_it_was_priced_for() -> None:
    """`AiQuota` carries the model, required, so no quota can publish an "about N assists"
    count without saying which model that count is for.

    The count genuinely moves with it — asserted on ONE allowance so the difference can
    only come from the model — which is what makes the required field worth having rather
    than decorative.
    """
    assert AiQuota.__dataclass_fields__["assist_model"].default is dataclasses.MISSING, (
        "a quota that can be built without a model can publish an estimate 2.6x too "
        "generous and look right"
    )

    def quota(model: str) -> AiQuota:
        return AiQuota(
            month="2026-08",
            plan_tier="self_serve",
            included_inr=Decimal("100.00"),
            used_inr=Decimal("0"),
            requests_used=0,
            kb_used_inr=Decimal("0"),
            kb_requests_used=0,
            extra_purchased_inr=Decimal("0"),
            platform_paused=False,
            assist_model=model,
        )

    cheap = quota(CHEAP_MODEL)
    dear = quota(DEAR_MODEL)
    assert cheap.requests_included > dear.requests_included
    assert cheap.requests_included == int(cheap.allowance_inr // cheap.nominal_assist_inr)
    assert dear.requests_included == int(dear.allowance_inr // dear.nominal_assist_inr)


def test_the_reference_assist_and_its_nominal_move_with_the_model() -> None:
    """The other half of the same chain: what one assist COSTS and what the screen PRICES
    it at, both per model, both derived. The margin is over-statement in the same
    direction on both models — an estimate is allowed to be pleasantly wrong and is never
    allowed to over-promise."""
    for model in (CHEAP_MODEL, DEAR_MODEL):
        cost = reference_assist_cost_inr(model)
        nominal = assist_nominal_inr(model)
        assert isinstance(cost, Decimal) and isinstance(nominal, Decimal)
        assert nominal > cost, f"{model}: the published estimate does not under-promise"
    assert reference_assist_cost_inr(CHEAP_MODEL) < reference_assist_cost_inr(DEAR_MODEL)


def test_no_figure_in_the_chain_is_ever_a_float(monkeypatch: pytest.MonkeyPatch) -> None:
    """Hard rule 7, scanned across the whole chain rather than trusted per function. A
    float here would not be visible in any other assertion in this file — `Decimal` and
    `float` compare equal often enough to pass everything above."""
    record_gemini_prices(monkeypatch)
    values: list[object] = []
    for model in SELECTABLE_LLM_MODELS:
        values.extend(list_price_usd_per_mtok(model).values())
        values.extend(llm_inr_per_ktok(model).values())
        values.extend(llm_cost_inr_per_minute(n, model=model) for n in (1, 5, 10))
        values.append(reference_assist_cost_inr(model))
        values.append(assist_nominal_inr(model))
    values.append(PLANNING_USD_INR)
    assert all(isinstance(value, Decimal) for value in values)
    assert not any(isinstance(value, float) for value in values)


# --- our cost is not the client's price, and the two must never be reconciled ---------


def test_no_client_billing_function_takes_a_model() -> None:
    """**A MODEL IDENTIFIER CANNOT REACH A CLIENT'S BILL — ONLY A RATE THE PLAN QUOTES.**

    They take MINUTES and a RATE the plan quotes. Which minutes of a past month carried a model
    charge is read once, off the ledger's stamp, never from a column somebody can edit.

    Asserted from the SIGNATURES rather than from a worked example, for the reason the
    rest of this file asserts signatures: the property is "the model cannot reach the
    client's bill", and an example only shows that it did not on one input.
    """
    from apps.api.billing.rates import prepaid_billed_inr
    from apps.api.billing.service import charge_for_call, priced_llm_surcharge, priced_overage

    for function in (
        prepaid_billed_inr,
        priced_overage,
        charge_for_call,
        priced_llm_surcharge,
    ):
        parameters = set(inspect.signature(function).parameters)
        assert not parameters & {"model", "llm_model", "assist_model"}, (
            f"{function.__name__} can now see which language model ran; a client's minute "
            "is billed at their plan's rate and must not vary with a model choice"
        )


#: The language leg may be at most this share of a client's whole minute. See the test
#: below for why it is a share rather than the "order of magnitude" this started as.
MAX_LLM_SHARE_OF_A_CLIENTS_MINUTE = Decimal("0.20")


def test_our_language_cost_is_nowhere_near_a_clients_per_minute_price() -> None:
    """The two numbers are different KINDS, and a screen that prints one as the other is
    out by roughly ten times.

    `self_serve_inr_per_min` is what a prepaid client is charged for a minute of calling.
    `llm_cost_inr_per_minute` is what ONE of the several legs inside that minute costs us.
    A share, not a multiple, because the ratio moves with two independent decisions: a vendor's
    price and the founder's.
    """
    client_rate = get_settings().self_serve_inr_per_min
    for model in PRICED_LLM_MODELS:
        ours = llm_cost_inr_per_minute(5, model=model)
        assert isinstance(ours, Decimal) and isinstance(client_rate, Decimal)
        assert ours < client_rate * MAX_LLM_SHARE_OF_A_CLIENTS_MINUTE, (
            f"{model}: our language leg ({ours}/min) is now more than "
            f"{MAX_LLM_SHARE_OF_A_CLIENTS_MINUTE:%} of what a client pays for a whole "
            f"minute ({client_rate}/min) — these are different numbers and neither is a "
            "substitute for the other"
        )


def test_a_non_positive_attested_price_is_refused() -> None:
    """`LlmPriceAttestation.__post_init__`'s first guard. A zero or negative rate bills
    every minute on that model at ₹0 and looks exactly like a working leg — the one
    metering failure nobody investigates — so the attestation refuses to exist rather than
    letting the number reach `unit_cost_paid`. Both legs of the price are checked."""
    good = {
        "model": DEAR_MODEL,
        "read_on": date(2026, 8, 23),
        "attested_by": "ops@whybvoice.com",
        "source": "ai studio invoice 2026-08",
    }
    with pytest.raises(ValueError, match="non-positive price"):
        LlmPriceAttestation(
            input_usd_per_mtok=Decimal("0"), output_usd_per_mtok=Decimal("4.50"), **good
        )
    with pytest.raises(ValueError, match="non-positive price"):
        LlmPriceAttestation(
            input_usd_per_mtok=Decimal("0.75"), output_usd_per_mtok=Decimal("-1"), **good
        )


def test_an_attestation_with_no_reader_or_no_source_is_refused() -> None:
    """The second guard. An attestation is stronger evidence than a vendor's page ONLY
    because somebody named is answering for it; a blank reader or a blank source makes it a
    number in a text box, which is the D-31/D-32 defect class. Whitespace does not count as
    an answer."""
    priced = {
        "model": DEAR_MODEL,
        "input_usd_per_mtok": Decimal("0.75"),
        "output_usd_per_mtok": Decimal("4.50"),
        "read_on": date(2026, 8, 23),
    }
    with pytest.raises(ValueError, match="no reader or no source"):
        LlmPriceAttestation(attested_by="   ", source="an invoice", **priced)
    with pytest.raises(ValueError, match="no reader or no source"):
        LlmPriceAttestation(attested_by="ops@whybvoice.com", source="", **priced)
