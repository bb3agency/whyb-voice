"""Credit given back is worth the minutes it was taken for (Terms 6.1: a purchase's rates hold for
its credit until it is spent), whatever the price of a minute has become since."""

from __future__ import annotations

import uuid
from decimal import Decimal
from uuid import UUID

import pytest
from apps.api.billing import credit_routes, lots
from apps.api.billing import service as billing
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from tests.credit_lots_helpers import lot_rows, make_tenant
from tests.money_long_walk_test import _confirmed
from tests.payment_operations_test import _admin, _request

pytestmark = [pytest.mark.rls]

#: Below the standard price, so what is given back at the standard one would buy fewer minutes.
CHEAP = billing.LotRates(Decimal("2.00"), Decimal("3.00"))


async def _bought_cheaply(tenant_id: UUID, amount: str) -> UUID:
    """A purchase whose minutes cost less than one costs today. Its ledger entry."""
    async with tenant_session(tenant_id) as session:
        ref = f"UTR-{uuid.uuid4().hex[:8]}"
        balance = await billing.record_entry(
            session, tenant_id=tenant_id, delta=Decimal(amount), reason="topup", ref=ref
        )
        entry = await billing.find_topup(session, tenant_id=tenant_id, ref=ref)
        assert entry is not None
        await billing.apply_credit_to_lots(
            session,
            tenant_id=tenant_id,
            credits_inr=Decimal(amount),
            balance_after=balance.amount_inr,
            rates=CHEAP,
            source="topup",
            pack_id=None,
            ledger_entry_id=entry.entry_id,
        )
    return entry.entry_id


async def _take_back(tenant_id: UUID, entry_id: UUID, amount: str) -> credit_routes.AdjustmentOut:
    return await credit_routes.record_adjustment(
        tenant_id,
        credit_routes.AdjustmentIn(
            amount_inr=Decimal(amount), corrects_entry_id=entry_id, reason="our mistake"
        ),
        _request(),
        _admin(),
        _confirmed(),
        credit_routes.credit_adjustment_confirmation(entry_id),
    )


async def _call(tenant_id: UUID, minutes: str) -> UUID:
    call_id = uuid7()
    async with tenant_session(tenant_id) as session:
        await billing.charge_for_call(
            session,
            tenant_id=tenant_id,
            call_id=call_id,
            demand=lots.CallDemand(Decimal(minutes), "clear", CHEAP),
        )
        entry = await billing.read_entry_by_ref(
            session, tenant_id=tenant_id, reason="usage", ref=str(call_id)
        )
    assert entry is not None
    return entry.entry_id


async def test_a_call_given_back_after_the_price_rose_buys_the_same_minutes_again() -> None:
    tenant_id = await make_tenant()
    await _bought_cheaply(tenant_id, "100.00")
    charge = await _call(tenant_id, "30")

    given = await _take_back(tenant_id, charge, "60.00")

    assert given.lot is not None
    assert given.lot.credits_remaining == Decimal("60.00")
    returned = (await lot_rows(tenant_id))[-1]
    assert (returned["clear_inr_per_min"], returned["studio_inr_per_min"]) == (
        CHEAP.clear_inr_per_min,
        CHEAP.studio_inr_per_min,
    )
    async with tenant_session(tenant_id) as session:
        minutes = await lots.runway(session, tenant_id=tenant_id)
    assert minutes["clear_minutes"] == Decimal(50), "the 50 minutes they bought"


async def test_a_wrong_correction_undone_leaves_a_purchase_at_its_own_price() -> None:
    tenant_id = await make_tenant()
    bought = await _bought_cheaply(tenant_id, "100.00")
    wrong = await _take_back(tenant_id, bought, "40.00")

    await _take_back(tenant_id, wrong.entry_id, "40.00")

    async with tenant_session(tenant_id) as session:
        minutes = await lots.runway(session, tenant_id=tenant_id)
    assert minutes["clear_minutes"] == Decimal(50)


async def test_what_a_rent_took_is_given_back_at_the_price_it_was_bought_at() -> None:
    tenant_id = await make_tenant()
    await _bought_cheaply(tenant_id, "100.00")
    async with tenant_session(tenant_id) as session:
        ref = f"number_rental:{uuid.uuid4()}:2026-11"
        await billing.record_usage_from_lots(
            session, tenant_id=tenant_id, ref=ref, demand=lots.AiAssistDemand(Decimal("90"))
        )
        rent = await billing.read_entry_by_ref(
            session, tenant_id=tenant_id, reason="usage", ref=ref
        )
        assert rent is not None

    await _take_back(tenant_id, rent.entry_id, "90.00")

    async with tenant_session(tenant_id) as session:
        minutes = await lots.runway(session, tenant_id=tenant_id)
    assert minutes["clear_minutes"] == Decimal(50)
