"""A bank transfer typed in by hand is not the payment provider's to refund."""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from apps.api.billing import payment_routes
from apps.api.billing.credit_routes import record_payment_confirmation
from apps.api.billing.payment_routes import refund_confirmation
from apps.api.db.session import untenanted_session
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.dispatch_budget_test import _tenant


async def test_the_provider_is_never_asked_for_it(monkeypatch: pytest.MonkeyPatch) -> None:
    asked: list[Any] = []

    async def provider(**kwargs: Any) -> Any:
        asked.append(kwargs)
        raise AssertionError("the provider was asked to refund a bank's reference")

    monkeypatch.setattr(payment_routes, "issue_refund", provider)
    admin_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Ops', 'superadmin', now(), now())"
            ),
            {"id": admin_id},
        )
    tenant_id, _ = await _tenant()
    base = f"/v1/admin/tenants/{tenant_id}"
    headers = {"Authorization": f"Bearer dev:admin:{admin_id}"}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        paid = await http.post(
            f"{base}/credits",
            headers={**headers, "X-Confirm-Action": record_payment_confirmation(tenant_id)},
            json={"amount_inr": "2500.00", "payment_ref": "UTR-900001"},
        )
        assert paid.status_code == 200, paid.text
        before = (await http.get(f"{base}/credits", headers=headers)).json()["balance_inr"]
        refused = await http.post(
            f"{base}/refunds",
            headers={
                **headers,
                "X-Confirm-Action": refund_confirmation(tenant_id, "UTR-900001"),
            },
            json={"payment_id": "UTR-900001", "reason": "they asked for it back"},
        )
        wallet = (await http.get(f"{base}/credits", headers=headers)).json()
    assert refused.status_code == 422, refused.text
    assert refused.json()["type"].endswith("/refund_of_a_bank_transfer")
    assert asked == []
    assert wallet["balance_inr"] == before, "and none of it is set aside"
