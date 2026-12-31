"""While our email service is away, urgent alarms go to the admins' WhatsApp (D-1376).

1. An alarm whose email was refused goes to every admin with WhatsApp on, once, in our own words:
   never its detail, its ids or a number.
2. Nothing goes while mail works, for an alarm that is not urgent, or for one already told.
3. Shut until Meta approves the message and an admin has WhatsApp on; then what is still open goes.
4. A failure of WhatsApp is not tried again and raises no alarm.
5. The founder, whom the healer pages too, gets one of the two.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime
from typing import Any

import pytest
from apps.api.core import alarm_guide, alert_records, alerting, transport
from apps.api.core.alarm_severity import MAIL_AT_MOST_EVERY_S
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.ops import admin_warnings as warnings
from apps.api.ops.admin_warnings import Channels, OwnWhatsApp
from apps.api.whatsapp.models import TEMPLATE_BODY_MAX
from apps.workers import alerts, healer
from apps.workers.alerts import alarm_message, mail_unsent_pages, whatsapp_unsent_pages
from apps.workers.whatsapp import Destination, SendResult, SendStatus
from sqlalchemy import text

URGENT = "razorpay_money_unapplied"
FOUNDER = "+919812345601"
OTHER = "+919812345602"


@dataclass
class Out:
    """The mail service and WhatsApp, as this test has them."""

    mail_away: bool = True
    mailed: list[str] = field(default_factory=list)
    own: OwnWhatsApp = field(
        default_factory=lambda: OwnWhatsApp(
            number_connected=True, statuses=(("system_alarm", "APPROVED"),)
        )
    )
    numbers: list[str] = field(default_factory=lambda: [FOUNDER, OTHER])
    result: SendResult | Exception = field(default_factory=lambda: SendResult(SendStatus.DELIVERED))
    messages: list[tuple[str, tuple[str, ...]]] = field(default_factory=list)
    name: str = "recorded"

    def send(self, *, to: str, subject: str, body: str, html: str | None = None) -> bool:
        if not self.mail_away:
            self.mailed.append(subject)
        return not self.mail_away

    async def whatsapp(self, to: Destination, key: str, variables: tuple[str, ...]) -> SendResult:
        assert key == "system_alarm" and to.opt_in_at is not None
        self.messages.append((to.to_e164, variables))
        if isinstance(self.result, Exception):
            raise self.result
        return self.result

    def reached(self) -> list[str]:
        return sorted(number for number, _ in self.messages)


@pytest.fixture
async def out(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[Out]:
    alerting.reset_alerts()
    one = Out()

    async def own(*, fresh: bool = False) -> OwnWhatsApp:
        return one.own

    async def admins(_session: Any) -> list[Channels]:
        off = Channels(admin_id=uuid.uuid4(), email="off@whyb.test", number="+919812345699")
        return [off] + [
            Channels(
                admin_id=uuid.uuid4(),
                email=None,
                whatsapp_on=True,
                number=number,
                verified_at=datetime.now(UTC),
            )
            for number in one.numbers
        ]

    monkeypatch.setattr(transport, "get_transport", lambda _purpose=None: one)
    monkeypatch.setattr(alerts, "own_whatsapp", own)
    monkeypatch.setattr(alerts, "everybody", admins)
    monkeypatch.setattr(alerts, "send_whatsapp", one.whatsapp)
    monkeypatch.setattr(get_settings(), "alerts_email", "ops@whyb.test")
    monkeypatch.setattr(alerting, "DELIVERY_RETRY_DELAY_S", 0.0)
    yield one
    alerting.reset_alerts()


def _raise(code: str = URGENT, **ids: str) -> None:
    alerting.alert(
        "CORE_LOGIC", code, detail="Sunrise Homes, +919876543210, vendor said 500", **ids
    )
    assert alerting.flush_alerts(timeout=5.0)


async def _row(code: str = URGENT) -> Any:
    async with untenanted_session() as session:
        return (
            await session.execute(
                text("SELECT * FROM platform_alerts WHERE code = :c"), {"c": code}
            )
        ).one()


async def _set(what: str, code: str = URGENT) -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(f"UPDATE platform_alerts SET {what} WHERE code = :c"), {"c": code}
        )


# --- 1. what goes, and once ----------------------------------------------------------------


async def test_an_alarm_email_could_not_carry_goes_to_whatsapp_once(out: Out) -> None:
    _raise(payment_id="pay_1", tenant_id=str(uuid.uuid4()))
    assert (await _row()).mail_failed_at is not None

    assert await whatsapp_unsent_pages({}) == "sent=1 of 1"

    assert out.reached() == [FOUNDER, OTHER], "every admin who switched it on, and nobody else"
    row = await _row()
    said = " ".join(out.messages[0][1])
    summary = alarm_guide.summary_for(URGENT)
    assert summary is not None and summary.headline in said and summary.affects in said
    assert "IST" in said
    assert not re.search(r"\d{6,}|Sunrise|vendor|pay_1", said), (
        "none of the alarm's own particulars"
    )
    assert row.whatsapp_sent_at is not None and row.emailed is False

    assert await whatsapp_unsent_pages({}) == "nothing_owed"
    _raise(payment_id="pay_1")
    assert await whatsapp_unsent_pages({}) == "nothing_owed", "the same alarm again is not news"
    assert len(out.messages) == 2


async def test_its_email_still_comes_when_mail_is_back(out: Out) -> None:
    _raise(payment_id="pay_1")
    await whatsapp_unsent_pages({})
    await _set("first_seen_at = now() - interval '1 hour'")
    assert await mail_unsent_pages({}) == "sent=0 of 1"
    out.mail_away = False
    assert await mail_unsent_pages({}) == "sent=1 of 1"


async def test_one_that_never_got_its_turn_at_an_email_goes_too(out: Out) -> None:
    """In a storm the hourly bound holds emails back, so most alarms are never tried by mail."""
    _raise(payment_id="pay_1")
    _raise("voice_loop_did_not_answer")
    await _set("mail_failed_at = NULL", "voice_loop_did_not_answer")
    assert await whatsapp_unsent_pages({}) == "sent=1 of 1", "one still on its way is left"
    await _set("first_seen_at = now() - interval '3 minutes'", "voice_loop_did_not_answer")
    assert await whatsapp_unsent_pages({}) == "sent=1 of 1"


async def test_a_storm_is_held_to_the_hourly_bound_of_the_emails(
    out: Out, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(alerts, "ALERT_BURST", 1)
    monkeypatch.setattr(alerts, "ALERT_BUDGET_PER_HOUR", 2.0)
    for code in (URGENT, "voice_loop_did_not_answer", "platform_secret_unreadable"):
        _raise(code)
    assert [await whatsapp_unsent_pages({}) for _ in range(3)] == [
        "sent=1 of 1",
        "sent=1 of 1",
        "sent=0 of 0",
    ]


# --- 2. what does not go -------------------------------------------------------------------


async def test_nothing_goes_while_mail_works(out: Out) -> None:
    out.mail_away = False
    _raise(payment_id="pay_1")
    assert len(out.mailed) == 1
    assert await whatsapp_unsent_pages({}) == "nothing_owed"

    out.mail_away = True
    _raise("voice_loop_did_not_answer")
    out.mail_away = False
    _raise("platform_secret_unreadable")
    assert await whatsapp_unsent_pages({}) == "nothing_owed", "mail is back, and mails it late"


async def test_only_urgent_alarms_and_not_one_a_stranger_can_raise(out: Out) -> None:
    capped = next(iter(MAIL_AT_MOST_EVERY_S))
    _raise(capped)
    _raise("mail_service_away")
    await _set("first_seen_at = now() - interval '1 hour'", capped)
    await _set("first_seen_at = now() - interval '1 hour'", "mail_service_away")
    assert await whatsapp_unsent_pages({}) == "nothing_owed"


async def test_a_service_that_ran_out_is_told_by_its_own_message(out: Out) -> None:
    _raise("service_ran_out")
    out.own = OwnWhatsApp(
        number_connected=True,
        statuses=(("system_alarm", "APPROVED"), ("service_low", "APPROVED")),
    )
    assert await whatsapp_unsent_pages({}) == "sent=0 of 0"
    out.own = OwnWhatsApp(number_connected=True, statuses=(("system_alarm", "APPROVED"),))
    assert await whatsapp_unsent_pages({}) == "sent=1 of 1", "unless Meta holds that one back"


# --- 3. shut until it may open -------------------------------------------------------------


async def test_shut_until_meta_approves_and_somebody_can_be_reached(out: Out) -> None:
    _raise(payment_id="pay_1")
    ready, out.own = out.own, OwnWhatsApp(number_connected=True, statuses=(("system_alarm", None),))
    assert await whatsapp_unsent_pages({}) == "waiting_for_meta"
    out.own, numbers, out.numbers = ready, out.numbers, []
    assert await whatsapp_unsent_pages({}) == "no_number"
    assert out.messages == [] and (await _row()).whatsapp_tried_at is None

    out.numbers = numbers
    assert await whatsapp_unsent_pages({}) == "sent=1 of 1", "nothing was used up meanwhile"


@pytest.mark.parametrize(
    ("word", "said"),
    [
        (None, "not_sent"),
        ("REJECTED", "refused"),
        ("PENDING", "waiting"),
        ("APPROVED", "ready"),
    ],
)
def test_the_console_says_what_meta_said_of_the_message(word: str | None, said: str) -> None:
    own = OwnWhatsApp(number_connected=True, statuses=(("system_alarm", word),))
    assert warnings.alarm_backup(own, numbers=1) == said


def test_the_console_says_what_else_stops_it() -> None:
    approved = (("system_alarm", "APPROVED"),)
    missing = OwnWhatsApp(missing=("whatsapp_provider",))
    assert warnings.alarm_backup(missing, numbers=1) == "not_set_up"
    assert warnings.alarm_backup(OwnWhatsApp(unread=True), numbers=1) == "unread"
    assert warnings.alarm_backup(OwnWhatsApp(statuses=approved), numbers=1) == "number_waiting"
    ready = OwnWhatsApp(number_connected=True, statuses=approved)
    assert warnings.alarm_backup(ready, numbers=0) == "no_number"


# --- 4. WhatsApp's own failure -------------------------------------------------------------


@pytest.mark.parametrize(
    "result",
    [SendResult(SendStatus.TRANSPORT_FAILED, reason="down"), ConnectionError("graph gone")],
)
async def test_a_failure_of_whatsapp_is_the_end_of_it(
    out: Out, result: SendResult | Exception
) -> None:
    out.result = result
    _raise(payment_id="pay_1")
    with alerting.alert_scope() as raised:
        assert await whatsapp_unsent_pages({}) == "sent=0 of 1"
        assert await whatsapp_unsent_pages({}) == "nothing_owed"
    assert raised == [], "an alarm about it would need this same way out"
    assert len(out.messages) == 2, "one try for each admin"
    row = await _row()
    assert row.whatsapp_tried_at is not None and row.whatsapp_sent_at is None


# --- 5. the healer's page ------------------------------------------------------------------


async def test_the_founder_already_paged_by_the_healer_is_not_told_twice(
    out: Out, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "healer_founder_whatsapp", FOUNDER)
    _raise(payment_id="pay_1")
    alert_id = (await _row()).id
    assert await healer.claim_founder_page(alert_id)
    assert await whatsapp_unsent_pages({}) == "sent=1 of 1"
    assert out.reached() == [OTHER]


async def test_the_healer_does_not_page_what_went_this_way(
    out: Out, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(get_settings(), "healer_founder_whatsapp", FOUNDER)
    _raise(payment_id="pay_1")
    alert_id = (await _row()).id
    await whatsapp_unsent_pages({})
    assert out.reached() == [FOUNDER, OTHER]
    assert not await healer.claim_founder_page(alert_id)

    alerting.reset_alerts()
    out.result = SendResult(SendStatus.TRANSPORT_FAILED, reason="down")
    _raise(payment_id="pay_1")
    alert_id = (await _row()).id
    await whatsapp_unsent_pages({})
    assert await healer.claim_founder_page(alert_id), "one that failed leaves the healer its try"


# --- the words -----------------------------------------------------------------------------


def test_every_urgent_alarm_fits_the_message_meta_approves() -> None:
    draft = warnings.templates()["system_alarm"]
    blanks = re.findall(r"\{\{\d\}\}", draft["body"])
    assert len(blanks) == len(draft["examples"]) == 3
    for code in alarm_guide.ALARM_SUMMARIES:
        values = alarm_message(code, datetime(2026, 12, 31, 9, 8, tzinfo=UTC))
        body = draft["body"]
        for blank, value in zip(blanks, values, strict=True):
            assert value.strip() == value and not re.search(r"[\n\t]| {4}", value), code
            body = body.replace(blank, value)
        assert len(body) <= TEMPLATE_BODY_MAX, code


def test_an_alarm_with_no_words_of_its_own_is_still_named() -> None:
    what, _, _ = alarm_message("something_new:KeyError", datetime.now(UTC))
    assert what == "something new"


def test_marking_with_no_database_is_not_a_failure(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(alert_records, "sync_dsn", lambda: None)
    alert_records.mark_mail_failed(str(uuid.uuid4()))
    monkeypatch.setattr(alert_records, "sync_dsn", lambda: "postgresql://nobody@127.0.0.1:1/none")
    alert_records.mark_mail_failed(str(uuid.uuid4()))
