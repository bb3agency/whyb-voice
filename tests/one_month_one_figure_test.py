"""One client's month, added up on every surface that states it.

FAILS IF: the wallet, the statement, the usage tab, the daily spend, the admin margin, the admin
Spend page or Pip say a different figure, or a different number of calls, for the same month.
"""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from apps.api.analytics.data_figures import answer
from apps.api.billing import ai_quota, history
from apps.api.billing import service as billing
from apps.api.billing.attribution import period_attribution
from apps.api.billing.credit_routes import (
    credit_adjustment_confirmation,
    record_payment_confirmation,
)
from apps.api.billing.invoice import build_invoice
from apps.api.billing.number_rental import charge_number_rental, today_ist
from apps.api.billing.played_calls import meter_played_call
from apps.api.copilot import ask_data
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.audit_2026_12_25_same_rupee_test import _balance, _charged_call, _pay
from tests.gemini_serving import record_gemini_prices
from tests.money_walk_test import _tenant
from tests.spend_attribution_test import _client, _make_admin, _make_member
from whyb_shared.engine import COPILOT_FAST_MODEL_DEFAULT, PlayedCall

pytestmark = [pytest.mark.rls]

PAID = Decimal("5000.00")
RENT = Decimal("499.00")
STEP = Decimal("0.75")


@pytest.fixture(autouse=True)
def _our_models_are_priced(monkeypatch: pytest.MonkeyPatch) -> None:
    record_gemini_prices(monkeypatch)


async def _message_call(tenant_id: UUID, agent_id: UUID, *, heard_s: int) -> None:
    """A call that played a message; `heard_s` 0 is one nobody picked up."""
    call_id, now = uuid7(), datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, to_e164, "
                "status, created_at, updated_at) VALUES (:i, :t, :a, :e, 'outbound', "
                "'+919876500001', :status, now(), now())"
            ),
            {
                "i": call_id,
                "t": tenant_id,
                "a": agent_id,
                "e": f"exec_{uuid4().hex[:12]}",
                "status": "completed" if heard_s else "no_answer",
            },
        )
        await meter_played_call(
            session,
            tenant_id=tenant_id,
            call_id=call_id,
            played=PlayedCall(
                message_id=uuid7(), seconds=Decimal(24), step_seconds=15, step_inr=STEP
            ),
            engine="pipecat",
            duration_s=heard_s,
            line_minutes=Decimal(1) if heard_s else Decimal(0),
            line_inr_per_min=Decimal("0.38"),
            began_at=now,
            at=now,
        )


async def _month(tenant_id: UUID, agent_id: UUID) -> None:
    """Both voices, message calls heard and not, a number's rent and the extra AI help."""
    await _pay(tenant_id, str(PAID))
    await _charged_call(tenant_id, agent_id, minutes="10", voice="clear")
    await _charged_call(tenant_id, agent_id, minutes="3.5", voice="studio")
    for heard_s in (20, 0, 0):
        await _message_call(tenant_id, agent_id, heard_s=heard_s)
    async with tenant_session(tenant_id) as session:
        await charge_number_rental(
            session,
            tenant_id=tenant_id,
            number_id=uuid4(),
            anchor=today_ist(),
            period_start=today_ist(),
            inr_per_month=RENT,
        )
    async with tenant_session(tenant_id) as session:
        await ai_quota.record_ai_assist_usage(
            session,
            tenant_id=tenant_id,
            ref=ai_quota.new_assist_ref(),
            tokens_in=9_000_000,
            tokens_out=3_000_000,
            model=COPILOT_FAST_MODEL_DEFAULT,
            feature="script_draft",
        )
        bought = await ai_quota.purchase_ai_overage(
            session, tenant_id=tenant_id, accepted_amount_inr=ai_quota.ai_overage_block_inr()
        )
    assert bought.charged


async def test_every_surface_says_the_same_rupees(monkeypatch: pytest.MonkeyPatch) -> None:
    # The month's last hour sells no extra AI help.
    monkeypatch.setattr(ai_quota, "month_is_ending", lambda _month: False)
    tenant_id, agent_id = await _tenant()
    await _month(tenant_id, agent_id)
    spent = PAID - await _balance(tenant_id)
    block = ai_quota.ai_overage_block_inr()

    async with tenant_session(tenant_id) as session:
        invoice = await build_invoice(session, tenant_id=tenant_id)
        usage = await billing.usage_summary(session, tenant_id=tenant_id)
        margin = await billing.margin_for_tenant(session, tenant_id=tenant_id)
        series = await history.spend_series(
            session, tenant_id=tenant_id, start=today_ist(), end=today_ist(), agents=False
        )
        asked = await answer(
            session,
            tenant_id=tenant_id,
            query=ask_data.read_query({"measures": ["spent"], "dates": "all"}),
        )

    assert invoice["total_inr"] == spent, "the statement bills what left the wallet"
    assert series.spent_inr == spent
    assert asked.cell("spent").value == spent
    assert margin["revenue_inr"] == spent, "the margin books what the statement bills"
    assert margin["ai_help_revenue_inr"] == block
    assert usage["month_charges_inr"] == spent - RENT - block, "the usage tab is the calls alone"

    token = await _make_admin()
    async with _client() as http:
        page = await http.get(
            f"/v1/admin/tenants/{tenant_id}/spend", headers={"Authorization": f"Bearer {token}"}
        )
        card = await http.get(
            f"/v1/admin/tenants/{tenant_id}/margin", headers={"Authorization": f"Bearer {token}"}
        )
    assert page.status_code == card.status_code == 200, (page.text, card.text)
    body = page.json()
    assert Decimal(body["revenue_inr"]) == Decimal(card.json()["revenue_inr"]) == spent
    parts = ("period_charge_inr", "rental_revenue_inr", "ai_help_revenue_inr")
    assert sum(Decimal(body[part]) for part in parts) == spent


async def test_every_surface_counts_the_same_calls() -> None:
    """Two message calls nobody picked up are no more "calls billed" on the Spend page than on the
    usage tab and the statement beside it."""
    tenant_id, agent_id = await _tenant()
    await _charged_call(tenant_id, agent_id, minutes="1", voice="clear")
    for heard_s in (20, 0, 0):
        await _message_call(tenant_id, agent_id, heard_s=heard_s)

    async with tenant_session(tenant_id) as session:
        usage = await billing.usage_summary(session, tenant_id=tenant_id)
        invoice = await build_invoice(session, tenant_id=tenant_id)
        spend = await period_attribution(session, tenant_id=tenant_id)
    owner = await _make_member(tenant_id)
    async with _client() as http:
        mine = await http.get("/v1/billing/spend", headers={"Authorization": f"Bearer {owner}"})
        ours = await http.get(
            f"/v1/admin/tenants/{tenant_id}/spend",
            headers={"Authorization": f"Bearer {await _make_admin()}"},
        )

    assert usage["calls"] == invoice["usage"]["calls"] == spend.calls == 2
    assert [agent.calls for agent in spend.by_agent] == [2]
    assert ours.json()["calls"] == ours.json()["cost_all_in"]["calls"] == 2
    assert mine.json()["calls"] == len(mine.json()["top_calls"]) == 2
    assert Decimal(mine.json()["itemised_charge_inr"]) == usage["month_charges_inr"]


async def test_the_credit_history_calls_each_charge_what_it_is(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Extra AI help read "Calls" in the history and in the file downloaded from it."""
    monkeypatch.setattr(ai_quota, "month_is_ending", lambda _month: False)
    tenant_id, agent_id = await _tenant()
    await _month(tenant_id, agent_id)
    owner = await _make_member(tenant_id)
    async with _client() as http:
        page = await http.get(
            "/v1/billing/wallet/ledger", headers={"Authorization": f"Bearer {owner}"}
        )
    assert page.status_code == 200, page.text
    named = {
        entry["delta_inr"]: entry["label"]
        for entry in page.json()["entries"]
        if entry["reason"] == "usage"
    }
    assert named[f"-{ai_quota.ai_overage_block_inr()}"] == "Extra AI help"
    assert named[f"-{RENT}"] == "Phone number rental"
    assert {label for label in named.values() if label} == {
        "Extra AI help",
        "Phone number rental",
        "Message call",
    }


async def test_a_payment_typed_wrong_and_taken_off_again_is_neither_added_nor_spent() -> None:
    """₹500 typed as ₹5,000: the ₹4,500 taken off read as credit the client had spent."""
    tenant_id, agent_id = await _tenant()
    path = f"/v1/admin/tenants/{tenant_id}/credits"
    operator = {"Authorization": f"Bearer {await _make_admin()}"}
    async with _client() as http:
        typed = await http.post(
            path,
            headers={**operator, "X-Confirm-Action": record_payment_confirmation(tenant_id)},
            json={"amount_inr": "5000.00", "payment_ref": "UTR-ZERO-TOO-MANY"},
        )
        assert typed.status_code == 200, typed.text
        entry = UUID(typed.json()["entry_id"])
        righted = await http.post(
            f"{path}/adjustments",
            headers={**operator, "X-Confirm-Action": credit_adjustment_confirmation(entry)},
            json={
                "amount_inr": "4500.00",
                "corrects_entry_id": str(entry),
                "reason": "one zero too many",
            },
        )
        assert righted.status_code == 200, righted.text
    await _charged_call(tenant_id, agent_id, minutes="10", voice="clear")

    owner = {"Authorization": f"Bearer {await _make_member(tenant_id)}"}
    async with _client() as http:
        used = (await http.get("/v1/billing/credit-usage", headers=owner)).json()["all_time"]
        listed = (await http.get("/v1/billing/statements", headers=owner)).json()["statements"][0]
        wallet = (await http.get("/v1/billing/wallet", headers=owner)).json()
    async with tenant_session(tenant_id) as session:
        series = await history.spend_series(
            session, tenant_id=tenant_id, start=today_ist(), end=today_ist(), agents=False
        )
    assert (used["added_inr"], used["spent_inr"]) == ("500.00", "45.00")
    assert (listed["credit_added_inr"], listed["wallet_spent_inr"]) == ("500.00", "45.00")
    assert listed["total_inr"] == wallet["drawdown"]["spent_inr"] == "45.00"
    assert series.spent_inr == Decimal("45.00")
    assert wallet["balance_inr"] == "455.00"
