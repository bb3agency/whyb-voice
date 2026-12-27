"""What a client reads about its payments, and a fee paid with money that went back."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from apps.api.billing import credit_routes, reconciliation
from apps.api.billing.credit_routes import (
    AdjustmentIn,
    TopUpIn,
    credit_adjustment_confirmation,
    record_payment_confirmation,
)
from apps.api.billing.payment_objects import PLATFORM_FEE, record_route
from apps.api.billing.platform_fee import attach_order, issue_charge, read_charge
from apps.api.billing.service import find_topup
from apps.api.billing.wallet import read_attempts, record_attempt, settle_attempt
from apps.api.billing.wallet_routes import RECEIPT_NOTE, read_payment_receipt
from apps.api.core.stepup import StepUp
from apps.api.db.session import tenant_session
from tests.payment_operations_test import (
    FakeApi,
    _admin,
    _fund,
    _id,
    _provider_payment,
    _request,
    _tenant,
)
from tests.wallet_test import _principal

pytestmark = [pytest.mark.rls]


def _confirmed() -> StepUp:
    return StepUp(present=False, verified_at=None)


async def _bank_transfer(tenant_id: UUID, ref: str, amount: str) -> UUID:
    recorded = await credit_routes.record_topup(
        tenant_id,
        TopUpIn(amount_inr=Decimal(amount), payment_ref=ref),
        _request(),
        _admin(),
        _confirmed(),
        record_payment_confirmation(tenant_id),
    )
    return recorded.entry_id


async def _correct(tenant_id: UUID, entry_id: UUID, amount: str) -> UUID:
    corrected = await credit_routes.record_adjustment(
        tenant_id,
        AdjustmentIn(
            amount_inr=Decimal(amount), corrects_entry_id=entry_id, reason="typed it wrong"
        ),
        _request(),
        _admin(),
        _confirmed(),
        credit_adjustment_confirmation(entry_id),
    )
    return corrected.entry_id


async def test_a_receipt_says_what_of_a_transfer_was_taken_off_again() -> None:
    """₹1,500 arrived, ₹5,000 was typed and corrected the way the console says to. The client's
    receipt went on saying we had received ₹5,000, and nothing else."""
    tenant_id, ref = await _tenant(), f"UTR{uuid4().hex[:10]}"
    entry_id = await _bank_transfer(tenant_id, ref, "5000.00")
    assert (await read_payment_receipt(ref, _principal(tenant_id))).note == RECEIPT_NOTE

    taken = await _correct(tenant_id, entry_id, "4000.00")
    await _correct(tenant_id, taken, "500.00")  # too much was taken: some of it goes back
    receipt = await read_payment_receipt(ref, _principal(tenant_id))
    assert receipt.note == (
        "₹3,500 of this payment was later taken off your credit, so ₹1,500 of it stands. "
        + RECEIPT_NOTE
    )


async def test_a_receipt_for_an_online_payment_is_what_the_client_paid() -> None:
    """Credit taken back by hand is not money returned: the card was charged ₹1,000."""
    tenant_id, payment_id = await _tenant(), _id("pay")
    await _fund(tenant_id, payment_id, "1000.00")
    async with tenant_session(tenant_id) as session:
        paid = await find_topup(session, tenant_id=tenant_id, ref=payment_id)
    assert paid is not None
    await _correct(tenant_id, paid.entry_id, "300.00")
    receipt = await read_payment_receipt(payment_id, _principal(tenant_id))
    assert (receipt.amount_inr, receipt.note) == (Decimal("1000.00"), RECEIPT_NOTE)


async def test_a_payment_that_failed_leaves_the_list_once_a_later_one_went_through() -> None:
    """Billing went on saying "Unfinished payments: did not go through, try again" beside the credit
    the client had since added, with nothing that took it away. One that fails after it stays."""
    tenant_id = await _tenant()

    async def attempt(receipt: str, outcome: str) -> None:
        async with tenant_session(tenant_id) as session:
            await record_attempt(
                session,
                tenant_id=tenant_id,
                receipt=receipt,
                amount_inr=Decimal("2000"),
                provider_order_id=f"order_{receipt}_{tenant_id.hex[:8]}",
                pack_id=None,
            )
        async with tenant_session(tenant_id) as session:
            await settle_attempt(
                session,
                tenant_id=tenant_id,
                order_id=f"order_{receipt}_{tenant_id.hex[:8]}",
                payment_id=_id("pay"),
                status=outcome,
            )

    async def listed() -> list[tuple[str, str]]:
        async with tenant_session(tenant_id) as session:
            rows = await read_attempts(session, tenant_id=tenant_id)
        return [(row.receipt, row.outcome) for row in rows]

    await attempt("first", "failed")
    assert await listed() == [("first", "failed")]
    await attempt("second", "captured")
    assert await listed() == [("second", "captured")]
    await attempt("third", "failed")
    assert await listed() == [("third", "failed"), ("second", "captured")]


@pytest.mark.parametrize(("status", "paid"), [("captured", True), ("refunded", False)])
async def test_a_platform_fee_is_not_paid_by_money_that_went_back(
    monkeypatch: pytest.MonkeyPatch, status: str, paid: bool
) -> None:
    """The report of the payment never came, and all of it has been refunded since. The daily check
    recorded the fee as paid with it."""
    tenant_id, order_id = await _tenant(), _id("order")
    async with tenant_session(tenant_id) as session:
        charge_id = await issue_charge(
            session, tenant_id=tenant_id, amount_inr=Decimal("1999.00"), at=datetime.now(UTC)
        )
        assert charge_id is not None
        await record_route(
            session,
            tenant_id=tenant_id,
            object_id=order_id,
            kind="order",
            purpose=PLATFORM_FEE,
            amount_inr=Decimal("1999.00"),
        )
        await attach_order(session, tenant_id=tenant_id, charge_id=charge_id, order_id=order_id)
    payment = _provider_payment(_id("pay"), status=status, amount=199900, order_id=order_id)
    monkeypatch.setattr(reconciliation, "razorpay_api", lambda: FakeApi(payments=[payment]))
    report = await reconciliation.reconcile()
    assert report.unexplained == []
    async with tenant_session(tenant_id) as session:
        charge = await read_charge(session, tenant_id=tenant_id, charge_id=charge_id)
    assert charge is not None
    assert charge.paid is paid
