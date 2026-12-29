"""Money that comes back, comes late or comes twice."""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

import pytest
from apps.api.billing import payments, reconciliation
from apps.api.billing.caps import apply_client_caps
from apps.api.billing.first_payment import has_paid
from apps.api.billing.razorpay_api import ProviderRefundRow
from apps.api.billing.service import get_balance, record_entry
from apps.api.billing.terms import CommercialTerms, record_terms
from apps.api.billing.topup_band import topup_min_inr
from apps.api.compliance.service import account_dial_blockers
from apps.api.copilot import console_reads
from apps.api.copilot.tools import ToolContext
from apps.api.db.session import tenant_session
from apps.workers import wallet_alerts
from tests.after_the_first_payment_test import _dispute, _paid, _spent
from tests.auto_recharge_flow_test import _notices
from tests.payment_operations_test import FakeApi, _id, _provider_payment, _tenant

pytestmark = [pytest.mark.rls]


async def _paid_account(tenant_id: UUID) -> bool:
    async with tenant_session(tenant_id) as session:
        return await has_paid(session, tenant_id=tenant_id)


async def _balance(tenant_id: UUID) -> Decimal:
    async with tenant_session(tenant_id) as session:
        return (await get_balance(session, tenant_id=tenant_id)).amount_inr


@pytest.mark.parametrize(
    ("payment_status", "refund_status", "share", "paid"),
    [
        ("refunded", "processed", "1", False),
        ("refunded", "pending", "1", False),
        ("captured", "processed", "0.5", False),
        ("captured", "failed", "1", True),
        ("captured", None, "0", True),
    ],
)
async def test_a_payment_found_late_counts_only_what_of_it_we_still_hold(
    monkeypatch: pytest.MonkeyPatch,
    payment_status: str,
    refund_status: str | None,
    share: str,
    paid: bool,
) -> None:
    """No report of the payment or of its refund reached us. The daily check credited all of it
    before it read the refund, and that made the account a paid one, which is never undone."""
    tenant_id, pid = await _tenant(), _id("pay")
    amount = topup_min_inr()
    payment = _provider_payment(
        pid,
        status=payment_status,
        amount=payments.inr_to_paise(amount),
        notes={payments.NOTES_TENANT_KEY: str(tenant_id)},
    )
    back = amount * Decimal(share)
    refunds = (
        []
        if refund_status is None
        else [
            ProviderRefundRow(
                refund_id=_id("rfnd"),
                payment_id=pid,
                amount_paise=payments.inr_to_paise(back),
                currency="INR",
                status=refund_status,
                notes={},
            )
        ]
    )
    monkeypatch.setattr(
        reconciliation, "razorpay_api", lambda: FakeApi(payments=[payment], refunds=refunds)
    )

    for _ in range(2):
        report = await reconciliation.reconcile()
        assert report.unexplained == []
        assert await _paid_account(tenant_id) is paid
        assert await _balance(tenant_id) == (amount if refund_status == "failed" else amount - back)
    # "Payment received" is said of money we hold, not of money that has gone back.
    assert await _notices(tenant_id, "payment_received") == int(share != "1" or paid)


@pytest.mark.parametrize(
    ("level", "then", "said"),
    [
        ("empty", "5000", False),
        ("empty", "0", True),
        ("low", "5000", False),
        ("low", "0", True),
    ],
)
async def test_nobody_is_told_their_calls_stopped_after_they_added_credit(
    monkeypatch: pytest.MonkeyPatch, level: str, then: str, said: bool
) -> None:
    """The mail service was down for a minute and the owner topped up meanwhile. The second try
    still said "Your credit has run out. Your agents have stopped answering"."""
    sent: list[str] = []

    class Transport:
        def send(self, *, subject: str, **_: object) -> bool:
            sent.append(subject)
            return True

    monkeypatch.setattr(wallet_alerts, "get_transport", lambda _purpose: Transport())
    tenant_id = await _tenant()
    held = Decimal("120") if level == "low" else Decimal("0")
    for amount in (held, Decimal(then)):
        if amount:
            async with tenant_session(tenant_id) as session:
                await record_entry(session, tenant_id=tenant_id, delta=amount, reason="topup")
    outcome = await wallet_alerts.notify_low_balance(
        {"job_try": 2}, {"tenant_id": str(tenant_id), "level": level, "balance_inr": str(held)}
    )
    assert (outcome == "sent", len(sent)) == (said, int(said)), outcome


async def test_pip_says_that_incoming_calls_stop_too_when_the_credit_is_gone() -> None:
    """It answered "Outbound calling is STOPPED for lack of credit", so an owner who asked was
    left thinking that callers are still answered."""
    tenant_id = await _tenant()
    context = ToolContext(tenant_id=tenant_id, role="owner")
    await _paid(tenant_id, "5000")
    for used, stopped in (("4000", False), ("1000", True)):
        await _spent(tenant_id, used)
        async with tenant_session(tenant_id) as session:
            told = await console_reads._billing_overview(session, context, {})
        assert ("Incoming and outgoing calls are STOPPED" in told) is stopped, told


@pytest.mark.parametrize(
    ("own", "said"),
    [
        (0, "the account's own none and 0 minutes; the plan's none and 500 minutes"),
        (None, "the account's own none and any number of minutes; the plan's none and 500"),
    ],
)
async def test_pip_tells_a_limit_of_no_minutes_from_no_limit(own: int | None, said: str) -> None:
    """Both read "none and no minutes", and the plan's minutes were not said at all, so an owner
    whose calls a limit had stopped was told that there is none."""
    tenant_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        await record_terms(session, tenant_id=tenant_id, terms=CommercialTerms(hard_cap_min=500))
        await apply_client_caps(session, tenant_id=tenant_id, cap_min=own, cap_spend=None)
        told = await console_reads._billing_settings(
            session, ToolContext(tenant_id=tenant_id, role="owner"), {}
        )
    assert said in told, told


async def test_the_pause_for_a_dispute_does_not_promise_that_callers_are_answered() -> None:
    """What the dispute holds can be all the credit there is, and then nobody is answered. The list
    of what stops calls said so, and beside it "Incoming calls keep working"."""
    tenant_id = await _tenant()
    payment_id = await _paid(tenant_id, "5000")
    await _dispute(tenant_id, payment_id, "open", "5000", _id("disp"))
    async with tenant_session(tenant_id) as session:
        stopped = dict(await account_dial_blockers(session, tenant_id=tenant_id, trial_call=False))
    assert "no_credits" in stopped
    assert "Incoming calls keep working" not in stopped["payment_dispute"]
