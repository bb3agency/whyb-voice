"""The ledger names the language model a call ran, and no model adds a charge (D-454, D-1411).

`usage_events` is append-only, so the model is stamped when the call is metered or it is gone.
The model is ours to choose: whatever an old column of the agent or the account still names, the
stamp says `platform`, which is the one source nothing surcharges.

Run: uv run pytest -q tests/llm_model_metering_test.py
"""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from apps.api.agents.own_model import own_model_for
from apps.api.billing.rates import PLATFORM_LLM_SOURCE
from apps.api.billing.service import usage_summary
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.workers.pipeline import _meter
from sqlalchemy import text
from tests.smoke_pipeline_test import _seed_tenant
from whyb_shared.engine import CostBreakdown, ExecutionSnapshot

#: The dearest model a client could once pick for a charge.
_OLD_CHOICE = "gpt-5.4-mini"


def _snapshot() -> ExecutionSnapshot:
    """A priced, billable execution — the only shape `_meter` writes rows for.

    `llm_inr` is zero: the in-call language leg runs on our own key, so the engine charges us
    nothing for it, which is why the model is recorded by NAME.
    """
    return ExecutionSnapshot(
        engine_call_id=f"exec_{uuid.uuid4().hex[:12]}",
        status="completed",
        raw_status="completed",
        terminal=True,
        billable_ready=True,
        duration_s=120,
        cost=CostBreakdown(
            total_inr=Decimal("6.0000"),
            platform_inr=Decimal("3.0000"),
            network_inr=Decimal("0.8000"),
            llm_inr=Decimal("0.0000"),
            tts_inr=Decimal("2.0000"),
            stt_inr=Decimal("1.0000"),
            source_currency="INR",
            source_amount=Decimal("6.0000"),
            fx_rate=Decimal("1"),
        ),
        engine="fake",
    )


async def _metered_call(
    label: str,
    *,
    agent_model: str | None = None,
    org_model: str | None = None,
    surcharge: Decimal | None = None,
) -> tuple[uuid.UUID, list[dict[str, Any]]]:
    """Seed a tenant whose old columns name these models, meter one call, return its rows.

    The columns are written by UPDATE because nothing in the app writes them any more; a value
    from before D-1411 is what a real row can hold.
    """
    tenant_id, agent_id = await _seed_tenant(f"fakeagent_{label}_{uuid.uuid4().hex[:8]}")
    call_id = uuid7()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET llm_model = CAST(:m AS text) WHERE id = :a"),
            {"m": agent_model, "a": agent_id},
        )
        await session.execute(
            text("UPDATE organizations SET default_llm_model = CAST(:m AS text) WHERE id = :t"),
            {"m": org_model, "t": tenant_id},
        )
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
                "to_e164, status, created_at, updated_at) VALUES (:i, :t, :a, :e, 'outbound', "
                "'+919876500001', 'completed', now(), now())"
            ),
            {"i": call_id, "t": tenant_id, "a": agent_id, "e": f"exec_{uuid.uuid4().hex[:12]}"},
        )
        if surcharge is not None:
            await session.execute(
                text("UPDATE organizations SET plan_tier = 'managed' WHERE id = :t"),
                {"t": tenant_id},
            )
            await session.execute(
                text(
                    "INSERT INTO plans (id, tenant_id, monthly_fee, included_min, overage_rate, "
                    "llm_model_surcharge, concurrency_ceiling, created_at, updated_at) "
                    "VALUES (:i, :t, 1000.00, 0, 8.0000, :sur, 10, now(), now())"
                ),
                {"i": uuid7(), "t": tenant_id, "sur": surcharge},
            )
    await _meter(tenant_id, call_id, _snapshot())
    async with tenant_session(tenant_id) as session:
        rows = (
            await session.execute(
                text(
                    "SELECT unit_type, meta, qty, unit_cost_paid FROM usage_events "
                    "WHERE tenant_id = :t AND call_id = :c ORDER BY unit_type"
                ),
                {"t": tenant_id, "c": call_id},
            )
        ).all()
    assert rows, "the call metered something"
    return tenant_id, [
        {"unit_type": r[0], "meta": r[1] or {}, "qty": r[2], "unit_cost_paid": r[3]} for r in rows
    ]


OLD_CHOICES = pytest.mark.parametrize(
    ("agent_model", "org_model"),
    [(None, None), (_OLD_CHOICE, None), (None, _OLD_CHOICE), (_OLD_CHOICE, "gpt-4.1-mini")],
    ids=["nothing on file", "the agent's old choice", "the account's", "both"],
)


@OLD_CHOICES
async def test_every_row_names_our_model_and_says_we_chose_it(
    agent_model: str | None, org_model: str | None
) -> None:
    _, rows = await _metered_call("stamp", agent_model=agent_model, org_model=org_model)

    assert len(rows) > 1, "the fixture must meter more than one unit type to prove this"
    assert {row["meta"]["llm_model"] for row in rows} == {own_model_for(None)}
    assert {row["meta"]["llm_model_source"] for row in rows} == {PLATFORM_LLM_SOURCE}


@OLD_CHOICES
async def test_no_new_call_can_take_a_model_charge(
    agent_model: str | None, org_model: str | None
) -> None:
    """The Terms say no model adds a charge. Held in the worst case the database can hold: the
    plan still quotes a surcharge and the old columns still name a model that once carried it."""
    tenant_id, _ = await _metered_call(
        "nocharge", agent_model=agent_model, org_model=org_model, surcharge=Decimal("1.5000")
    )

    async with tenant_session(tenant_id) as session:
        month = await usage_summary(session, tenant_id=tenant_id)
        counter = (
            await session.execute(
                text("SELECT billed_inr FROM spend_state WHERE tenant_id = :t"), {"t": tenant_id}
            )
        ).scalar_one()

    assert month["minutes_used"] > 0, "nothing was metered, so this proved nothing"
    assert month["llm_surcharge_minutes"] == month["llm_surcharge_inr"] == 0
    assert month["llm_surcharge_models"] == []
    assert counter == month["overage_cost_inr"] > 0


async def test_an_old_choice_does_not_move_our_cost() -> None:
    _, plain = await _metered_call("plain")
    _, chosen = await _metered_call("chosen", agent_model=_OLD_CHOICE)

    def _cost(rows: list[dict[str, Any]]) -> dict[str, Any]:
        return {row["unit_type"]: (row["qty"], row["unit_cost_paid"]) for row in rows}

    assert _cost(plain) == _cost(chosen)
