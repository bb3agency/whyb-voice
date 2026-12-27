"""An alarm whose mail could not leave when it was raised is mailed once the mail service is back.

One about a single event is raised once: with the mail service or our own network away at that
moment nobody ever heard of it, and an hour later the sweep closed it."""

from __future__ import annotations

from collections.abc import AsyncIterator

import pytest
from apps.api.core import alerting, transport
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.workers.alerts import UNSENT_FROM_S, mail_unsent_pages, sweep_alert_clears
from sqlalchemy import text

A_PAGE = "razorpay_money_unapplied"


class _Mail:
    name = "recorded"

    def __init__(self) -> None:
        self.away = True
        self.sent: list[tuple[str, str]] = []

    def send(self, *, to: str, subject: str, body: str, html: str | None = None) -> bool:
        if not self.away:
            self.sent.append((subject, body))
        return not self.away


@pytest.fixture
async def mail(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[_Mail]:
    alerting.reset_alerts()
    async with untenanted_session() as session:
        await session.execute(text("UPDATE platform_alerts SET cleared_at = now()"))
    one = _Mail()
    monkeypatch.setattr(transport, "get_transport", lambda _purpose=None: one)
    monkeypatch.setattr(get_settings(), "alerts_email", "ops@whyb.test")
    monkeypatch.setattr(alerting, "DELIVERY_RETRY_DELAY_S", 0.0)
    yield one
    alerting.reset_alerts()


async def _raised(code: str, *, seconds_ago: float) -> None:
    alerting.alert("ROUTE_HANDLER", code, detail="capture could not be applied")
    assert alerting.flush_alerts(timeout=5.0)
    async with untenanted_session() as session:
        await session.execute(
            text(
                "UPDATE platform_alerts SET first_seen_at = now() - make_interval(secs => :s), "
                "last_seen_at = now() - make_interval(secs => :s) "
                "WHERE code = :c AND cleared_at IS NULL"
            ),
            {"s": seconds_ago, "c": code},
        )


async def _open(code: str) -> list[bool]:
    async with untenanted_session() as session:
        found = await session.execute(
            text("SELECT emailed FROM platform_alerts WHERE code = :c AND cleared_at IS NULL"),
            {"c": code},
        )
        return [bool(row[0]) for row in found]


async def test_what_nobody_was_told_is_told_when_the_mail_service_is_back(mail: _Mail) -> None:
    await _raised(A_PAGE, seconds_ago=3 * 3600)
    await sweep_alert_clears({})
    assert await _open(A_PAGE) == [False], "an hour of quiet does not close what nobody has read"
    assert await mail_unsent_pages({}) == "sent=0 of 1"
    assert await _open(A_PAGE) == [False], "and a try that fails is not the last"

    mail.away = False
    assert await mail_unsent_pages({}) == "sent=1 of 1"
    [(subject, body)] = mail.sent
    assert A_PAGE in subject and "First seen" in body and "could not be applied" in body
    assert await mail_unsent_pages({}) == "sent=0 of 0"


async def test_one_still_on_its_way_or_not_for_the_mailbox_is_left(mail: _Mail) -> None:
    await _raised(A_PAGE, seconds_ago=UNSENT_FROM_S - 120)
    await _raised("integration_unreachable", seconds_ago=3600)
    mail.away = False
    assert await mail_unsent_pages({}) == "sent=0 of 0"
    assert mail.sent == []


async def test_without_a_mailbox_an_alarm_closes_as_before(
    mail: _Mail, monkeypatch: pytest.MonkeyPatch
) -> None:
    await _raised(A_PAGE, seconds_ago=3 * 3600)
    monkeypatch.setattr(get_settings(), "alerts_email", None)
    assert await mail_unsent_pages({}) == "no_recipient"
    await sweep_alert_clears({})
    assert await _open(A_PAGE) == []
