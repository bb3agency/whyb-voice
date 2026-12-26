"""Money the client reads about: what a receipt says arrived."""

from __future__ import annotations

from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from apps.api.billing import credit_routes
from apps.api.billing.credit_routes import (
    AdjustmentIn,
    TopUpIn,
    credit_adjustment_confirmation,
    record_payment_confirmation,
)
from apps.api.billing.service import find_topup
from apps.api.billing.wallet_routes import read_payment_receipt
from apps.api.core.errors import ProblemError
from apps.api.core.stepup import StepUp
from apps.api.db.session import tenant_session
from tests.payment_operations_test import _admin, _fund, _id, _request, _tenant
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


async def test_a_receipt_states_the_transfer_that_arrived_and_not_the_one_we_mistyped() -> None:
    """₹1,500 arrived, ₹5,000 was typed and corrected the way the console says to. The client's
    receipt went on saying we had received ₹5,000."""
    tenant_id, ref = await _tenant(), f"UTR{uuid4().hex[:10]}"
    entry_id = await _bank_transfer(tenant_id, ref, "5000.00")
    taken = await _correct(tenant_id, entry_id, "4000.00")
    assert (await read_payment_receipt(ref, _principal(tenant_id))).amount_inr == Decimal("1000.00")

    await _correct(tenant_id, taken, "500.00")  # too much was taken: some of it goes back
    assert (await read_payment_receipt(ref, _principal(tenant_id))).amount_inr == Decimal("1500.00")


async def test_a_transfer_that_never_arrived_has_no_receipt() -> None:
    tenant_id, ref = await _tenant(), f"UTR{uuid4().hex[:10]}"
    await _correct(tenant_id, await _bank_transfer(tenant_id, ref, "5000.00"), "5000.00")
    with pytest.raises(ProblemError) as refused:
        await read_payment_receipt(ref, _principal(tenant_id))
    assert refused.value.code == "payment_taken_back"


async def test_a_receipt_for_an_online_payment_is_what_the_client_paid() -> None:
    """Credit taken back by hand is not money returned: the card was charged ₹1,000."""
    tenant_id, payment_id = await _tenant(), _id("pay")
    await _fund(tenant_id, payment_id, "1000.00")
    async with tenant_session(tenant_id) as session:
        paid = await find_topup(session, tenant_id=tenant_id, ref=payment_id)
    assert paid is not None
    await _correct(tenant_id, paid.entry_id, "300.00")
    receipt = await read_payment_receipt(payment_id, _principal(tenant_id))
    assert receipt.amount_inr == Decimal("1000.00")
