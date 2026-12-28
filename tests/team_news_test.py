"""Our own team hears of a sign-up and of how a payment dispute ended, once each (D-1301)."""

from __future__ import annotations

import uuid
from decimal import Decimal
from typing import Any

import pytest
from apps.api.admin.team_news import TEAM_NEWS_JOB, owe_dispute_ended
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers import call_line_requests, team_news
from sqlalchemy import text
from tests.conftest import create_org_with_receptionist
from tests.first_day_walk_test import _address, _browser, _sets_up_a_business, _signs_up
from tests.first_day_walk_test import made as made


class _Mailbox:
    def __init__(self) -> None:
        self.sent: list[dict[str, Any]] = []

    def send(self, **mail: Any) -> bool:
        self.sent.append(mail)
        return True


@pytest.fixture
def mailbox(monkeypatch: pytest.MonkeyPatch) -> _Mailbox:
    box = _Mailbox()
    monkeypatch.setattr(call_line_requests, "get_transport", lambda _purpose=None: box)
    return box


@pytest.fixture
async def operator() -> str:
    address = f"news-{uuid.uuid4().hex[:8]}@example.test"
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, email, role, created_at, updated_at) "
                "VALUES (:i, 'Ops', :e, 'superadmin', now(), now())"
            ),
            {"i": uuid.uuid4(), "e": address},
        )
    return address


async def _promised(tenant_id: uuid.UUID) -> list[dict[str, Any]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :j "
                "AND payload->>'tenant_id' = :t ORDER BY created_at"
            ),
            {"j": TEAM_NEWS_JOB, "t": str(tenant_id)},
        )
        return [dict(row[0]) for row in rows]


async def test_a_sign_up_is_told_with_whether_it_has_a_trial(
    made: list[uuid.UUID], mailbox: _Mailbox, operator: str, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "self_serve_signup_enabled", True)
    monkeypatch.setattr(team_news, "SIGN_UP_EMAILS_A_DAY", 1_000_000)
    email = _address("news")
    async with _browser() as browser:
        await _signs_up(browser, email)
        shops = [await _sets_up_a_business(browser, email, made) for _ in range(2)]
    for shop in shops:
        (news,) = await _promised(shop.tenant_id)
        assert await team_news.tell_our_team({"job_try": 1}, news) == "sent"
    first, second = [mail for mail in mailbox.sent if mail["to"] == operator]
    assert "signed up" in first["subject"] and "Free trial: Started" in first["body"]
    assert "Free trial: None" in second["body"] and "starts with credit" in second["body"]
    assert email not in first["body"], "who it is stands on the client's page"
    assert f"/admin/tenants/{shops[0].tenant_id}" in first["body"]

    # A program that signs up does not fill our mailboxes.
    (again,) = await _promised(shops[1].tenant_id)
    monkeypatch.setattr(team_news, "SIGN_UP_EMAILS_A_DAY", 1)
    assert await team_news.tell_our_team({"job_try": 1}, again) == "enough_for_today"


@pytest.mark.parametrize(
    ("outcome", "held", "says"),
    [
        ("won", "400.00", "The ₹400 we held is back"),
        ("lost", "400.00", "stays removed from their calling credit"),
        ("closed", "0.00", "did not change"),
    ],
)
async def test_how_a_dispute_ended_is_told_once(
    mailbox: _Mailbox, operator: str, outcome: str, held: str, says: str
) -> None:
    org = await create_org_with_receptionist(
        name="Asha Dental",
        slug=f"news-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id = uuid.UUID(str(org["id"]))
    for _ in range(2):
        async with tenant_session(tenant_id) as session:
            await owe_dispute_ended(
                session,
                tenant_id=tenant_id,
                outcome=outcome,
                amount_inr=Decimal(held),
                dedupe_key=f"dispute-outcome:{tenant_id}:{outcome}",
            )
    (news,) = await _promised(tenant_id)
    assert await team_news.tell_our_team({"job_try": 1}, news) == "sent"
    (mail,) = [mail for mail in mailbox.sent if mail["to"] == operator]
    assert f"payment dispute {outcome}" in mail["subject"] and says in mail["body"]


async def test_news_of_an_account_that_is_gone_is_no_email(mailbox: _Mailbox) -> None:
    gone = {"kind": "signed_up", "tenant_id": str(uuid.uuid4())}
    assert await team_news.tell_our_team({"job_try": 1}, gone) == "no_account"
    assert mailbox.sent == []
