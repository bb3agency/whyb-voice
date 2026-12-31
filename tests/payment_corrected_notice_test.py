"""A bank transfer we recorded wrongly and put right is told to the client, once for each
correction, with both amounts (D-1375). They were emailed "Payment received: ₹5,000" and nothing
after it."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from apps.api.billing.payments import CapturedPayment, credit_captured_payment
from apps.api.billing.service import record_entry
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.tenancy.closure import close_account
from apps.workers import razorpay_jobs
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.after_the_first_payment_test import _read
from tests.auto_recharge_flow_test import _notices
from tests.credit_topup_test import _app, _day, _headers, _make_admin, _tenant

REF = "UTR900011"


async def _post(tenant_id: uuid.UUID, path: str, confirm: str, body: dict[str, Any]) -> Any:
    token = await _make_admin()
    async with AsyncClient(transport=ASGITransport(app=_app()), base_url="http://api") as http:
        answer = await http.post(
            f"/v1/admin/tenants/{tenant_id}/credits{path}",
            headers=_headers(token, confirm),
            json=body,
        )
    assert answer.status_code == 200, answer.text
    return answer.json()


async def _recorded(amount: str, **more: str) -> tuple[uuid.UUID, str]:
    tenant_id = await _tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE organizations SET billing_email = 'owner@example.com'"))
    entry = await _post(
        tenant_id,
        "",
        f"record_payment:{tenant_id}",
        {"amount_inr": amount, "payment_ref": REF, **more},
    )
    return tenant_id, str(entry["entry_id"])


async def _take_back(tenant_id: uuid.UUID, entry_id: str, amount: str) -> Any:
    return await _post(
        tenant_id,
        "/adjustments",
        f"adjust_credits:{entry_id}",
        {"corrects_entry_id": entry_id, "amount_inr": amount, "reason": "a zero too many"},
    )


async def _told(tenant_id: uuid.UUID) -> list[tuple[str, str]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT payload->>'was_inr', payload->>'amount_inr' FROM outbox_messages "
                "WHERE payload->>'tenant_id' = :t AND payload->>'kind' = 'payment_corrected' "
                "ORDER BY created_at, id"
            ),
            {"t": str(tenant_id)},
        )
        return [(str(was), str(now)) for was, now in rows.all()]


async def test_a_payment_typed_too_large_and_put_right_is_told_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, entry_id = await _recorded("5000.00", paid_on=_day(3))
    for _ in range(2):  # pressed twice: one correction, one email
        await _take_back(tenant_id, entry_id, "4500.00")
    assert await _told(tenant_id) == [("5000.00", "500.00")]
    body = await _read(monkeypatch, tenant_id, "payment_corrected")
    assert (
        "We had recorded a payment from you as ₹5,000. It is now ₹500, and your calling credit "
        "has changed to match." in body
    )
    assert "Balance now: ₹500" in body
    assert "Paid on: " in body and "Recorded on: " in body
    assert "If this does not look right, reply to this email." in body


async def test_each_correction_starts_from_the_last(monkeypatch: pytest.MonkeyPatch) -> None:
    """A second correction, and one that puts part of the first back."""
    tenant_id, entry_id = await _recorded("5000.00")
    first = await _take_back(tenant_id, entry_id, "4000.00")
    await _take_back(tenant_id, entry_id, "500.00")
    await _take_back(tenant_id, str(first["entry_id"]), "1000.00")
    assert await _told(tenant_id) == [
        ("5000.00", "1000.00"),
        ("1000.00", "500.00"),
        ("500.00", "1500.00"),
    ]


async def test_a_payment_typed_too_small_is_a_correction_and_not_a_second_payment(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _entry = await _recorded("500.00")
    for _ in range(2):
        await _post(
            tenant_id,
            "/restatements",
            f"restate_topup:{REF}:5000.00",
            {"payment_ref": REF, "corrected_amount_inr": "5000.00", "reason": "missed a zero"},
        )
    assert await _told(tenant_id) == [("500.00", "5000.00")]
    assert await _notices(tenant_id, "payment_received") == 1, "the first recording's"
    assert "as ₹500. It is now ₹5,000" in await _read(monkeypatch, tenant_id, "payment_corrected")


async def test_nothing_else_an_operator_corrects_is_called_a_payment() -> None:
    """A call given back, and credit taken off an online payment, whose amount is the bank's."""
    tenant_id = await _tenant()
    payment_id = f"pay_{uuid.uuid4().hex[:14]}"
    async with tenant_session(tenant_id) as session:
        paid = await credit_captured_payment(
            session,
            payment=CapturedPayment(
                payment_id=payment_id,
                tenant_id=tenant_id,
                amount_inr=Decimal("2000"),
                currency="INR",
            ),
        )
        call_ref = str(uuid.uuid4())
        await record_entry(
            session, tenant_id=tenant_id, delta=Decimal("-5"), reason="usage", ref=call_ref
        )
        call = await session.scalar(
            text("SELECT id FROM credit_ledger WHERE ref = :r"), {"r": call_ref}
        )
    assert (await _take_back(tenant_id, str(call), "5.00"))["delta_inr"] == "5.00"
    await _take_back(tenant_id, str(paid.entry_id), "100.00")
    assert await _told(tenant_id) == []


async def test_a_correction_that_empties_the_wallet_says_the_calls_are_stopped(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, entry_id = await _recorded("5000.00")
    await _take_back(tenant_id, entry_id, "5000.00")
    body = await _read(monkeypatch, tenant_id, "payment_corrected")
    assert "It is now ₹0" in body
    assert "Your credit has run out, so your calls are stopped until you add more." in body


async def test_a_closed_account_is_told_and_asked_for_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, entry_id = await _recorded("5000.00")
    await _take_back(tenant_id, entry_id, "4500.00")
    async with tenant_session(tenant_id) as session:
        await close_account(session, tenant_id=tenant_id, reason="leaving", closed_by=None)
    body = await _read(monkeypatch, tenant_id, "payment_corrected")
    assert "It is now ₹500" in body
    assert "/billing" not in body and "add more" not in body


@pytest.mark.parametrize(
    ("more", "says", "button"),
    [
        ({"still_to_pay": "400"}, "Add ₹400 more to open calling", "Add credit"),
        ({"out_of_credit": True}, "Your credit has run out", "Add credit"),
        ({"going_live": True}, "Next: verify your business", "See what is next"),
        ({}, "If this does not look right", "See your credit"),
    ],
)
def test_the_corrected_amount_says_what_comes_next(
    more: dict[str, Any], says: str, button: str
) -> None:
    email = razorpay_jobs.compose(
        "payment_corrected",
        amount_inr="600.50",
        was_inr="60.05",
        reason=None,
        business="Acme",
        slug="acme",
        **more,
    )
    assert email.subject == "Payment corrected: ₹60.05 to ₹600.50"
    assert says in email.text and button in email.text
