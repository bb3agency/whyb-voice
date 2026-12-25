"""One rupee is the same rupee wherever it is shown, and leaves the wallet once.

Follows money across modules: a call's debit on the call list, the dashboard and the monthly
statement; a payment whose bank asks for it back; a payment refunded and then corrected by hand;
the ledger when the database's clock steps back; what Pip says a call will cost.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID, uuid4

import pytest
from apps.api.billing.service import get_balance, record_entry
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.money_walk_test import _tenant

pytestmark = [pytest.mark.rls]


async def _balance(tenant_id: UUID) -> Decimal:
    async with tenant_session(tenant_id) as session:
        return (await get_balance(session, tenant_id=tenant_id)).amount_inr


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
