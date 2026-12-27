"""Credit that lapsed is taken once, however often its purchase is held.

A refund or a dispute of a purchase whose credit lapsed is met from the lapse first, so the
client does not lose the same rupees twice. When that hold is released (the refund failed, the
dispute was won) the credit is lapsed again, and the next hold of the same purchase must find it
there. It found nothing, and took the client's other credit instead."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
from apps.api.billing import credit_expiry, payments
from apps.api.billing.credit_routes import (
    AdjustmentIn,
    credit_adjustment_confirmation,
    record_adjustment,
)
from apps.api.billing.disputes import DisputeFacts, apply_dispute_event
from apps.api.billing.service import (
    find_topup,
    get_balance,
    payments_left_inr,
    read_correctable_entry,
)
from apps.api.billing.tier_routes import _period
from apps.api.core.settings import get_settings
from apps.api.core.stepup import StepUp
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.credit_expiry_test import _accepts_terms
from tests.credit_lots_helpers import make_tenant
from tests.payment_operations_test import _admin, _request

pytestmark = [pytest.mark.rls]


def _id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:14]}"


async def _top_up(tenant_id: UUID) -> str:
    payment = payments.CapturedPayment(_id("pay"), tenant_id, Decimal("1000"), "INR")
    async with tenant_session(tenant_id) as session:
        await payments.credit_captured_payment(session, payment=payment)
    return payment.payment_id


async def _balance(tenant_id: UUID) -> Decimal:
    async with tenant_session(tenant_id) as session:
        return (await get_balance(session, tenant_id=tenant_id)).amount_inr


@pytest.fixture
async def lapsed(monkeypatch: pytest.MonkeyPatch) -> tuple[UUID, str]:
    """An account holding ₹1,000 of live credit, and the payment behind ₹1,000 that lapsed."""
    monkeypatch.setattr(get_settings(), "credit_pack_expiry_months", 12)
    assert credit_expiry.TERMS_REVISION_STATING_EXPIRY is not None
    tenant_id = await make_tenant("relapse")
    await _accepts_terms(tenant_id, credit_expiry.TERMS_REVISION_STATING_EXPIRY)
    old = await _top_up(tenant_id)
    later = datetime.now(UTC) + timedelta(days=370)
    async with tenant_session(tenant_id) as session:
        for lot_id in await credit_expiry.due_lots(session, now=later):
            await credit_expiry.expire_lot(session, tenant_id=tenant_id, lot_id=lot_id, now=later)
    await _top_up(tenant_id)
    assert await _balance(tenant_id) == Decimal("1000")
    return tenant_id, old


async def test_a_won_dispute_challenged_again_takes_no_other_credit(
    lapsed: tuple[UUID, str],
) -> None:
    tenant_id, payment_id = lapsed
    dispute_id = _id("disp")
    for status, phase in (
        ("open", "chargeback"),
        ("won", "chargeback"),
        ("open", "pre_arbitration"),
        ("lost", "pre_arbitration"),
    ):
        async with tenant_session(tenant_id) as session:
            await apply_dispute_event(
                session,
                tenant_id=tenant_id,
                event=f"payment.dispute.{status}",
                dispute=DisputeFacts(
                    dispute_id, payment_id, Decimal("1000"), status, phase, None, None
                ),
            )
        assert await _balance(tenant_id) == Decimal("1000"), (status, phase)


async def test_a_dashboard_refund_that_failed_and_was_made_again_takes_no_other_credit(
    lapsed: tuple[UUID, str],
) -> None:
    tenant_id, payment_id = lapsed

    async def _refund(amount: str) -> payments.RefundEvent:
        refund = payments.RefundEvent(_id("rfnd"), payment_id, tenant_id, Decimal(amount), "INR")
        async with tenant_session(tenant_id) as session:
            paid = await find_topup(session, tenant_id=tenant_id, ref=payment_id)
            assert paid is not None
            assert await payments.hold_dashboard_refund(
                session, refund=refund, paid_entry_id=paid.entry_id
            )
        return refund

    failed = await _refund("400")
    async with tenant_session(tenant_id) as session:
        assert await payments.release_dashboard_refund_hold(session, refund=failed)
    again = await _refund("1000")
    async with tenant_session(tenant_id) as session:
        await payments.credit_refund(session, refund=again)
    assert await _balance(tenant_id) == Decimal("1000")


async def _refund_failed(tenant_id: UUID, payment_id: str, amount: str) -> None:
    refund = payments.RefundEvent(_id("rfnd"), payment_id, tenant_id, Decimal(amount), "INR")
    async with tenant_session(tenant_id) as session:
        paid = await find_topup(session, tenant_id=tenant_id, ref=payment_id)
        assert paid is not None
        assert await payments.hold_dashboard_refund(
            session, refund=refund, paid_entry_id=paid.entry_id
        )
    async with tenant_session(tenant_id) as session:
        assert await payments.release_dashboard_refund_hold(session, refund=refund)


async def test_a_refund_that_failed_is_shown_as_expired_credit_and_not_as_money_returned(
    lapsed: tuple[UUID, str],
) -> None:
    """The client reads "Refunded" and "Expired" on its credit page, and what is left of a
    payment decides what may still be taken back from it."""
    tenant_id, payment_id = lapsed
    await _refund_failed(tenant_id, payment_id, "400")
    async with tenant_session(tenant_id) as session:
        wallet = await _period(
            session, tenant_id=tenant_id, period="all_time", start=None, end=None
        )
        left = await payments_left_inr(session, tenant_id=tenant_id, payment_refs=[payment_id])
    assert (wallet.refunded_inr, wallet.expired_inr) == (Decimal("0"), Decimal("1000"))
    assert wallet.added_inr == Decimal("2000")
    assert left == {payment_id: Decimal("1000")}
    assert await _balance(tenant_id) == Decimal("1000")


async def test_a_dispute_we_won_is_not_shown_as_money_the_bank_holds(
    lapsed: tuple[UUID, str],
) -> None:
    tenant_id, payment_id = lapsed
    dispute_id = _id("disp")
    for status in ("open", "won"):
        async with tenant_session(tenant_id) as session:
            await apply_dispute_event(
                session,
                tenant_id=tenant_id,
                event=f"payment.dispute.{status}",
                dispute=DisputeFacts(
                    dispute_id, payment_id, Decimal("1000"), status, "chargeback", None, None
                ),
            )
    async with tenant_session(tenant_id) as session:
        wallet = await _period(
            session, tenant_id=tenant_id, period="all_time", start=None, end=None
        )
    assert (wallet.disputed_inr, wallet.expired_inr) == (Decimal("0"), Decimal("1000"))


async def test_expired_credit_used_for_a_refund_cannot_be_given_back_by_hand(
    lapsed: tuple[UUID, str],
) -> None:
    """The credit lapsed in two rows after a refund of part of it failed. A refund of all of it
    uses both, so neither may be credited back any more."""
    tenant_id, payment_id = lapsed
    await _refund_failed(tenant_id, payment_id, "400")
    refund = payments.RefundEvent(_id("rfnd"), payment_id, tenant_id, Decimal("1000"), "INR")
    async with tenant_session(tenant_id) as session:
        await payments.credit_refund(session, refund=refund)
    async with tenant_session(tenant_id) as session:
        expiries = (
            await session.execute(
                text("SELECT id FROM credit_ledger WHERE meta->>'kind' = 'credit_expiry'")
            )
        ).scalars()
        left = []
        for entry_id in expiries.all():
            entry = await read_correctable_entry(
                session, tenant_id=tenant_id, entry_id=UUID(str(entry_id))
            )
            assert entry is not None
            left.append(entry.reversible_inr)
    assert left == [Decimal("0"), Decimal("0")]
    assert await _balance(tenant_id) == Decimal("1000")


async def test_expired_credit_two_returns_needed_expires_again_only_as_far_as_none_did(
    lapsed: tuple[UUID, str],
) -> None:
    """A refund of ₹400 on its way used that much of the ₹1,000 that expired, so the dispute of the
    whole payment found ₹600 there and took ₹400 of live credit. When the refund failed, its ₹400
    expired again and the live ₹400 stayed gone: the client lost it for nothing."""
    tenant_id, payment_id = lapsed
    refund = payments.RefundEvent(_id("rfnd"), payment_id, tenant_id, Decimal("400"), "INR")
    dispute_id = _id("disp")

    async def dispute(status: str) -> None:
        async with tenant_session(tenant_id) as session:
            await apply_dispute_event(
                session,
                tenant_id=tenant_id,
                event=f"payment.dispute.{status}",
                dispute=DisputeFacts(
                    dispute_id, payment_id, Decimal("1000"), status, "chargeback", None, None
                ),
            )

    async with tenant_session(tenant_id) as session:
        paid = await find_topup(session, tenant_id=tenant_id, ref=payment_id)
        assert paid is not None
        await payments.hold_dashboard_refund(session, refund=refund, paid_entry_id=paid.entry_id)
    await dispute("open")
    assert await _balance(tenant_id) == Decimal("600")
    async with tenant_session(tenant_id) as session:
        assert await payments.release_dashboard_refund_hold(session, refund=refund)
    assert await _balance(tenant_id) == Decimal("1000")
    await dispute("won")
    async with tenant_session(tenant_id) as session:
        wallet = await _period(
            session, tenant_id=tenant_id, period="all_time", start=None, end=None
        )
    assert await _balance(tenant_id) == Decimal("1000")
    assert (wallet.expired_inr, wallet.disputed_inr) == (Decimal("1000"), Decimal("0"))


async def test_a_part_we_took_back_by_hand_does_not_make_live_credit_expire(
    lapsed: tuple[UUID, str],
) -> None:
    """₹600 of the expired ₹1,000 was taken back as our mistake. A refund of all of it that fails
    held the other ₹400 of expired credit and ₹600 of live credit, and gives both back."""
    tenant_id, payment_id = lapsed
    async with tenant_session(tenant_id) as session:
        paid = await find_topup(session, tenant_id=tenant_id, ref=payment_id)
    assert paid is not None
    await record_adjustment(
        tenant_id,
        AdjustmentIn(
            amount_inr=Decimal("600"), corrects_entry_id=paid.entry_id, reason="our mistake"
        ),
        _request(),
        _admin(),
        StepUp(present=False, verified_at=None),
        credit_adjustment_confirmation(paid.entry_id),
    )
    assert await _balance(tenant_id) == Decimal("1000")
    await _refund_failed(tenant_id, payment_id, "1000")
    assert await _balance(tenant_id) == Decimal("1000")
