"""One rupee is the same rupee wherever it is shown, and leaves the wallet once.

Follows money across modules: a call's debit on the call list, the dashboard and the monthly
statement; a payment whose bank asks for it back; a payment refunded and then corrected by hand;
the ledger when the database's clock steps back; what Pip says a call will cost.
"""

from __future__ import annotations

import json
import random
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from apps.api.billing import credit_routes, history, tier_routes, wallet
from apps.api.billing import service as billing
from apps.api.billing.attribution import period_attribution
from apps.api.billing.credit_routes import AdjustmentIn, credit_adjustment_confirmation
from apps.api.billing.disputes import DisputeFacts, apply_dispute_event
from apps.api.billing.invoice import build_invoice
from apps.api.billing.lots import CallDemand
from apps.api.billing.payments import (
    CapturedPayment,
    RefundEvent,
    credit_captured_payment,
    credit_refund,
    hold_dashboard_refund,
)
from apps.api.billing.service import LotRates, find_topup, get_balance, record_entry
from apps.api.copilot.set_actions import dial_estimate
from apps.api.core.errors import ProblemError
from apps.api.core.stepup import StepUp
from apps.api.crm.service import list_calls
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.money_walk_test import _metered_call, _tenant
from tests.payment_operations_test import _admin, _request

pytestmark = [pytest.mark.rls]

#: Rates whose half minute is not a whole number of paise: ₹4.25 is ₹2.125, ₹8.25 is ₹4.125.
RATES = LotRates(Decimal("4.25"), Decimal("8.25"))


async def _charged_call(tenant_id: UUID, agent_id: UUID, *, minutes: str, voice: str) -> UUID:
    call_id = await _metered_call(
        tenant_id, agent_id, tier=None, seconds=str(Decimal(minutes) * 60)
    )
    async with tenant_session(tenant_id) as session:
        await billing.charge_for_call(
            session,
            tenant_id=tenant_id,
            call_id=call_id,
            demand=CallDemand(
                minutes=Decimal(minutes),
                voice_tier=voice,  # type: ignore[arg-type]
                fallback_rates=RATES,
            ),
        )
    return call_id


async def _pay(tenant_id: UUID, amount: str) -> str:
    payment_id = f"pay_{uuid4().hex[:14]}"
    async with tenant_session(tenant_id) as session:
        await credit_captured_payment(
            session,
            payment=CapturedPayment(
                payment_id=payment_id,
                tenant_id=tenant_id,
                amount_inr=Decimal(amount),
                currency="INR",
            ),
        )
    return payment_id


async def _balance(tenant_id: UUID) -> Decimal:
    async with tenant_session(tenant_id) as session:
        return (await get_balance(session, tenant_id=tenant_id)).amount_inr


# --- a call's cost ----------------------------------------------------------------------------


async def test_the_statement_the_dashboard_and_the_wallet_show_one_total() -> None:
    """₹2.125 and ₹4.125 rounded one by one are ₹6.26; the wallet paid ₹6.25."""
    tenant_id, agent_id = await _tenant()
    await _charged_call(tenant_id, agent_id, minutes="0.5", voice="clear")
    await _charged_call(tenant_id, agent_id, minutes="0.5", voice="studio")

    paid = -await _balance(tenant_id)
    async with tenant_session(tenant_id) as session:
        invoice = await build_invoice(session, tenant_id=tenant_id)
        usage = await billing.usage_summary(session, tenant_id=tenant_id)
        spend = await period_attribution(session, tenant_id=tenant_id)

    assert paid == Decimal("6.25")
    assert sum((line["amount_inr"] for line in invoice["line_items"]), Decimal(0)) == paid
    assert invoice["total_inr"] == paid
    assert usage["month_charges_inr"] == paid
    assert usage["clear_charges_inr"] + usage["studio_charges_inr"] == paid
    assert spend.period_charge_inr == paid


async def test_a_calls_cost_on_the_call_list_is_the_one_in_the_wallet() -> None:
    tenant_id, agent_id = await _tenant()
    call_id = await _charged_call(tenant_id, agent_id, minutes="0.5", voice="studio")
    async with tenant_session(tenant_id) as session:
        rows = await list_calls(session, include_credits=True)
        debit = await billing.read_entry_by_ref(
            session, tenant_id=tenant_id, reason="usage", ref=str(call_id)
        )
    assert debit is not None
    shown = next(row for row in rows if row.id == call_id)
    assert shown.credits_used_inr == str(billing.to_paise(-debit.amount_inr)) == "4.13"


async def test_pip_estimates_a_call_in_the_steps_it_is_billed_in() -> None:
    """A 20-second call is billed as half a minute, so ten of them are five minutes, not ten."""
    tenant_id, agent_id = await _tenant()
    await _pay(tenant_id, "1000.00")
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, to_e164, "
                "status, duration_s, ended_at, created_at, updated_at) VALUES (:i, :t, :a, :e, "
                "'outbound', '+919876500001', 'completed', 20, now(), now(), now())"
            ),
            {"i": uuid7(), "t": tenant_id, "a": agent_id, "e": f"exec_{uuid4().hex[:12]}"},
        )
        rates = {
            r.voice_tier: r.inr_per_min
            for r in await billing.credit_lots.voice_tier_rates(session, tenant_id=tenant_id)
        }
        found = await dial_estimate(session, tenant_id=tenant_id, agent_id=agent_id, calls=10)
    assert found.inr is not None
    assert found.inr in {billing.to_paise(Decimal(5) * rate) for rate in rates.values() if rate}


# --- money the bank or the client takes back ---------------------------------------------------


async def _dispute(tenant_id: UUID, payment_id: str, dispute_id: str, status: str) -> None:
    async with tenant_session(tenant_id) as session:
        await apply_dispute_event(
            session,
            tenant_id=tenant_id,
            event=f"payment.dispute.{status}",
            dispute=DisputeFacts(
                dispute_id=dispute_id,
                payment_id=payment_id,
                amount_inr=Decimal("400.00"),
                status=status,
                phase="chargeback",
                reason_code=None,
                respond_by=None,
            ),
        )


async def _figures(session: AsyncSession, tenant_id: UUID) -> wallet.Drawdown:
    balance = await get_balance(session, tenant_id=tenant_id)
    return (await wallet.read_runway(session, tenant_id=tenant_id, balance=balance))[1]


async def test_a_disputed_payment_is_neither_spent_nor_added() -> None:
    """The bank holding ₹400 of a payment is not ₹400 of calls, and its return is no new credit."""
    tenant_id, _agent = await _tenant()
    payment_id, dispute_id = await _pay(tenant_id, "1000.00"), f"disp_{uuid4().hex[:12]}"
    await _dispute(tenant_id, payment_id, dispute_id, "open")
    today = history.today_ist()
    async with tenant_session(tenant_id) as session:
        held = await _figures(session, tenant_id)
        series = await history.spend_series(session, tenant_id=tenant_id, start=today, end=today)
    assert (held.spent_inr, held.refunded_inr) == (Decimal(0), Decimal("400.00"))
    assert series.spent_inr == Decimal("0.00")

    await _dispute(tenant_id, payment_id, dispute_id, "won")
    async with tenant_session(tenant_id) as session:
        won = await _figures(session, tenant_id)
        usage = await tier_routes._period(
            session, tenant_id=tenant_id, period="all_time", start=None, end=None
        )
    assert (won.added_inr, won.spent_inr, won.refunded_inr) == (Decimal("1000.00"), 0, 0)
    assert (usage.added_inr, usage.spent_inr) == (Decimal("1000.00"), Decimal("0.00"))


async def test_what_was_added_spent_lapsed_and_returned_is_the_balance() -> None:
    """Whatever happens to a wallet, its screen's figures explain its balance."""
    walk = random.Random(20261225)
    for _ in range(4):
        tenant_id, agent_id = await _tenant()
        payments: list[str] = []
        disputes: list[tuple[str, str]] = []
        for _step in range(10):
            act = walk.choice(["pay", "call", "call", "dispute", "won", "refund"])
            if act == "pay" or not payments:
                payments.append(await _pay(tenant_id, str(walk.randint(500, 3000))))
            elif act == "call":
                await _charged_call(
                    tenant_id,
                    agent_id,
                    minutes=str(Decimal(walk.randint(1, 40)) / 2),
                    voice=walk.choice(["clear", "studio"]),
                )
            elif act == "dispute":
                pair = (payments[-1], f"disp_{uuid4().hex[:12]}")
                disputes.append(pair)
                await _dispute(tenant_id, *pair, "open")
            elif act == "won" and disputes:
                await _dispute(tenant_id, *disputes.pop(), "won")
            elif act == "refund":
                async with tenant_session(tenant_id) as session:
                    await credit_refund(
                        session,
                        refund=RefundEvent(
                            refund_id=f"rfnd_{uuid4().hex[:12]}",
                            payment_id=payments[-1],
                            tenant_id=tenant_id,
                            amount_inr=Decimal(walk.randint(10, 100)),
                            currency="INR",
                        ),
                    )
        async with tenant_session(tenant_id) as session:
            seen = await _figures(session, tenant_id)
            total = await session.scalar(
                text("SELECT SUM(delta) FROM credit_ledger WHERE tenant_id = :t"),
                {"t": tenant_id},
            )
            calls = await session.scalar(
                text(
                    "SELECT count(*) - count(DISTINCT ref) FROM credit_ledger "
                    "WHERE tenant_id = :t AND reason = 'usage'"
                ),
                {"t": tenant_id},
            )
        balance = await _balance(tenant_id)
        assert balance == total
        assert calls == 0
        assert seen.added_inr - seen.spent_inr - seen.expired_inr - seen.refunded_inr == balance, (
            seen
        )
        assert seen.spent_inr == seen.calls_inr


async def _take_back(tenant_id: UUID, entry_id: UUID, amount: str) -> Decimal:
    out = await credit_routes.record_adjustment(
        tenant_id=tenant_id,
        payload=AdjustmentIn(
            corrects_entry_id=entry_id, amount_inr=Decimal(amount), reason="recorded by mistake"
        ),
        request=_request(),
        principal=_admin(),
        step_up=StepUp(present=False, verified_at=None),
        x_confirm_action=credit_adjustment_confirmation(entry_id),
    )
    return out.balance_inr


def _refund(tenant_id: UUID, payment_id: str, amount: str) -> RefundEvent:
    return RefundEvent(
        refund_id=f"rfnd_{uuid4().hex[:12]}",
        payment_id=payment_id,
        tenant_id=tenant_id,
        amount_inr=Decimal(amount),
        currency="INR",
    )


async def _topup_entry(tenant_id: UUID, payment_id: str) -> UUID:
    async with tenant_session(tenant_id) as session:
        entry = await find_topup(session, tenant_id=tenant_id, ref=payment_id)
    assert entry is not None
    return entry.entry_id


async def test_a_refunded_payment_cannot_be_taken_back_a_second_time() -> None:
    """₹600 of ₹1,000 went back to the client's card; by hand only the other ₹400 can go."""
    tenant_id, _agent = await _tenant()
    await _pay(tenant_id, "5000.00")
    payment_id = await _pay(tenant_id, "1000.00")
    entry_id = await _topup_entry(tenant_id, payment_id)
    async with tenant_session(tenant_id) as session:
        await credit_refund(session, refund=_refund(tenant_id, payment_id, "600.00"))

    with pytest.raises(ProblemError) as refused:
        await _take_back(tenant_id, entry_id, "1000.00")
    assert refused.value.code == "adjustment_exceeds_entry"
    assert "400.00" in str(refused.value.detail)
    assert await _balance(tenant_id) == Decimal("5400.00")
    assert await _take_back(tenant_id, entry_id, "400.00") == Decimal("5000.00")


@pytest.mark.parametrize("by", ["refund", "dispute"])
async def test_a_payment_already_set_aside_cannot_be_taken_back(by: str) -> None:
    tenant_id, _agent = await _tenant()
    await _pay(tenant_id, "5000.00")
    payment_id = await _pay(tenant_id, "400.00")
    entry_id = await _topup_entry(tenant_id, payment_id)
    dispute_id = f"disp_{uuid4().hex[:12]}"
    if by == "dispute":
        await _dispute(tenant_id, payment_id, dispute_id, "open")
    else:
        async with tenant_session(tenant_id) as session:
            await hold_dashboard_refund(
                session,
                refund=_refund(tenant_id, payment_id, "400.00"),
                paid_entry_id=entry_id,
            )
    with pytest.raises(ProblemError) as refused:
        await _take_back(tenant_id, entry_id, "400.00")
    assert refused.value.code == "adjustment_exceeds_entry"
    assert await _balance(tenant_id) == Decimal("5000.00")
    if by == "dispute":
        # The bank gave it back, so the payment can be corrected like any other again.
        await _dispute(tenant_id, payment_id, dispute_id, "won")
        assert await _take_back(tenant_id, entry_id, "400.00") == Decimal("5000.00")


async def test_the_credits_page_offers_only_what_can_still_be_taken_back() -> None:
    tenant_id, _agent = await _tenant()
    payment_id = await _pay(tenant_id, "1000.00")
    async with tenant_session(tenant_id) as session:
        await credit_refund(session, refund=_refund(tenant_id, payment_id, "600.00"))
    page = await credit_routes.read_credits(
        tenant_id=tenant_id, principal=_admin(), request=_request(), limit=50
    )
    topup = next(entry for entry in page.entries if entry.reason == "topup")
    assert topup.reversible_inr == Decimal("400.00")


# --- the ledger itself ------------------------------------------------------------------------


async def test_a_clock_that_steps_back_loses_no_entry() -> None:
    """The newest entry's `balance_after` is the balance, so an entry written after the clock
    went back must still be the newest one."""
    tenant_id, _agent = await _tenant()
    ahead = datetime.now(UTC) + timedelta(minutes=5)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO credit_ledger (id, tenant_id, delta, reason, ref, balance_after, "
                "occurred_at, meta, created_at) VALUES (:i, :t, 100, 'grant', :r, 100, :at, "
                "CAST(:m AS jsonb), :at)"
            ),
            {
                "i": uuid7(),
                "t": tenant_id,
                "r": f"grant:{uuid4().hex}",
                "at": ahead,
                "m": json.dumps({"kind": "operator_grant"}),
            },
        )
    for _ in range(2):
        async with tenant_session(tenant_id) as session:
            await record_entry(
                session,
                tenant_id=tenant_id,
                delta=Decimal("50.00"),
                reason="grant",
                ref=f"grant:{uuid4().hex}",
            )
    assert await _balance(tenant_id) == Decimal("200.00")
