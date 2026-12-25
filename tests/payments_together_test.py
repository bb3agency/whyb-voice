"""Payments under the smallest top-up count together as an account's first payment (D-1214)."""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID

import pytest
from apps.api.billing import auto_recharge, payments
from apps.api.billing.first_payment import has_paid, on_payment_credited
from apps.api.billing.payments import (
    RefundEvent,
    claim_refund,
    credit_refund,
    find_topup,
    hold_dashboard_refund,
    release_dashboard_refund_hold,
    release_refund_claim,
)
from apps.api.billing.service import RESTATEMENT_META_KIND, record_entry
from apps.api.billing.topup_band import topup_min_inr
from apps.api.db.session import tenant_session
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.after_the_first_payment_test import _dispute, _paid, _read
from tests.auto_recharge_flow_test import _configured, _id, _tenant
from tests.two_at_once import beside

__all__ = ["_configured"]

pytestmark = [pytest.mark.rls]


def _part(share: str) -> str:
    """That share of the smallest top-up."""
    return str((topup_min_inr() * Decimal(share)).quantize(Decimal("0.01")))


def _refund(tenant_id: UUID, payment_id: str, amount: str) -> RefundEvent:
    return RefundEvent(
        refund_id=_id("rfnd"),
        payment_id=payment_id,
        tenant_id=tenant_id,
        amount_inr=Decimal(amount),
        currency="INR",
    )


async def _is_paid(tenant_id: UUID) -> bool:
    async with tenant_session(tenant_id) as session:
        return await has_paid(session, tenant_id=tenant_id)


async def _guides(tenant_id: UUID) -> int:
    async with tenant_session(tenant_id) as session:
        return int(await session.scalar(text("SELECT count(*) FROM go_live_guides")) or 0)


async def _credit(tenant_id: UUID, delta: str, reason: str) -> None:
    async with tenant_session(tenant_id) as session:
        await record_entry(
            session, tenant_id=tenant_id, delta=Decimal(delta), reason=reason, ref=_id("ref")
        )


async def test_two_small_payments_make_the_account_paid_and_a_third_changes_nothing() -> None:
    tenant_id = await _tenant()
    await _paid(tenant_id, _part("0.6"))
    assert not await _is_paid(tenant_id)
    await _paid(tenant_id, _part("0.4"))
    assert await _is_paid(tenant_id)
    async with tenant_session(tenant_id) as session:
        first = await session.scalar(
            text("SELECT first_paid_at FROM organizations WHERE id = :t"), {"t": tenant_id}
        )
    await _paid(tenant_id, _part("5"))
    async with tenant_session(tenant_id) as session:
        again = await session.scalar(
            text("SELECT first_paid_at FROM organizations WHERE id = :t"), {"t": tenant_id}
        )
        assert first == again


async def test_payments_that_do_not_reach_it_together_do_not() -> None:
    tenant_id = await _tenant()
    await _paid(tenant_id, _part("0.5"))
    await _paid(tenant_id, _part("0.49"))
    assert not await _is_paid(tenant_id)


async def test_a_grant_never_counts() -> None:
    tenant_id = await _tenant()
    await _credit(tenant_id, _part("5"), "grant")
    await _paid(tenant_id, _part("0.5"))
    assert not await _is_paid(tenant_id)


async def test_refunded_money_does_not_count() -> None:
    tenant_id = await _tenant()
    payment_id = await _paid(tenant_id, _part("0.6"))
    async with tenant_session(tenant_id) as session:
        paid = await find_topup(session, tenant_id=tenant_id, ref=payment_id)
        assert paid is not None
        await claim_refund(
            session,
            tenant_id=tenant_id,
            payment_id=payment_id,
            amount_inr=Decimal(_part("0.6")),
            payment_total_inr=Decimal(_part("0.6")),
            topup_entry_id=paid.entry_id,
        )
    # Set aside for the refund, and refunded: neither is money we hold.
    await _paid(tenant_id, _part("0.5"))
    assert not await _is_paid(tenant_id)
    async with tenant_session(tenant_id) as session:
        await credit_refund(
            session,
            refund=_refund(tenant_id, payment_id, _part("0.6")),
        )
    await _paid(tenant_id, _part("0.4"))
    assert not await _is_paid(tenant_id)
    await _paid(tenant_id, _part("0.1"))
    assert await _is_paid(tenant_id)


@pytest.mark.parametrize("made_by", ["us", "the dashboard"])
async def test_a_refund_that_fails_makes_the_money_count_again(made_by: str) -> None:
    tenant_id, amount = await _tenant(), _part("0.6")
    payment_id = await _paid(tenant_id, amount)
    refund = _refund(tenant_id, payment_id, amount)
    async with tenant_session(tenant_id) as session:
        paid = await find_topup(session, tenant_id=tenant_id, ref=payment_id)
        assert paid is not None
        if made_by == "us":
            await claim_refund(
                session,
                tenant_id=tenant_id,
                payment_id=payment_id,
                amount_inr=Decimal(amount),
                payment_total_inr=Decimal(amount),
                topup_entry_id=paid.entry_id,
            )
        else:
            assert await hold_dashboard_refund(session, refund=refund, paid_entry_id=paid.entry_id)
    await _paid(tenant_id, _part("0.5"))
    assert not await _is_paid(tenant_id)
    async with tenant_session(tenant_id) as session:
        if made_by == "us":
            key = await session.scalar(text("SELECT refund_key FROM refund_intents"))
            await release_refund_claim(session, tenant_id=tenant_id, refund_key=str(key))
        else:
            assert await release_dashboard_refund_hold(session, refund=refund)
    assert await _is_paid(tenant_id)


async def test_disputed_money_counts_only_once_the_dispute_is_won() -> None:
    tenant_id = await _tenant()
    amount, did = _part("0.6"), _id("disp")
    payment_id = await _paid(tenant_id, amount)
    await _dispute(tenant_id, payment_id, "open", amount, did)
    await _paid(tenant_id, _part("0.5"))
    assert not await _is_paid(tenant_id)
    await _dispute(tenant_id, payment_id, "won", amount, did)
    assert await _is_paid(tenant_id)


async def test_a_lost_dispute_leaves_the_money_out() -> None:
    tenant_id = await _tenant()
    amount, did = _part("0.6"), _id("disp")
    payment_id = await _paid(tenant_id, amount)
    await _dispute(tenant_id, payment_id, "open", amount, did)
    await _dispute(tenant_id, payment_id, "lost", amount, did)
    await _paid(tenant_id, _part("0.5"))
    assert not await _is_paid(tenant_id)


async def test_a_transfer_stated_again_counts_with_the_payment_before_it() -> None:
    """₹40 by card and a transfer first keyed at ₹30 and restated at ₹60, of a ₹100 minimum."""
    tenant_id = await _tenant()
    await _paid(tenant_id, _part("0.4"))
    transfer = _id("utr")
    async with tenant_session(tenant_id) as session:
        await record_entry(
            session,
            tenant_id=tenant_id,
            delta=Decimal(_part("0.3")),
            reason="topup",
            ref=transfer,
        )
        assert not await on_payment_credited(
            session, tenant_id=tenant_id, amount_inr=Decimal(_part("0.3")), via="manual_topup"
        )
        await record_entry(
            session,
            tenant_id=tenant_id,
            delta=Decimal(_part("0.3")),
            reason="topup",
            ref=_id("restated"),
            meta={"payment_ref": transfer, "kind": RESTATEMENT_META_KIND},
        )
        assert await on_payment_credited(
            session, tenant_id=tenant_id, amount_inr=Decimal(_part("0.6")), via="manual_topup"
        )


async def test_two_small_payments_at_the_same_moment_open_the_account_once() -> None:
    tenant_id = await _tenant()

    async def first(session: AsyncSession) -> None:
        await payments.credit_captured_payment(
            session,
            payment=payments.CapturedPayment(
                payment_id=_id("pay"),
                tenant_id=tenant_id,
                amount_inr=Decimal(_part("0.5")),
                currency="INR",
            ),
        )

    await beside(tenant_id, first, lambda: _paid(tenant_id, _part("0.5")))
    assert await _is_paid(tenant_id)
    assert await _guides(tenant_id) == 1


async def test_the_receipt_of_a_payment_still_short_says_what_is_left_to_pay(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _tenant()
    amount = Decimal(_part("0.4"))
    await _paid(tenant_id, str(amount))
    async with tenant_session(tenant_id) as session:
        await auto_recharge.owe_payment_received_notice(
            session, tenant_id=tenant_id, amount_inr=amount
        )
    body = await _read(monkeypatch, tenant_id, "payment_received")
    assert "more to open calling, your own phone number and campaigns." in body
    await _paid(tenant_id, _part("0.6"))
    assert "more to open calling" not in await _read(monkeypatch, tenant_id, "payment_received")
