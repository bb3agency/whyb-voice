"""A payment is told to our admins and to the client's owner, by email and by WhatsApp (D-1308)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
from apps.api.admin.team_news import owe_client_paid
from apps.api.billing import payments
from apps.api.billing.auto_recharge import PAYMENT_NOTICE_JOB
from apps.api.billing.payment_events import apply_captured
from apps.api.billing.payments import CapturedPayment
from apps.api.compliance import whatsapp_optin
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.ops import admin_warnings
from apps.workers import razorpay_jobs, team_news
from apps.workers.whatsapp import Destination, SendResult, SendStatus
from sqlalchemy import text
from tests.conftest import create_org_with_receptionist
from tests.first_day_walk_test import _address, _browser, _sets_up_a_business, _signs_up
from tests.first_day_walk_test import made as made
from tests.team_news_test import _Mailbox, _promised
from tests.team_news_test import mailbox as mailbox
from tests.team_news_test import operator as operator

PAID_AT = datetime(2026, 12, 28, 9, 8, tzinfo=UTC)
SAID_AT = "28 Dec 2026, 02:38 pm IST"
MOBILE = "+919848012345"


@pytest.fixture
def sent(monkeypatch: pytest.MonkeyPatch) -> list[tuple[str, str, tuple[str, ...]]]:
    """Every WhatsApp message our own number was asked to send."""
    messages: list[tuple[str, str, tuple[str, ...]]] = []

    async def send(to: Destination, key: str, values: tuple[str, ...]) -> SendResult:
        messages.append((to.to_e164, key, values))
        return SendResult(SendStatus.DELIVERED)

    monkeypatch.setattr(team_news, "send_whatsapp", send)
    monkeypatch.setattr(razorpay_jobs, "send_whatsapp", send)
    monkeypatch.setattr(get_settings(), "whatsapp_enabled", True)
    return messages


async def _business() -> uuid.UUID:
    org = await create_org_with_receptionist(
        name="Asha Dental",
        slug=f"paid-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email="owner@example.test",
        language="te-IN",
        created_by=None,
    )
    return uuid.UUID(str(org["id"]))


def _payment(tenant_id: uuid.UUID, method: str | None = "upi") -> CapturedPayment:
    return CapturedPayment(
        payment_id=f"pay_{uuid.uuid4().hex[:14]}",
        tenant_id=tenant_id,
        amount_inr=Decimal("5000"),
        currency="INR",
        paid_at=PAID_AT,
        method=method,
    )


async def _admin_with_whatsapp(address: str) -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_warning_channels (admin_user_id, email_on, whatsapp_on, "
                "whatsapp_e164, whatsapp_verified_at) "
                "SELECT id, true, true, :n, now() FROM admin_users WHERE email = :e"
            ),
            {"n": MOBILE, "e": address},
        )


async def test_our_admins_hear_of_a_payment_once(
    mailbox: _Mailbox, operator: str, sent: list[tuple[str, str, tuple[str, ...]]]
) -> None:
    await _admin_with_whatsapp(operator)
    tenant_id = await _business()
    payment = _payment(tenant_id)
    for _ in range(2):
        await apply_captured(None, event="test", event_id=None, payment=payment)
    (news,) = await _promised(tenant_id)
    assert await team_news.tell_our_team({"job_try": 1}, news) == "sent"
    (mail,) = [mail for mail in mailbox.sent if mail["to"] == operator]
    assert "Asha Dental paid ₹5,000" in mail["subject"]
    for words in ("Paid with: UPI", f"Paid on: {SAID_AT}", payment.payment_id, "/admin/payments"):
        assert words in mail["body"]
    mine = [message for message in sent if message[0] == MOBILE]
    assert mine == [
        (MOBILE, "client_paid", ("₹5,000", "Asha Dental", "UPI", SAID_AT, payment.payment_id))
    ]

    # The email being tried again does not send the WhatsApp again.
    assert await team_news.tell_our_team({"job_try": 2}, news) == "sent"
    assert len([message for message in sent if message[0] == MOBILE]) == 1


async def test_a_monthly_fee_is_told_without_the_words_about_the_balance(
    mailbox: _Mailbox, operator: str, sent: list[tuple[str, str, tuple[str, ...]]]
) -> None:
    tenant_id = await _business()
    async with tenant_session(tenant_id) as session:
        await owe_client_paid(session, payment=_payment(tenant_id, None), paid_for="monthly_fee")
    (news,) = await _promised(tenant_id)
    assert await team_news.tell_our_team({"job_try": 1}, news) == "sent"
    (mail,) = [mail for mail in mailbox.sent if mail["to"] == operator]
    assert "monthly fee" in mail["body"] and "balance" not in mail["body"]
    assert sent == []


@pytest.mark.parametrize(
    ("code", "words"),
    [
        ("upi", "UPI"),
        ("netbanking", "Net banking"),
        ("cardless_emi", "Cardless emi"),
        (None, "Online"),
    ],
)
def test_how_it_was_paid_is_said_in_words(code: str | None, words: str) -> None:
    assert team_news.method_words(code) == words


def test_a_payment_says_how_it_was_made() -> None:
    entity = {
        "id": "pay_AbCdEfGhIjKlMn",
        "status": "captured",
        "amount": 500000,
        "currency": "INR",
        "method": "upi",
        "notes": {payments.NOTES_TENANT_KEY: str(uuid.uuid4())},
    }
    payment = payments.extract_captured_payment({"payload": {"payment": {"entity": entity}}})
    assert payment.method == "upi"


async def _signed_up(
    made: list[uuid.UUID], monkeypatch: pytest.MonkeyPatch, mobile: str
) -> uuid.UUID:
    monkeypatch.setattr(get_settings(), "self_serve_signup_enabled", True)
    email = _address("paid")
    async with _browser() as browser:
        await _signs_up(browser, email)
        shop = await _sets_up_a_business(browser, email, made, mobile=mobile)
    return uuid.UUID(str(shop.tenant_id))


async def test_a_number_given_at_sign_up_is_messaged_when_a_payment_arrives(
    made: list[uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
    sent: list[tuple[str, str, tuple[str, ...]]],
) -> None:
    tenant_id = await _signed_up(made, monkeypatch, "98480 12345")
    async with tenant_session(tenant_id) as session:
        subject = await whatsapp_optin.alert_subject(session, tenant_id=tenant_id)
        report = await session.scalar(text("SELECT owner_digest_enabled FROM organizations"))
    assert subject is not None and subject.phone_e164 == MOBILE and subject.optin.messageable
    assert subject.optin.notice_version == whatsapp_optin.SIGNUP_NOTICE_VERSION
    assert report is True, "the form says the daily report comes to this number"

    monkeypatch.setattr(razorpay_jobs, "get_transport", lambda _purpose=None: _Mailbox())
    await apply_captured(None, event="test", event_id=None, payment=_payment(tenant_id))
    async with untenanted_session() as session:
        payload = await session.scalar(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :j "
                "AND payload->>'tenant_id' = :t AND payload->>'kind' = 'payment_received'"
            ),
            {"j": PAYMENT_NOTICE_JOB, "t": str(tenant_id)},
        )
    for attempt in (1, 2):
        assert await razorpay_jobs.send_payment_notice({"job_try": attempt}, payload) == "sent"
    ((to, key, values),) = sent
    assert (to, key) == (MOBILE, "payment_received")
    assert values[1:3] == ("₹5,000", SAID_AT) and values[3].startswith("₹")


async def test_no_number_and_no_message(
    made: list[uuid.UUID],
    monkeypatch: pytest.MonkeyPatch,
    sent: list[tuple[str, str, tuple[str, ...]]],
) -> None:
    tenant_id = await _signed_up(made, monkeypatch, "")
    async with tenant_session(tenant_id) as session:
        assert await whatsapp_optin.alert_subject(session, tenant_id=tenant_id) is None
        assert not await session.scalar(text("SELECT owner_digest_enabled FROM organizations"))
    payload: dict[str, Any] = {
        "tenant_id": str(tenant_id),
        "kind": "payment_received",
        "amount_inr": "100.00",
        "reason": None,
    }
    monkeypatch.setattr(razorpay_jobs, "get_transport", lambda _purpose=None: _Mailbox())
    assert await razorpay_jobs.send_payment_notice({"job_try": 1}, payload) == "sent"
    assert sent == []


def test_the_form_shows_the_words_the_agreement_is_kept_under() -> None:
    form = Path("apps/web/src/app/signup/business/BusinessForm.tsx").read_text(encoding="utf-8")
    for sentence in whatsapp_optin.SIGNUP_NOTICE_TEXT.split(". "):
        assert sentence in form


def test_each_message_fills_every_blank_of_its_template() -> None:
    drafts = admin_warnings.templates()
    assert len(drafts["client_paid"]["examples"]) == 5
    assert len(drafts["payment_received"]["examples"]) == 4
    for key in ("client_paid", "payment_received"):
        body = drafts[key]["body"]
        assert all(f"{{{{{n}}}}}" in body for n in range(1, len(drafts[key]["examples"]) + 1))
