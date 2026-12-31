"""Our own monthly money page keeps a client that closed during the month, after its erasure too
(D-1374): the calls and payments of that month happened, and the total read as if they had not."""

from __future__ import annotations

from datetime import timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID

import pytest
from apps.api.billing import spend_routes
from apps.api.billing.plans import ist_month_window
from apps.api.billing.service import current_billing_month
from apps.api.compliance.tenant_erasure import request_tenant_erasure
from apps.api.db.session import tenant_session
from apps.api.tenancy.closure import close_account
from apps.workers.retention import execute_tenant_erasure
from sqlalchemy import text
from tests.spend_attribution_test import _client, _make_admin, _metered_call, _tenant


async def _row(tenant_id: UUID, month: str | None = None) -> dict[str, Any] | None:
    """This client's row on the board, or None. The page's own list of clients, asked for one of
    them: walking every account other tests left in this database takes ten seconds a look."""
    token = await _make_admin()
    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(
            spend_routes,
            "_MONTH_DIRECTORY",
            f"SELECT * FROM ({spend_routes._MONTH_DIRECTORY}) d WHERE d.id = '{tenant_id}'",
        )
        async with _client() as http:
            read = await http.get(
                "/v1/admin/spend",
                params={} if month is None else {"month": month},
                headers={"Authorization": f"Bearer {token}"},
            )
    assert read.status_code == 200, read.text
    board = read.json()
    assert board["clients"] == len(board["tenants"])
    if not board["tenants"]:
        assert Decimal(board["revenue_inr"]) == 0
        return None
    (row,) = board["tenants"]
    assert board["revenue_inr"] == row["revenue_inr"] and board["cost_inr"] == row["cost_inr"]
    return dict(row)


async def _close(tenant_id: UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await close_account(session, tenant_id=tenant_id, reason="Closing", closed_by=None)


async def test_a_client_that_closed_this_month_stays_in_it_after_its_erasure_too() -> None:
    tenant_id, reception = await _tenant(monthly_fee="9999.00", included_min=100)
    await _metered_call(tenant_id, reception, seconds=7200, unit_cost="0.5000")
    live = await _row(tenant_id)
    assert live is not None and live["ended"] is None

    await _close(tenant_id)
    closed = await _row(tenant_id)
    assert closed == live | {"ended": "closed"}, "closing changes no figure of the month"

    async with tenant_session(tenant_id) as session:
        filed = await request_tenant_erasure(
            session, tenant_id=tenant_id, reason="The grace period ended"
        )
    await execute_tenant_erasure(
        {"job_try": 1}, {"tenant_id": str(tenant_id), "request_id": str(filed.id)}
    )
    erased = await _row(tenant_id)
    assert erased is not None and erased["ended"] == "erased"
    kept = ("name", "revenue_inr", "cost_inr", "margin_inr", "calls", "minutes_used")
    assert {key: erased[key] for key in kept} == {key: live[key] for key in kept}


async def test_a_client_is_in_the_months_up_to_its_closing_and_in_none_after() -> None:
    this_month = current_billing_month()
    start, _next = ist_month_window(this_month)
    month_before = (start - timedelta(days=1)).strftime("%Y-%m")
    tenant_id, reception = await _tenant(monthly_fee="9999.00", included_min=100)
    await _metered_call(tenant_id, reception, seconds=7200, unit_cost="0.5000")
    assert await _row(tenant_id, month_before) is not None, "live clients are on every month"
    await _close(tenant_id)
    # It joined this month, so the month before knows nothing of it.
    assert await _row(tenant_id, month_before) is None

    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET created_at = :c, closed_at = :e WHERE id = :t"),
            {
                "c": start - timedelta(days=20),
                "e": start - timedelta(days=1),
                "t": tenant_id,
            },
        )
    assert await _row(tenant_id) is None, "it had closed before this month began"


async def test_an_account_that_closed_having_done_nothing_is_no_row() -> None:
    idle, _agent = await _tenant(monthly_fee=None)
    assert await _row(idle) is not None
    await _close(idle)
    assert await _row(idle) is None
