"""`plans.llm_model_surcharge`: what a PAST month charged for a model its client chose (D-455).

No call made since D-1411 can carry the charge (`tests/llm_model_metering_test.py` proves it at
the meter). What is held here is that the months which did carry it read exactly as they were
sold:

1. A NULL surcharge bills as if the column did not exist.
2. Priced from the ledger stamp, never from `agents.llm_model`.
3. A month that straddles a switch totals exactly.
4. A model the platform chose was never surcharged, and now every model is the platform's choice.
5. The SQL and the Python agree about which minutes carry it.

CONCURRENCY: every test mints its own tenant and touches no global row.

Run: uv run pytest -q tests/llm_model_surcharge_test.py
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents.model_labels import client_model_label
from apps.api.billing.invoice import build_invoice
from apps.api.billing.models import Plan
from apps.api.billing.rates import (
    CLIENT_CHOSEN_LLM_SOURCES,
    PLATFORM_LLM_SOURCE,
    SURCHARGEABLE_LLM_MODELS,
    is_surchargeable_llm_model,
)
from apps.api.billing.service import (
    _SURCHARGED_MODEL_SQL,
    UNSURCHARGED_MODEL,
    _surcharge_binds,
    calling_revenue_inr,
    month_charges_inr,
    priced_llm_surcharge,
    to_paise,
    usage_summary,
)
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.conftest import create_org_with_receptionist
from tests.smoke_pipeline_test import _seed_tenant
from whyb_shared.engine import LLM_MODEL_NAMES, LLM_MODELS
from whyb_shared.past_llm_models import PAST_LLM_MODELS, PLAN_RATE_MODEL_REFERENCE

OVERAGE_RATE = Decimal("8.0000")
SURCHARGE = Decimal("1.5000")

#: A model a client could once pick for a charge.
UPGRADED_MODEL = "gpt-4.1-mini"


async def _tenant() -> UUID:
    created = await create_org_with_receptionist(
        name="Surcharge Clinic",
        slug=f"surcharge-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
        # `managed`, named rather than inherited (D-521 moved the default to `prepaid`).
        # Every fixture below writes a PLAN with `included_min`, an `overage_rate` and an
        # `llm_model_surcharge`, and the assertions are that the live counter and the
        # statement agree about those rupees. On a prepaid month the minutes are priced
        # at the published list rate instead, so the counter and the statement would be
        # about two different arithmetics — which is what the failure looked like.
        plan_tier="managed",
    )
    return UUID(str(created["id"]))


async def _plan(tenant_id: UUID, *, included: int, surcharge: Decimal | None) -> None:
    """The plan row, and the motion that reads it.

    THE TIER IS SET HERE rather than at each fixture because a `plans` row with an
    included allowance, an overage rate and an `llm_model_surcharge` IS the invoiced
    motion — the two facts belong together, and the tests below assert that the live
    counter and the statement agree about those rupees. D-521 moved the platform default
    to `prepaid`, which prices minutes at the published list rate and ignores the
    allowance, so a fixture that took the default would have the counter and the
    statement doing two different arithmetics. Some callers reach here already on
    `managed`; the write is idempotent.
    """
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET plan_tier = 'managed' WHERE id = :t"),
            {"t": tenant_id},
        )
        await session.execute(
            text(
                "INSERT INTO plans (id, tenant_id, monthly_fee, included_min, overage_rate, "
                "llm_model_surcharge, concurrency_ceiling, created_at, updated_at) "
                "VALUES (:i, :t, 1000.00, :inc, :rate, :sur, 10, now(), now())"
            ),
            {
                "i": uuid7(),
                "t": tenant_id,
                "inc": included,
                "rate": OVERAGE_RATE,
                "sur": surcharge,
            },
        )


async def _set_surcharge(tenant_id: UUID, surcharge: Decimal | None) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE plans SET llm_model_surcharge = :s WHERE tenant_id = :t"),
            {"s": surcharge, "t": tenant_id},
        )


async def _bill_minutes(
    tenant_id: UUID, *, minutes: int, model: str | None, source: str | None
) -> None:
    """Meter `minutes` of talk time carrying the D-454 stamp the pipeline writes.

    Written straight into `usage_events` rather than through `_meter` on purpose: this
    file is about the READER, and a fixture that could only reach the ledger through the
    writer would stop covering a row shape the writer no longer produces — a call metered
    before D-454 stamped anything, which is `model=None, source=None`.
    """
    async with tenant_session(tenant_id) as session:
        agent_id = uuid7()
        await session.execute(
            text(
                "INSERT INTO agents (id, tenant_id, name, direction, disclosure_line, "
                "ai_disclosure_line, recording_notice_line, caller_memory_notice_line, status, "
                "engine, created_at, updated_at) VALUES (:a, :t, 'Surcharge', 'outbound', 'Idi "
                "AI assistant.', 'Idi AI assistant.', 'This call is being recorded.', 'I keep a "
                "short note of what you ask about.', 'live', 'fake', now(), now())"
            ),
            {"a": agent_id, "t": tenant_id},
        )
        call_id = uuid7()
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, to_e164, "
                "status, created_at, updated_at) VALUES (:i, :t, :a, :e, 'outbound', "
                "'+919876500001', 'completed', now(), now())"
            ),
            {"i": call_id, "t": tenant_id, "a": agent_id, "e": f"exec_{uuid.uuid4().hex[:12]}"},
        )
        meta: dict[str, str] = {"tts_tier": "premium", "tts_tier_source": "agent_config"}
        if model is not None:
            meta["llm_model"] = model
        if source is not None:
            meta["llm_model_source"] = source
        await session.execute(
            text(
                "INSERT INTO usage_events (id, tenant_id, call_id, unit_type, qty, "
                "unit_cost_paid, occurred_at, meta, created_at) VALUES (:i, :t, :c, "
                "'telephony_s', :qty, 0.5000, now(), CAST(:meta AS jsonb), now())"
            ),
            {
                "i": uuid7(),
                "t": tenant_id,
                "c": call_id,
                "qty": minutes * 60,
                "meta": _json(meta),
            },
        )


def _json(value: dict[str, str]) -> str:
    import json

    return json.dumps(value)


async def _summary(tenant_id: UUID) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        return await usage_summary(session, tenant_id=tenant_id)


# ============================================================================
# 1. The column: shape, no default, and NULL changing nothing
# ============================================================================


def test_the_column_is_nullable_money_and_carries_no_default() -> None:
    """A default here would be an invented price. `llm_cost_inr_per_minute` is what the
    dearer model costs US and says in as many words that it is not a client price, so a
    retail surcharge derived from it would be our margin published as a rate."""
    column = Plan.__table__.c.llm_model_surcharge
    assert column.nullable, "NULL is 'this plan quotes no model surcharge'"
    assert column.default is None and column.server_default is None
    assert (column.type.precision, column.type.scale) == (12, 4), (
        "the surcharge is added to `overage_rate`; a different precision beside it is a "
        "rounding argument waiting to happen (hard rule 7)"
    )


async def test_a_null_surcharge_bills_exactly_as_the_month_did_before_the_column() -> None:
    """THE property that makes this shippable. Every plan row in the database is NULL, so
    the same month must price identically with the column unset — including a month where
    every minute ran on the upgraded model, which is the only case that could differ."""
    tenant_id = await _tenant()
    await _plan(tenant_id, included=100, surcharge=None)
    await _bill_minutes(tenant_id, minutes=120, model=UPGRADED_MODEL, source="organization")

    unset = await _summary(tenant_id)
    assert unset["overage_minutes"] == Decimal("20.00")
    assert unset["overage_cost_inr"] == to_paise(Decimal("20") * OVERAGE_RATE)
    assert unset["llm_surcharge_rate_inr"] is None, "no default may be invented"
    assert unset["llm_surcharge_inr"] == Decimal("0.00")
    assert unset["llm_surcharge_minutes"] == Decimal("0.00")
    assert unset["llm_surcharge_models"] == []

    await _set_surcharge(tenant_id, SURCHARGE)
    priced = await _summary(tenant_id)
    # The BASE arithmetic is untouched — a surcharge adds, it does not replace.
    assert priced["overage_cost_inr"] == unset["overage_cost_inr"]
    assert priced["llm_surcharge_minutes"] == Decimal("120.00"), (
        "the surcharge is charged on every minute that ran on the upgraded model, "
        "including the ones inside the included allowance — those minutes cost us 2.7x "
        "too, and a surcharge that vanished under the allowance would leave the whole "
        "defect open for a managed client who never goes into overage"
    )
    assert priced["llm_surcharge_inr"] == to_paise(Decimal("120") * SURCHARGE)
    assert priced["llm_surcharge_models"] == [UPGRADED_MODEL]


async def test_a_zero_surcharge_is_not_the_same_fact_as_an_unquoted_one() -> None:
    """Both charge ₹0.00 and neither prints a line; what differs is the RATE published,
    which is how a screen tells 'we give the upgrade away' from 'nobody has decided'."""
    tenant_id = await _tenant()
    await _plan(tenant_id, included=0, surcharge=Decimal("0"))
    await _bill_minutes(tenant_id, minutes=10, model=UPGRADED_MODEL, source="agent")

    summary = await _summary(tenant_id)
    assert summary["llm_surcharge_rate_inr"] == Decimal("0.00")
    assert summary["llm_surcharge_inr"] == Decimal("0.00")

    await _set_surcharge(tenant_id, None)
    assert (await _summary(tenant_id))["llm_surcharge_rate_inr"] is None


# ============================================================================
# 2. WHICH minutes carry it — the stamp, and the two spellings of the rule
# ============================================================================


def _surcharged(model: str | None, source: str | None) -> bool:
    """The rule as the meter applied it while clients chose models."""
    return source in CLIENT_CHOSEN_LLM_SOURCES and is_surchargeable_llm_model(model)


def test_the_models_that_ever_carried_the_charge_are_the_ones_that_carried_it() -> None:
    """Written out: a model joining or leaving this set re-prices closed months."""
    assert {
        "gpt-4.1-mini",
        "gpt-5.4-mini",
        "gpt-5.6-luna",
        "gemini-3.5-flash-lite",
        "gemini-3.1-flash-lite",
        "gemini-3.8-flash",
        "gemini-2.5-flash",
    } == SURCHARGEABLE_LLM_MODELS
    # Cheaper than the plan rate's reference on both legs: never an upgrade.
    assert not is_surchargeable_llm_model("gemini-2.5-flash-lite")
    assert not is_surchargeable_llm_model(PLAN_RATE_MODEL_REFERENCE)
    assert not is_surchargeable_llm_model(None)
    assert not is_surchargeable_llm_model("a-name-we-never-had")


def test_every_surchargeable_model_was_dearer_on_both_legs() -> None:
    reference = PAST_LLM_MODELS[PLAN_RATE_MODEL_REFERENCE]
    for model in SURCHARGEABLE_LLM_MODELS:
        price = PAST_LLM_MODELS[model] if model in PAST_LLM_MODELS else LLM_MODELS[model].price
        assert price.input_usd_per_mtok > reference.input_usd_per_mtok, model
        assert price.output_usd_per_mtok > reference.output_usd_per_mtok, model


def test_a_model_the_platform_chose_is_never_surcharged() -> None:
    assert _surcharged(UPGRADED_MODEL, "agent")
    assert _surcharged(UPGRADED_MODEL, "organization")
    assert not any(_surcharged(model, PLATFORM_LLM_SOURCE) for model in LLM_MODEL_NAMES)
    assert not _surcharged(None, None)


@pytest.mark.parametrize("model", [*sorted(LLM_MODEL_NAMES), "", "gpt-retired-9"])
@pytest.mark.parametrize("source", ["agent", "organization", "platform", ""])
async def test_the_sql_and_the_python_bucket_a_row_identically(model: str, source: str) -> None:
    """The twin, guarded rather than trusted.

    Over every pair, including a model name the catalogue never held, which is what a
    historical row can look like.
    """
    tenant_id = await _tenant()
    meta: dict[str, str] = {}
    if model:
        meta["llm_model"] = model
    if source:
        meta["llm_model_source"] = source
    async with tenant_session(tenant_id) as session:
        answer = (
            await session.execute(
                text(f"SELECT {_SURCHARGED_MODEL_SQL} FROM (SELECT CAST(:m AS jsonb) AS meta) r"),
                # The fragment's own binds, from the one helper the production callers
                # use. Spelling them here instead would make this twin agree with a rule
                # nobody ships — the failure mode the test exists to refuse, one level up.
                {"m": _json(meta), **_surcharge_binds()},
            )
        ).scalar()
    expected = model if _surcharged(model or None, source or None) else UNSURCHARGED_MODEL
    assert str(answer) == expected, (
        f"SQL and Python disagree about ({model!r}, {source!r}): the month's buckets and "
        "the meter's would drift, and `spend_state.billed_inr` would stop telescoping"
    )


async def test_the_price_comes_from_the_ledger_and_not_from_the_live_agent_row() -> None:
    """Switching model must not re-price a month that has already run.

    The call below is stamped `platform`, so it carries no surcharge. Setting the ACCOUNT
    onto the upgraded model afterwards — which is what a client does on the settings
    screen — must leave that month exactly where it was.
    """
    tenant_id = await _tenant()
    await _plan(tenant_id, included=0, surcharge=SURCHARGE)
    await _bill_minutes(tenant_id, minutes=30, model=PLAN_RATE_MODEL_REFERENCE, source="platform")
    before = await _summary(tenant_id)

    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET default_llm_model = :m WHERE id = :t"),
            {"m": UPGRADED_MODEL, "t": tenant_id},
        )
    after = await _summary(tenant_id)
    assert after["llm_surcharge_inr"] == before["llm_surcharge_inr"] == Decimal("0.00")
    assert after["llm_surcharge_models"] == before["llm_surcharge_models"] == []


# ============================================================================
# 3. A month that straddles a switch
# ============================================================================


async def test_a_month_that_straddles_a_model_switch_totals_exactly() -> None:
    """The obvious place for a wrong total: some minutes at one surcharge and some at
    another, in one month, on one statement."""
    tenant_id = await _tenant()
    await _plan(tenant_id, included=0, surcharge=SURCHARGE)
    # 40 minutes on the base model, then the client switches and runs 25 more.
    await _bill_minutes(
        tenant_id, minutes=40, model=PLAN_RATE_MODEL_REFERENCE, source="organization"
    )
    await _bill_minutes(tenant_id, minutes=25, model=UPGRADED_MODEL, source="organization")

    summary = await _summary(tenant_id)
    assert summary["minutes_used"] == Decimal("65.00")
    assert summary["llm_surcharge_minutes"] == Decimal("25.00"), (
        "only the minutes after the switch carry it — the ones before ran on the model "
        "the plan's rate is struck at"
    )
    assert summary["llm_surcharge_inr"] == to_paise(Decimal("25") * SURCHARGE)
    assert summary["overage_cost_inr"] == to_paise(Decimal("65") * OVERAGE_RATE), (
        "the base arithmetic prices every minute, surcharged or not"
    )
    # What the client owes for the month's calling, both halves, from the one function
    # that answers it for the invoice and for the margin panel alike.
    assert to_paise(
        calling_revenue_inr(
            plan_tier="managed",
            overage_cost_inr=summary["overage_cost_inr"],
            llm_surcharge_inr=summary["llm_surcharge_inr"],
            # MANAGED, so what the wallet was charged is not read at all: this motion is
            # invoiced against a retainer and takes no lot debit. A number nothing else in
            # this file uses, so a managed answer that ever moved with it would be
            # unmistakable.
            prepaid_charged_inr=Decimal("999.00"),
        )
    ) == to_paise(Decimal("65") * OVERAGE_RATE + Decimal("25") * SURCHARGE)


async def test_the_surcharged_minutes_are_a_part_of_the_months_own_minutes() -> None:
    """Both partitions of the month are allocated over the SAME total, so the surcharged
    share can never exceed — or fail to be a part of — what the panel publishes."""
    tenant_id = await _tenant()
    await _plan(tenant_id, included=0, surcharge=SURCHARGE)
    # Durations chosen so seconds/60 does not land on a paisa boundary in any bucket.
    for seconds, model in (
        (7, PLAN_RATE_MODEL_REFERENCE),
        (41, UPGRADED_MODEL),
        (211, UPGRADED_MODEL),
    ):
        await _bill_seconds(tenant_id, seconds=seconds, model=model)

    summary = await _summary(tenant_id)
    assert Decimal("0") < summary["llm_surcharge_minutes"] < summary["minutes_used"]
    assert summary["llm_surcharge_inr"] == to_paise(summary["llm_surcharge_minutes"] * SURCHARGE), (
        "the published total is the published minutes times the published rate, exactly"
    )


async def _bill_seconds(tenant_id: UUID, *, seconds: int, model: str) -> None:
    """A call of an awkward length, so the paise allocation actually has a remainder."""
    async with tenant_session(tenant_id) as session:
        agent_id = uuid7()
        await session.execute(
            text(
                "INSERT INTO agents (id, tenant_id, name, direction, disclosure_line, "
                "ai_disclosure_line, recording_notice_line, caller_memory_notice_line, status, "
                "engine, created_at, updated_at) VALUES (:a, :t, 'Surcharge', 'outbound', 'Idi "
                "AI assistant.', 'Idi AI assistant.', 'This call is being recorded.', 'I keep a "
                "short note of what you ask about.', 'live', 'fake', now(), now())"
            ),
            {"a": agent_id, "t": tenant_id},
        )
        call_id = uuid7()
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, to_e164, "
                "status, created_at, updated_at) VALUES (:i, :t, :a, :e, 'outbound', "
                "'+919876500001', 'completed', now(), now())"
            ),
            {"i": call_id, "t": tenant_id, "a": agent_id, "e": f"exec_{uuid.uuid4().hex[:12]}"},
        )
        await session.execute(
            text(
                "INSERT INTO usage_events (id, tenant_id, call_id, unit_type, qty, "
                "unit_cost_paid, occurred_at, meta, created_at) VALUES (:i, :t, :c, "
                "'telephony_s', :qty, 0.5000, now(), CAST(:meta AS jsonb), now())"
            ),
            {
                "i": uuid7(),
                "t": tenant_id,
                "c": call_id,
                "qty": seconds,
                "meta": _json(
                    {
                        "tts_tier": "premium",
                        "tts_tier_source": "agent_config",
                        "llm_model": model,
                        "llm_model_source": "organization",
                    }
                ),
            },
        )


# ============================================================================
# 4. The invoice says which choice caused the number
# ============================================================================


async def test_the_invoice_carries_its_own_line_naming_the_model() -> None:
    """A client seeing a bigger number must be able to see the line that caused it — and
    the line has to multiply out, because that is the first arithmetic anyone checks."""
    tenant_id = await _tenant()
    await _plan(tenant_id, included=10, surcharge=SURCHARGE)
    await _bill_minutes(tenant_id, minutes=50, model=UPGRADED_MODEL, source="agent")

    async with tenant_session(tenant_id) as session:
        invoice = await build_invoice(session, tenant_id=tenant_id)

    upgrade = [item for item in invoice["line_items"] if "AI model upgrade" in item["description"]]
    assert len(upgrade) == 1, "one surcharge rate means one line, whatever models ran"
    (line,) = upgrade
    # The client's own choice, named as the TIER they chose it by — never the model id.
    assert client_model_label(UPGRADED_MODEL) in line["description"]
    assert UPGRADED_MODEL not in line["description"]
    assert line["qty"] == Decimal("50.00")
    assert line["unit_inr"] == SURCHARGE
    assert line["amount_inr"] == to_paise(Decimal("50") * SURCHARGE)
    assert to_paise(line["qty"] * line["unit_inr"]) == line["amount_inr"], (
        "every line multiplies out — the promise `billing/invoice.py` makes in its module docstring"
    )
    # Rule 46(g): the SAC is on every line, so the document stays a valid tax invoice.
    assert {item["sac"] for item in invoice["line_items"]} == {invoice["supplier"]["sac"]}
    assert invoice["subtotal_inr"] == to_paise(
        sum((item["amount_inr"] for item in invoice["line_items"]), Decimal("0"))
    ), "the subtotal is the sum of the lines and nothing else"
    assert invoice["total_inr"] == to_paise(invoice["subtotal_inr"] + invoice["gst_inr"])


async def test_an_unsurcharged_month_prints_no_upgrade_line() -> None:
    """A ₹0.00 line invites a dispute about nothing — the same rule the overage follows."""
    tenant_id = await _tenant()
    await _plan(tenant_id, included=0, surcharge=None)
    await _bill_minutes(tenant_id, minutes=5, model=UPGRADED_MODEL, source="agent")
    async with tenant_session(tenant_id) as session:
        invoice = await build_invoice(session, tenant_id=tenant_id)
    assert not [i for i in invoice["line_items"] if "AI model upgrade" in i["description"]]


# ============================================================================
# 5. The counter the cap is judged on moves with the bill
# ============================================================================


async def test_a_new_call_in_a_month_that_was_surcharged_adds_no_surcharge() -> None:
    """The month D-1411 shipped in holds both kinds of minute. `spend_state.billed_inr`, which the
    compliance gate's ceiling is judged on, moves by exactly what the statement moves by, and the
    surcharged minutes stay the ones already sold."""
    from apps.workers.pipeline import _meter
    from tests.llm_model_metering_test import _snapshot

    tenant_id, agent_id = await _seed_tenant(f"fakeagent_sur_{uuid.uuid4().hex[:8]}")
    await _plan(tenant_id, included=0, surcharge=SURCHARGE)
    await _bill_minutes(tenant_id, minutes=7, model=UPGRADED_MODEL, source="agent")
    before = await _summary(tenant_id)
    call_id = uuid7()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET llm_model = CAST(:m AS text) WHERE id = :a"),
            {"m": UPGRADED_MODEL, "a": agent_id},
        )
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
                "to_e164, status, created_at, updated_at) VALUES (:i, :t, :a, :e, 'outbound', "
                "'+919876500001', 'completed', now(), now())"
            ),
            {"i": call_id, "t": tenant_id, "a": agent_id, "e": f"exec_{uuid.uuid4().hex[:12]}"},
        )
    await _meter(tenant_id, call_id, _snapshot())

    after = await _summary(tenant_id)
    async with tenant_session(tenant_id) as session:
        billed = (
            await session.execute(
                text("SELECT billed_inr FROM spend_state WHERE tenant_id = :t"), {"t": tenant_id}
            )
        ).scalar_one()
    assert after["minutes_used"] > before["minutes_used"]
    assert after["llm_surcharge_minutes"] == before["llm_surcharge_minutes"] == Decimal("7.00")
    assert after["llm_surcharge_inr"] == before["llm_surcharge_inr"] > 0
    assert after["llm_surcharge_models"] == [UPGRADED_MODEL]
    assert billed == after["overage_cost_inr"] - before["overage_cost_inr"]


# ============================================================================
# 6. Isolation, refusals, and the decision nobody made for the founder
# ============================================================================


async def test_a_second_tenant_can_neither_read_nor_write_this_tenants_surcharge() -> None:
    """A column is not a separate security object, so `plans`' FORCEd `tenant_isolation`
    policy covers it — asserted rather than assumed (hard rule 1)."""
    mine = await _tenant()
    theirs = await _tenant()
    await _plan(mine, included=0, surcharge=SURCHARGE)

    async with tenant_session(theirs) as session:
        rows = (
            await session.execute(
                text("SELECT llm_model_surcharge FROM plans WHERE tenant_id = :t"), {"t": mine}
            )
        ).all()
        assert rows == []
        result = await session.execute(
            text("UPDATE plans SET llm_model_surcharge = 99 WHERE tenant_id = :t"), {"t": mine}
        )
        assert result.rowcount == 0

    async with tenant_session(mine) as session:
        still = (
            await session.execute(
                text("SELECT llm_model_surcharge FROM plans WHERE tenant_id = :t"), {"t": mine}
            )
        ).scalar()
    assert Decimal(str(still)) == SURCHARGE


@pytest.mark.parametrize("value", ["-0.0001", "-1"])
async def test_a_negative_surcharge_is_refused_by_the_schema(value: str) -> None:
    """`ck_plans_llm_model_surcharge_nonnegative`. A negative surcharge is not a discount
    for choosing the expensive model — it is a typo that would read as one, and it would
    let a model choice price a minute below the plan's own rate."""
    from sqlalchemy.exc import IntegrityError

    tenant_id = await _tenant()
    await _plan(tenant_id, included=0, surcharge=None)
    with pytest.raises(IntegrityError):
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE plans SET llm_model_surcharge = :s WHERE tenant_id = :t"),
                {"s": Decimal(value), "t": tenant_id},
            )


def test_nothing_in_the_codebase_derives_a_retail_model_surcharge() -> None:
    """The founder decision this slice deliberately does NOT make. Deleting this test is
    the moment somebody has to say where the number came from."""
    from pathlib import Path

    repo = Path(__file__).resolve().parent.parent
    offenders = []
    for path in (repo / "apps").rglob("*.py"):
        if "__pycache__" in str(path):
            continue
        for number, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            stripped = line.strip()
            if stripped.startswith("#") or "llm_model_surcharge" not in stripped:
                continue
            if "llm_model_surcharge = " in stripped and "Decimal(" in stripped:
                offenders.append(f"{path}:{number}")
    assert offenders == [], f"a retail model surcharge must be a founder decision: {offenders}"


def test_the_pricing_function_refuses_to_charge_for_an_unsurcharged_bucket() -> None:
    """`UNSURCHARGED_MODEL` holds every minute the plan does not surcharge, and it is
    handed IN so the surcharged share is visibly a part of the month — it must never be
    charged for."""
    priced = priced_llm_surcharge(
        minutes_by_model={UNSURCHARGED_MODEL: Decimal("500.00"), UPGRADED_MODEL: Decimal("10.00")},
        surcharge=SURCHARGE,
    )
    assert priced.minutes == Decimal("10.00")
    assert priced.models == (UPGRADED_MODEL,)
    assert priced.total_inr == to_paise(Decimal("10") * SURCHARGE)


def test_the_sources_that_carry_a_charge_are_the_two_a_client_chose_through() -> None:
    assert {"agent", "organization"} == CLIENT_CHOSEN_LLM_SOURCES
    assert PLATFORM_LLM_SOURCE not in CLIENT_CHOSEN_LLM_SOURCES


@pytest.mark.parametrize(
    ("fee", "overage", "surcharge", "expected"),
    [
        # The shipped shape: a managed plan, no surcharge quoted anywhere yet.
        ("4999.00", "10159.00", "0.0000", "15158.0000"),
        # The case D-455 exists for, and the one a browser sum got wrong for a while: an
        # account INSIDE its allowance whose own model choice still costs it money. The
        # total is neither zero nor the retainer.
        ("4999.00", "0.00", "180.7500", "5179.7500"),
        # Mid-onboarding: no plan row, so no retainer. None is not zero and must not be
        # read as one — the total is then the calling alone.
        (None, "0.00", "60.0000", "60.0000"),
    ],
)
def test_the_month_total_is_the_three_published_components_and_nothing_else(
    fee: str | None, overage: str, surcharge: str, expected: str
) -> None:
    """`month_charges_inr` on the managed motion, where `calling_revenue_inr` passes the
    overage straight through.

    WHY THIS TEST IS HERE AND NOT ONLY IN A SCREEN TEST. Until this function existed the
    addition happened in the BROWSER, over the three fields the panel publishes — and a
    total computed in a language with one numeric type is a second implementation of a
    bill. The arithmetic now has one home and this is what pins it: the three components a
    client can read off their own panel must add to the figure printed beside them, exactly,
    with no fourth term and nothing dropped.

    FAILS IF: a component stops being included (the retainer and the surcharge have each
    been omitted from a "spend this month" figure in this repo's history), a `None` fee is
    read as anything but nothing, or the sum starts rounding before its caller asks it to.
    """
    answer = month_charges_inr(
        monthly_fee_inr=None if fee is None else Decimal(fee),
        calling_inr=calling_revenue_inr(
            plan_tier="managed",
            overage_cost_inr=Decimal(overage),
            llm_surcharge_inr=Decimal(surcharge),
            # MANAGED: the wallet is not read on this branch — there is no wallet.
            prepaid_charged_inr=Decimal("999.00"),
        ),
    )
    assert answer == Decimal(expected)


def test_the_client_total_and_the_admin_revenue_are_the_same_expression() -> None:
    """What a client owes and what we book are one number seen from two sides.

    They were two expressions in two modules — `usage_summary` published components and no
    total while `margin_for_tenant` summed its own revenue — which is precisely how a
    panel and a margin report come to disagree about a month. `margin_for_tenant` now
    calls this function, and this asserts the identity directly so that stays true if
    somebody re-inlines it.
    """
    fee, overage, surcharge = Decimal("4999.00"), Decimal("10159.00"), Decimal("60.0000")
    calling = calling_revenue_inr(
        plan_tier="managed",
        overage_cost_inr=overage,
        llm_surcharge_inr=surcharge,
        prepaid_charged_inr=Decimal("999.00"),
    )
    assert month_charges_inr(monthly_fee_inr=fee, calling_inr=calling) == fee + calling


def test_the_total_is_unquantized_so_its_two_callers_can_round_once_each() -> None:
    """The panel quantizes to paise; the margin panel subtracts a cost first and divides.

    A pre-rounded return would round twice on the margin path and could move a paisa —
    the same argument `calling_revenue_inr` makes one function down about
    `prepaid_billed_inr`. Driven with a fee carrying a sub-paise fraction, which is
    ordinary rather than exotic: `MONEY_Q` is four decimals.
    """
    answer = month_charges_inr(
        monthly_fee_inr=Decimal("0.0001"),
        calling_inr=calling_revenue_inr(
            plan_tier="managed",
            overage_cost_inr=Decimal("0.0002"),
            llm_surcharge_inr=Decimal("0.0000"),
            prepaid_charged_inr=Decimal("999.00"),
        ),
    )
    assert answer == Decimal("0.0003"), "the fraction survives the addition"


@pytest.fixture(autouse=True)
def _gst_registered_supplier(monkeypatch: pytest.MonkeyPatch):
    """Register a specimen GST supplier for this suite.

    These tests assert the TAX-INVOICE arithmetic (18% GST split into heads), which is only
    lawful once WHYB Voice is GST-registered. An UNregistered supplier now issues a bill of
    supply with no tax (CGST s.32, Rule 49; billing/invoice.py), so without a registered
    supplier ``gst_inr`` would be zero and these arithmetic assertions would test nothing.
    The specimen GSTIN is Telangana (36) so an intra-State supply splits into CGST+SGST.
    """
    from apps.api.core.settings import get_settings

    monkeypatch.setenv("GST_SUPPLIER_LEGAL_NAME", "WHYB Voice")
    monkeypatch.setenv("GST_SUPPLIER_ADDRESS", "Plot 42, Madhapur, Hyderabad 500081")
    monkeypatch.setenv("GST_SUPPLIER_GSTIN", "36AABCC1234D1Z5")
    monkeypatch.setenv("GST_SUPPLY_SAC", "998315")
    get_settings.cache_clear()
    yield
    get_settings.cache_clear()
