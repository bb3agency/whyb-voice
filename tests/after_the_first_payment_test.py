"""What must follow a payment, a refund, a dispute or a limit, asked of the whole road: who is
told, whether it is true, and whether it starts again by itself."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from apps.api.billing import auto_recharge, payments, reconciliation
from apps.api.billing.caps import apply_client_caps
from apps.api.billing.disputes import DisputeFacts, apply_dispute_event
from apps.api.billing.payment_objects import TOPUP, record_route
from apps.api.billing.payments import RefundEvent, claim_refund, credit_refund, find_topup
from apps.api.billing.razorpay_api import ProviderPayment
from apps.api.billing.service import record_entry
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.tenancy.closure import close_account
from apps.workers import razorpay_jobs
from sqlalchemy import text
from tests.auto_recharge_flow_test import _configured, _id, _mandate, _member, _notices, _tenant
from tests.decision_notices_test import Mailbox
from tests.spend_cap_alarm_test import THIS_MONTH, _bill, _plan
from tests.spend_cap_alarm_test import _tenant as _calling_tenant

__all__ = ["_configured"]

pytestmark = [pytest.mark.rls]


async def _paid(tenant_id: UUID, amount: str) -> str:
    payment_id = _id("pay")
    async with tenant_session(tenant_id) as session:
        await payments.credit_captured_payment(
            session,
            payment=payments.CapturedPayment(
                payment_id=payment_id,
                tenant_id=tenant_id,
                amount_inr=Decimal(amount),
                currency="INR",
            ),
        )
    return payment_id


async def _spent(tenant_id: UUID, amount: str) -> None:
    async with tenant_session(tenant_id) as session:
        await record_entry(
            session,
            tenant_id=tenant_id,
            delta=-Decimal(amount),
            reason="usage",
            ref=str(uuid.uuid4()),
            allow_negative=True,
        )


async def _dispute(tenant_id: UUID, payment_id: str, status: str, amount: str, did: str) -> None:
    async with tenant_session(tenant_id) as session:
        await apply_dispute_event(
            session,
            tenant_id=tenant_id,
            event=f"payment.dispute.{status}",
            dispute=DisputeFacts(
                dispute_id=did,
                payment_id=payment_id,
                amount_inr=Decimal(amount),
                status=status,
                phase="chargeback",
                reason_code="fraud",
                respond_by=None,
            ),
        )


async def _promised(tenant_id: UUID, kind: str) -> dict[str, Any]:
    async with untenanted_session() as session:
        payload = await session.scalar(
            text(
                "SELECT payload FROM outbox_messages WHERE job = 'send_payment_notice' "
                "AND payload->>'tenant_id' = :t AND payload->>'kind' = :k "
                "ORDER BY created_at DESC LIMIT 1"
            ),
            {"t": str(tenant_id), "k": kind},
        )
    assert payload is not None, f"{kind} was never promised"
    return dict(payload)


async def _read(monkeypatch: pytest.MonkeyPatch, tenant_id: UUID, kind: str) -> str:
    """The email behind the promise, as the client gets it, or how the job ended without one."""
    box = Mailbox()
    monkeypatch.setattr(razorpay_jobs, "get_transport", lambda _purpose=None: box)
    outcome = await razorpay_jobs.send_payment_notice({}, await _promised(tenant_id, kind))
    return box.sent[0]["body"] if box.sent else outcome


class _Bank:
    """The payment company: every charge it is asked for."""

    def __init__(self) -> None:
        self.asked: list[Decimal] = []

    async def create_charge_order(self, *, amount_inr: Decimal, **_: Any) -> str:
        self.asked.append(amount_inr)
        return _id("order")

    async def create_recurring_payment(self, **_: Any) -> str:
        return _id("pay")


async def _topping_itself_up(monkeypatch: pytest.MonkeyPatch) -> tuple[UUID, _Bank]:
    """An account with auto-recharge on: ₹2,000 when it falls below ₹500, ₹4,000 a month."""
    tenant_id = await _tenant()
    await _mandate(tenant_id, enabled=True, payer=await _member(tenant_id))
    bank = _Bank()
    monkeypatch.setattr(auto_recharge, "razorpay_api", lambda: bank)
    return tenant_id, bank


# --- a dispute, from opened to decided -----------------------------------------------------


async def test_a_dispute_that_opens_tells_the_owners_why_calls_stopped(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _tenant()
    payment_id, did = await _paid(tenant_id, "1000"), _id("disp")
    await _dispute(tenant_id, payment_id, "open", "400", did)
    await _dispute(tenant_id, payment_id, "under_review", "400", did)
    assert await _notices(tenant_id, "dispute_opened") == 1

    body = await _read(monkeypatch, tenant_id, "dispute_opened")
    assert "Outgoing calls are paused until it decides." in body
    assert "₹400 is held out of your calling credit" in body
    assert "Incoming calls keep working." in body

    await _dispute(tenant_id, payment_id, "won", "400", did)
    assert await _read(monkeypatch, tenant_id, "dispute_opened") == "superseded"


@pytest.mark.parametrize("status", ["lost", "won"])
async def test_a_decided_dispute_never_says_calls_are_back_on_with_no_credit(
    monkeypatch: pytest.MonkeyPatch, status: str
) -> None:
    tenant_id = await _tenant()
    payment_id, did = await _paid(tenant_id, "1000"), _id("disp")
    await _dispute(tenant_id, payment_id, "open", "1000", did)
    await _spent(tenant_id, "1000")
    await _dispute(tenant_id, payment_id, status, "1000", did)

    body = await _read(monkeypatch, tenant_id, f"dispute_{status}")
    assert "Outgoing calls are back on." not in body
    assert "They start again as soon as you add credit." in body


async def test_a_decided_dispute_names_the_limit_that_still_stops_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _tenant()
    payment_id, did = await _paid(tenant_id, "1000"), _id("disp")
    await _dispute(tenant_id, payment_id, "open", "400", did)
    async with tenant_session(tenant_id) as session:
        await apply_client_caps(session, tenant_id=tenant_id, cap_min=0, cap_spend=None)
    await _dispute(tenant_id, payment_id, "won", "400", did)

    body = await _read(monkeypatch, tenant_id, "dispute_won")
    assert "Outgoing calls are back on." not in body
    assert "reached its spending limit for the month" in body


# --- auto-recharge and money going back ----------------------------------------------------


async def test_a_refund_is_not_charged_again_by_auto_recharge(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The refund policy offers back an automatic top-up taken by mistake."""
    tenant_id, bank = await _topping_itself_up(monkeypatch)
    payment_id = await _paid(tenant_id, "2000")
    async with tenant_session(tenant_id) as session:
        paid = await find_topup(session, tenant_id=tenant_id, ref=payment_id)
        assert paid is not None
        await claim_refund(
            session,
            tenant_id=tenant_id,
            payment_id=payment_id,
            amount_inr=Decimal("2000"),
            payment_total_inr=Decimal("2000"),
            topup_entry_id=paid.entry_id,
        )
    assert await auto_recharge.maybe_start_recharge(tenant_id) == "refund_on_its_way"

    async with tenant_session(tenant_id) as session:
        await credit_refund(
            session,
            refund=RefundEvent(
                refund_id=_id("rfnd"),
                payment_id=payment_id,
                tenant_id=tenant_id,
                amount_inr=Decimal("2000"),
                currency="INR",
            ),
        )
        state = await auto_recharge.read_auto_recharge(session, tenant_id=tenant_id)
    assert not state.enabled
    assert await auto_recharge.maybe_start_recharge(tenant_id) == "off"
    assert bank.asked == []
    body = await _read(monkeypatch, tenant_id, "auto_recharge_disabled")
    assert "We refunded ₹2,000 to you, so auto top-up is off." in body
    assert "turn it on again on your billing page" in body


async def test_a_refund_leaves_a_well_filled_wallets_auto_recharge_alone(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """A payment made twice, one of them given back: the business is still calling."""
    tenant_id, bank = await _topping_itself_up(monkeypatch)
    await _paid(tenant_id, "2000")
    twice = await _paid(tenant_id, "2000")
    async with tenant_session(tenant_id) as session:
        await credit_refund(
            session,
            refund=RefundEvent(
                refund_id=_id("rfnd"),
                payment_id=twice,
                tenant_id=tenant_id,
                amount_inr=Decimal("2000"),
                currency="INR",
            ),
        )
    await _spent(tenant_id, "1700")
    assert await auto_recharge.maybe_start_recharge(tenant_id) == "started"
    assert bank.asked == [Decimal("2000")]


async def test_a_lost_dispute_is_not_charged_again_by_auto_recharge(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, bank = await _topping_itself_up(monkeypatch)
    payment_id, did = await _paid(tenant_id, "2000"), _id("disp")
    await _dispute(tenant_id, payment_id, "open", "2000", did)
    await _dispute(tenant_id, payment_id, "lost", "2000", did)
    assert await auto_recharge.maybe_start_recharge(tenant_id) == "off"
    assert bank.asked == []
    assert "Your bank returned a payment to you" in await _read(
        monkeypatch, tenant_id, "auto_recharge_disabled"
    )


async def test_the_monthly_limit_of_auto_recharge_is_told_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _bank = await _topping_itself_up(monkeypatch)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE auto_recharge_settings SET monthly_cap_inr = 2000"))
        await session.execute(
            text(
                "INSERT INTO auto_recharge_charges (id, tenant_id, order_id, amount_inr, status, "
                "settled_at) VALUES (:id, :t, :o, 2000, 'captured', now())"
            ),
            {"id": uuid.uuid4(), "t": tenant_id, "o": _id("order")},
        )
    for _ in range(3):
        assert await auto_recharge.maybe_start_recharge(tenant_id) == "monthly_cap_reached"
    assert await _notices(tenant_id, "recharge_limit_reached") == 1
    body = await _read(monkeypatch, tenant_id, "recharge_limit_reached")
    assert "go past the ₹2,000 you allow in a month" in body


async def test_a_top_up_started_on_an_empty_wallet_does_not_promise_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _bank = await _topping_itself_up(monkeypatch)
    assert await auto_recharge.maybe_start_recharge(tenant_id) == "started"
    body = await _read(monkeypatch, tenant_id, "recharge_started")
    assert "keep running" not in body
    assert "your calls stay stopped until then" in body


# --- the monthly limit ---------------------------------------------------------------------


@pytest.mark.parametrize("own", [False, True])
async def test_reaching_the_monthly_limit_tells_the_client_whose_limit_it_is(
    monkeypatch: pytest.MonkeyPatch, own: bool
) -> None:
    """Only our staff were alarmed, and the client's campaigns stood paused for its Resume."""
    tenant_id, agent_id, _ = await _calling_tenant("limittold")
    await _plan(tenant_id, cap_min=None if own else 10, included_min=0)
    if own:
        async with tenant_session(tenant_id) as session:
            await apply_client_caps(session, tenant_id=tenant_id, cap_min=10, cap_spend=None)
    await _bill(tenant_id, agent_id, seconds=360, spend="12", ended=THIS_MONTH)
    assert await _notices(tenant_id, "spend_limit_reached") == 0
    for _ in range(2):
        await _bill(tenant_id, agent_id, seconds=360, spend="12", ended=THIS_MONTH)
    assert await _notices(tenant_id, "spend_limit_reached") == 1

    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE organizations SET billing_email = 'owner@example.com'"))
    body = await _read(monkeypatch, tenant_id, "spend_limit_reached")
    assert "10 minutes, so outgoing calls have stopped." in body
    assert ("the monthly limit you set" in body) is own
    assert ("raise the limit on your billing page" in body) is own
    assert "Press Resume on each one" in body


# --- money on a closed account -------------------------------------------------------------


async def test_money_that_lands_on_a_closed_account_is_reported(
    monkeypatch: pytest.MonkeyPatch, caplog: pytest.LogCaptureFixture
) -> None:
    """An automatic top-up the bank took a day after the client closed. Its credit is forfeited
    with the account, so somebody has to give the money back."""
    tenant_id, _bank = await _topping_itself_up(monkeypatch)
    assert await auto_recharge.maybe_start_recharge(tenant_id) == "started"
    async with tenant_session(tenant_id) as session:
        order_id = str(await session.scalar(text("SELECT order_id FROM auto_recharge_charges")))
        await close_account(session, tenant_id=tenant_id, reason="leaving", closed_by=None)
    with caplog.at_level("ERROR"):
        await _paid(tenant_id, "2000")
        async with tenant_session(tenant_id) as session:
            await auto_recharge.settle_charge(
                session, tenant_id=tenant_id, order_id=order_id, payment_id=None, captured=True
            )
    assert "payment_on_closed_account" in [getattr(r, "code", None) for r in caplog.records]
    body = await _read(monkeypatch, tenant_id, "recharge_captured")
    assert "had started before your account was closed" in body
    assert "Reply to this email if you want it returned." in body


async def test_the_same_top_up_twice_in_a_row_is_reported(
    caplog: pytest.LogCaptureFixture,
) -> None:
    """The Refund Policy says we look for a duplicate payment. Another amount is not one."""
    tenant_id = await _tenant()
    with caplog.at_level("ERROR"):
        await _paid(tenant_id, "2000")
        await _paid(tenant_id, "3000")
        assert "topup_paid_twice" not in [getattr(r, "code", None) for r in caplog.records]
        second = await _paid(tenant_id, "2000")
    raised = [r for r in caplog.records if getattr(r, "code", None) == "topup_paid_twice"]
    assert len(raised) == 1
    assert second in str(raised[0].__dict__)


async def test_a_payment_found_after_the_account_closed_is_not_called_credit(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The daily check found it a day later, and the account had closed: nobody can use it, or open
    the billing page the email led to."""
    tenant_id = await _tenant()
    await _paid(tenant_id, "2000")
    async with tenant_session(tenant_id) as session:
        await close_account(session, tenant_id=tenant_id, reason="leaving", closed_by=None)
        await auto_recharge.owe_payment_received_notice(
            session, tenant_id=tenant_id, amount_inr=Decimal("2000")
        )
    body = await _read(monkeypatch, tenant_id, "payment_received")
    assert "has arrived, but your account is closed" in body
    assert "calling credit" not in body and "/billing" not in body
    assert "Reply to this email if you want it returned." in body


# --- money the client was waiting for ------------------------------------------------------


async def test_a_payment_whose_report_never_came_is_told_when_it_is_found(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The screen said "you can leave this page", and the daily check credits it a day later."""
    tenant_id = await _tenant()
    order_id = _id("order")
    async with tenant_session(tenant_id) as session:
        await record_route(
            session,
            tenant_id=tenant_id,
            object_id=order_id,
            kind="order",
            purpose=TOPUP,
            amount_inr=Decimal("2000"),
        )
    now = datetime.now(UTC)
    paid = ProviderPayment(
        payment_id=_id("pay"),
        status="captured",
        amount_paise=200000,
        currency="INR",
        order_id=order_id,
        method="upi",
        international=False,
        token_id=None,
        customer_id=None,
        notes={},
        error_code=None,
        created_at=int(now.timestamp()) - 3600,
    )
    report = reconciliation.ReconciliationReport(window_days=3)
    for _ in range(2):
        await reconciliation._check_payment(paid, report, at=now)
    assert report.credited_late == [paid.payment_id]
    assert await _notices(tenant_id, "payment_received") == 1
    body = await _read(monkeypatch, tenant_id, "payment_received")
    assert "We added ₹2,000 to your calling credit." in body
    assert "/go-live" in body, "its first payment opened the guide"


def test_a_payment_after_going_live_leads_to_billing() -> None:
    email = razorpay_jobs.compose(
        "payment_received", amount_inr="500", reason=None, business="Acme", slug="acme"
    )
    assert "/c/acme/billing" in email.text and "Next:" not in email.text


async def test_a_payment_smaller_than_what_is_owed_does_not_sound_like_calls_are_back(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _tenant()
    await _paid(tenant_id, "500")
    await _spent(tenant_id, "1500")
    await _paid(tenant_id, "600")
    async with tenant_session(tenant_id) as session:
        await auto_recharge.owe_payment_received_notice(
            session, tenant_id=tenant_id, amount_inr=Decimal("600")
        )
    body = await _read(monkeypatch, tenant_id, "payment_received")
    assert "your calls stay stopped until you add more credit" in body
