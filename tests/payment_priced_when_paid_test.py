"""A payment is priced at the card in force when the client PAID, not when we heard of it.

Terms 6.1: "Each purchase of credit is priced at the per-minute rates shown for that purchase
when you made it", and the price-change email says credit can be bought at the old rate any
time before the change. A capture, its webhook or the daily reconciliation can all land after
the change, so the payment's own `created_at` decides, and a price that fell since is given to
the client."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from apps.api.billing import payment_events, payments
from apps.api.billing.credit_packs import PACK_CATALOGUE, one_price_card
from apps.api.billing.list_rates import record_card
from apps.api.billing.payments import extract_captured_payment
from apps.api.billing.razorpay_api import ProviderPayment
from apps.api.billing.reconciliation import ReconciliationReport, _check_payment
from apps.api.db.session import tenant_session, untenanted_session
from sqlalchemy import text
from tests.admin_security_test import _make_admin
from tests.conftest import purge_platform_list_rates
from tests.razorpay_events_test import (  # noqa: F401 (autouse fixture)
    _configured,
    _payment_envelope,
    _payment_id,
    _tenant,
)

pytestmark = [pytest.mark.rls]

_AMOUNTS = tuple((pack.pack_id, pack.amount_inr) for pack in PACK_CATALOGUE)


@pytest.fixture(autouse=True)
async def _isolated_history() -> AsyncIterator[None]:
    await purge_platform_list_rates()
    yield
    await purge_platform_list_rates()


async def _card(*, clear: str, studio: str, at: datetime) -> None:
    operator = UUID((await _make_admin()).rsplit(":", 1)[1])
    async with untenanted_session() as session:
        await record_card(
            session,
            card=one_price_card(_AMOUNTS, clear=Decimal(clear), studio=Decimal(studio)),
            effective_from=at,
            self_serve_inr_per_min=Decimal(clear),
            recorded_by=operator,
            note="priced when paid",
        )


async def _changed_an_hour_ago(*, was: tuple[str, str], now: tuple[str, str]) -> None:
    today = datetime.now(UTC)
    await _card(clear=was[0], studio=was[1], at=today - timedelta(days=60))
    await _card(clear=now[0], studio=now[1], at=today - timedelta(hours=1))


async def _lot_rates(tenant_id: UUID) -> tuple[Decimal, Decimal]:
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT clear_inr_per_min, studio_inr_per_min FROM credit_lots "
                    "WHERE tenant_id = :t"
                ),
                {"t": tenant_id},
            )
        ).one()
    return Decimal(str(row[0])), Decimal(str(row[1]))


async def _capture(tenant_id: UUID, *, paid_at: datetime | None) -> None:
    envelope: dict[str, Any] = _payment_envelope(
        payment_id=_payment_id(uuid.uuid4().hex[:8]), tenant_id=tenant_id
    )
    if paid_at is not None:
        envelope["payload"]["payment"]["entity"]["created_at"] = int(paid_at.timestamp())
    await payment_events.apply_captured(envelope, event="payment.captured", event_id=None)


async def test_a_payment_made_before_a_price_rise_keeps_the_price_it_was_made_at() -> None:
    await _changed_an_hour_ago(was=("4.50", "6.00"), now=("5.50", "7.00"))
    tenant_id = await _tenant()
    await _capture(tenant_id, paid_at=datetime.now(UTC) - timedelta(hours=2))
    assert await _lot_rates(tenant_id) == (Decimal("4.50"), Decimal("6.00"))


async def test_a_payment_made_after_the_rise_is_priced_at_the_new_card() -> None:
    await _changed_an_hour_ago(was=("4.50", "6.00"), now=("5.50", "7.00"))
    for paid_at in (datetime.now(UTC) - timedelta(minutes=10), None):
        tenant_id = await _tenant()
        await _capture(tenant_id, paid_at=paid_at)
        assert await _lot_rates(tenant_id) == (Decimal("5.50"), Decimal("7.00"))


async def test_a_price_that_fell_since_the_payment_is_given_to_the_client() -> None:
    await _changed_an_hour_ago(was=("5.50", "7.00"), now=("4.50", "6.00"))
    tenant_id = await _tenant()
    await _capture(tenant_id, paid_at=datetime.now(UTC) - timedelta(hours=2))
    assert await _lot_rates(tenant_id) == (Decimal("4.50"), Decimal("6.00"))


async def test_a_payment_the_reconciliation_finds_late_keeps_its_own_price() -> None:
    await _changed_an_hour_ago(was=("4.50", "6.00"), now=("5.50", "7.00"))
    tenant_id = await _tenant()
    payment = ProviderPayment(
        payment_id=_payment_id("LATEFOUND"),
        status="captured",
        amount_paise=250000,
        currency="INR",
        order_id=None,
        method="upi",
        international=False,
        token_id=None,
        customer_id=None,
        notes={"whyb_tenant_id": str(tenant_id)},
        error_code=None,
        created_at=int((datetime.now(UTC) - timedelta(days=2)).timestamp()),
    )
    report = ReconciliationReport(window_days=3)
    await _check_payment(payment, report, at=datetime.now(UTC))
    assert report.credited_late == [payment.payment_id]
    assert await _lot_rates(tenant_id) == (Decimal("4.50"), Decimal("6.00"))


def test_only_a_real_instant_is_read_as_the_payment_time() -> None:
    assert payments.paid_at_of(1766650000) == datetime.fromtimestamp(1766650000, UTC)
    for nonsense in (None, True, 0, -5, "1766650000", 1766650000.5, 10**30):
        assert payments.paid_at_of(nonsense) is None
    envelope = _payment_envelope(payment_id="pay_NOTIME", tenant_id=uuid.uuid4())
    assert extract_captured_payment(envelope).paid_at is None
