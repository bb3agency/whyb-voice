"""What a second reading of the wave 3 and 4 fixes found."""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from uuid import UUID

import pytest
from apps.api.campaigns import number_holds as holds
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.auto_recharge_flow_test import _configured, _id
from tests.number_holds_test import _no_trial, _tenant

__all__ = ["_configured"]

pytestmark = [pytest.mark.rls]


async def _ledger(tenant_id: UUID, rows: list[tuple[str, str, str, float, str, str]]) -> None:
    """(delta, reason, balance after, days ago, meta kind, dispute) as dated entries: the ledger
    cannot be moved back in time once written."""
    async with tenant_session(tenant_id) as session:
        for delta, reason, after, days, kind, did in rows:
            await session.execute(
                text(
                    "INSERT INTO credit_ledger (id, tenant_id, delta, reason, ref, balance_after, "
                    "meta, occurred_at, created_at) VALUES (:id, :tid, :delta, :reason, :ref, "
                    ":after, CAST(:meta AS jsonb), :at, now())"
                ),
                {
                    "id": uuid7(),
                    "tid": tenant_id,
                    "delta": Decimal(delta),
                    "reason": reason,
                    "ref": f"{kind}:{did}" if kind else _id("ref"),
                    "after": Decimal(after),
                    "meta": json.dumps({"kind": kind, "dispute_ref": did} if kind else {}),
                    "at": datetime.now(UTC) - timedelta(days=days),
                },
            )


async def test_a_won_dispute_does_not_start_the_days_below_zero_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Calls took the wallet below zero ten days ago. A dispute opened and won meanwhile changes
    nothing about that: only a LOST one is counted from its decision (D-1220)."""
    monkeypatch.setattr(holds, "trial_billing_active", _no_trial)
    tenant_id, _agent = await _tenant()
    did = _id("disp")
    await _ledger(
        tenant_id,
        [
            ("1000", "topup", "1000", 40, "", ""),
            ("-1300", "usage", "-300", 10, "", ""),
            ("-1000", "adjustment", "-1300", 8, "dispute_hold", did),
            ("1000", "adjustment", "-300", 0.1, "dispute_release", did),
        ],
    )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO payment_disputes (id, tenant_id, dispute_id, payment_id, amount_inr, "
                "status, phase, hold_inr) VALUES (:id, :tid, :did, :pid, 1000, 'won', "
                "'chargeback', 1000)"
            ),
            {"id": uuid7(), "tid": tenant_id, "did": did, "pid": _id("pay")},
        )
        since = await holds.negative_since(session, tenant_id=tenant_id)
        reason = await holds.stopped_reason(session, tenant_id=tenant_id, now=datetime.now(UTC))
    assert since is not None and since < datetime.now(UTC) - timedelta(days=9)
    assert reason == "wallet_negative"
