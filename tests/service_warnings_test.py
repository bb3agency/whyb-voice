"""Admins warned that an outside service is running out, by email and WhatsApp (D-1169).

Nothing here reaches Meta or a mail server: both transports and every Graph call are replaced.
"""

from __future__ import annotations

import json
import logging
from collections.abc import AsyncIterator
from dataclasses import replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pytest
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import untenanted_session
from apps.api.main import app
from apps.api.ops import admin_warnings as warnings
from apps.api.ops.admin_warnings import Channels, OwnWhatsApp
from apps.api.ops.service_changes import ServiceChange
from apps.api.whatsapp import graph
from apps.workers import service_warnings as sender
from apps.workers.whatsapp import Destination, SendResult, SendStatus, WhatsAppMessage
from apps.workers.whatsapp_cloud import _body
from arq import Retry
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.admin_operators_test import _headers, _id_of, _make_operator
from tests.admin_security_test import _make_admin

NUMBER = "+919000012345"
KEPT = "whyb:whatsapp:own-readiness"


def change(**over: Any) -> ServiceChange:
    base: dict[str, Any] = {
        "service_key": "gemini",
        "name": "Google Gemini",
        "from_state": "fine",
        "to_state": "very_low",
        "why": None,
        "left_text": "About ₹312",
        "days_left": Decimal("2.4"),
        "stops": "Every call stops.",
        "pay_url": "https://aistudio.google.com/billing",
        "needed_for_calls": True,
        "calls_stopped": False,
        "repeat": 0,
        "at": datetime.now(UTC),
    }
    return ServiceChange(**{**base, **over})


def admin(**over: Any) -> Channels:
    return Channels(**{"admin_id": uuid4(), "email": "asha@example.com", **over})


def owed_ways(
    admins: list[Channels], one: ServiceChange, alarm: str | None = None
) -> set[tuple[UUID, str]]:
    found = sender.who_gets_what(admins, [(uuid4(), one)], settled=set(), alarm_address=alarm)
    return {(o.admin.admin_id, o.way) for o in found}


# --- the words ------------------------------------------------------------------------


def test_one_email_says_what_is_left_for_how_long_what_stops_and_where_to_pay() -> None:
    mail = sender.compose_email([change()])
    assert mail.subject == "Google Gemini is very low"
    for words in (
        "About ₹312, about 2 days",
        "Every call stops.",
        "https://aistudio.google.com/billing",
        "https://admin.whybvoice.com/admin/balances",
    ):
        assert words in mail.text


@pytest.mark.parametrize(
    ("over", "subject"),
    [
        ({"to_state": "low"}, "Google Gemini is low"),
        ({"to_state": "fine"}, "Google Gemini is fine again"),
        ({"to_state": "out", "why": "credit"}, "Google Gemini has run out"),
        ({"to_state": "out", "why": "key_refused"}, "Google Gemini refuses our key"),
        ({"to_state": "out", "why": "date_passed"}, "Google Gemini has ended"),
        (
            {"to_state": "out", "calls_stopped": True},
            "Google Gemini has run out: calls have stopped",
        ),
    ],
)
def test_the_subject_says_what_happened(over: dict[str, Any], subject: str) -> None:
    assert sender.compose_email([change(**over)]).subject == subject


def test_several_services_are_one_email_with_the_worst_first() -> None:
    mail = sender.compose_email(
        [
            change(service_key="a", name="Alpha", to_state="low"),
            change(service_key="b", name="Beta", to_state="out"),
            change(service_key="c", name="Gamma", to_state="fine"),
        ]
    )
    assert mail.subject == "2 services need attention"
    assert mail.text.index("Beta: out") < mail.text.index("Alpha: low")
    assert mail.text.index("Alpha: low") < mail.text.index("Gamma: fine")


def test_one_in_trouble_beside_one_fine_is_named() -> None:
    mail = sender.compose_email([change(to_state="fine", name="Beta"), change()])
    assert mail.subject == "Google Gemini is very low"
    both_fine = [change(to_state="fine", name=name) for name in ("Beta", "Alpha")]
    assert sender.compose_email(both_fine).subject == "Alpha and Beta are fine again"


@pytest.mark.parametrize(
    ("days", "words"),
    [
        (None, "About ₹312"),
        (Decimal("0.4"), "About ₹312, less than a day"),
        (Decimal("1.9"), "About ₹312, about 1 day"),
        (Decimal("7.1"), "About ₹312, about 7 days"),
    ],
)
def test_the_days_are_said_roundly(days: Decimal | None, words: str) -> None:
    [(_, blanks)] = sender.compose_whatsapp([change(days_left=days)])
    assert blanks[1] == words


def test_whatsapp_fills_every_blank_of_the_message_meta_approves() -> None:
    messages = sender.compose_whatsapp(
        [
            change(to_state="out", calls_stopped=True, left_text="Nothing", days_left=None),
            change(name="Cartesia", to_state="low", pay_url=None, left_text=None, days_left=None),
            change(name="Sarvam", to_state="fine"),
            change(name="Brave", to_state="fine"),
        ]
    )
    assert [key for key, _ in messages] == ["service_low", "service_fine"]
    for key, blanks in [*messages, ("service_low", sender.compose_test()[1])]:
        body = warnings.templates()[key]["body"]
        assert len(blanks) == len(warnings.templates()[key]["examples"])
        assert all(f"{{{{{n}}}}}" in body for n in range(1, len(blanks) + 1))
        assert all(blanks)
    low = messages[0][1]
    assert low[0] == "Google Gemini (out), Cartesia (low)"
    assert low[1] == "Google Gemini: Nothing; Cartesia: Not known"
    assert low[2] == "Calls have stopped. Every call stops."
    assert low[3] == "aistudio.google.com, where we bought it"


def test_a_refused_key_is_not_called_a_lack_of_money() -> None:
    [(_, blanks)] = sender.compose_whatsapp([change(to_state="out", why="key_refused")])
    assert blanks[0] == "Google Gemini (key refused)"


@pytest.mark.parametrize(
    ("to_state", "subject", "template"),
    [
        ("not_known", "Google Gemini answers again", "service_fine"),
        ("very_low", "Google Gemini answers again but is very low", "service_low"),
        ("fine", "Google Gemini is fine again", "service_fine"),
    ],
)
def test_a_service_that_was_out_and_answers_says_so(
    to_state: str, subject: str, template: str
) -> None:
    back = change(from_state="out", to_state=to_state)
    assert sender.compose_email([back]).subject == subject
    [(key, blanks)] = sender.compose_whatsapp([back])
    assert key == template
    assert ("answers again" in blanks[0]) == (template == "service_low")
    assert "answers again" not in sender.compose_email([replace(back, repeat=1)]).subject
    both = sender.compose_email([back, change(name="Beta", to_state="low")])
    assert ("answers again" in both.text) == (to_state != "fine")


def test_a_service_with_no_page_to_pay_on_sends_no_empty_link() -> None:
    assert "Where to pay" not in sender.compose_email([change(pay_url=None)]).text
    two = sender.compose_email([change(pay_url=None), change(name="Beta", to_state="low")])
    assert "None" not in two.text


def test_no_template_body_starts_or_ends_with_a_blank() -> None:
    for draft in warnings.templates().values():
        if body := draft.get("body"):
            assert not body.startswith("{{")
            assert not body.rstrip().endswith("}}")
            assert len(draft["header"]) <= 60
            assert len(draft["footer"]) <= 60


# --- who gets it ----------------------------------------------------------------------


def test_each_admin_is_told_by_the_ways_they_have_on() -> None:
    both = admin(whatsapp_on=True, number=NUMBER, verified_at=datetime.now(UTC))
    quiet = admin(email_on=False)
    assert owed_ways([both, quiet], change()) == {
        (both.admin_id, "email"),
        (both.admin_id, "whatsapp"),
    }


def test_an_unproved_number_gets_nothing() -> None:
    assert admin(whatsapp_on=True, number=NUMBER).whatsapp_to is None


def test_a_warning_about_a_way_goes_by_the_other_way_too() -> None:
    only_email = admin(number=NUMBER, verified_at=datetime.now(UTC))
    only_whatsapp = replace(only_email, admin_id=uuid4(), email_on=False, whatsapp_on=True)
    mail_down = owed_ways([only_email], change(service_key=sender.EMAIL_SERVICE))
    assert (only_email.admin_id, "whatsapp") in mail_down
    whatsapp_down = owed_ways([only_whatsapp], change(service_key=sender.WHATSAPP_SERVICE))
    assert (only_whatsapp.admin_id, "email") in whatsapp_down


def test_calls_stopping_cannot_be_switched_off_for_everybody() -> None:
    quiet = [admin(email_on=False), admin(email_on=False)]
    assert owed_ways(quiet, change(to_state="out")) == {(a.admin_id, "email") for a in quiet}
    assert owed_ways(quiet, change(to_state="low")) == set()
    assert owed_ways(quiet, change(to_state="out", needed_for_calls=False)) == set()


def test_the_alarm_address_is_not_emailed_the_same_change_twice() -> None:
    one = admin(email="Ops@Example.com")
    out = change(to_state="out")
    assert owed_ways([one], out, alarm="ops@example.com") == set()
    assert owed_ways([one], replace(out, repeat=1), alarm="ops@example.com") != set()
    assert owed_ways([one], replace(out, to_state="low"), alarm="ops@example.com") != set()


def test_what_was_sent_is_not_owed_again() -> None:
    one, warning = admin(), uuid4()
    owed = sender.who_gets_what(
        [one],
        [(warning, change())],
        settled={(warning, one.admin_id, "email")},
        alarm_address=None,
    )
    assert owed == []


# --- sending --------------------------------------------------------------------------


_NO_NUMBERS = (
    "UPDATE admin_warning_channels SET whatsapp_on = false, whatsapp_verified_at = NULL, "
    "whatsapp_e164 = NULL"
)


class Post:
    """Both carriers, recording."""

    def __init__(self) -> None:
        self.emails: list[tuple[str, str]] = []
        self.keys: list[str | None] = []
        self.whatsapps: list[WhatsAppMessage] = []
        self.email_works = True
        self.email_raises = False
        self.whatsapp_result = SendResult(SendStatus.DELIVERED)

    def send(self, *, to: str, subject: str, **_: Any) -> bool:
        if self.email_raises:
            raise RuntimeError("mail server gone")
        self.emails.append((to, subject))
        self.keys.append(_.get("idempotency_key"))
        return self.email_works

    def to(self, address: str) -> list[str]:
        return [subject for to, subject in self.emails if to == address]


class Phone:
    def __init__(self, post: Post) -> None:
        self.post = post

    async def send(self, message: WhatsAppMessage) -> SendResult:
        self.post.whatsapps.append(message)
        return self.post.whatsapp_result


@pytest.fixture
async def post(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[Post]:
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE outside_service_warnings SET created_at = now() - interval '3 days'")
        )
        # Admins of other tests would be messaged by this one's warnings.
        await session.execute(text(_NO_NUMBERS))
    await get_redis().delete(KEPT)
    found = Post()
    monkeypatch.setattr(sender, "get_transport", lambda _purpose: found)
    monkeypatch.setattr(warnings, "get_whatsapp_transport", lambda: Phone(found))
    monkeypatch.setattr(get_settings(), "alerts_email", None)
    yield found
    await get_redis().delete(KEPT)


async def owe(key: str, state: str = "very_low") -> UUID:
    warning = uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO outside_service_warnings (id, service_key, from_state, to_state, "
                "left_text, created_at) VALUES (:id, :key, 'fine', :state, 'About ₹10', "
                "clock_timestamp())"
            ),
            {"id": warning, "key": key, "state": state},
        )
    return warning


async def email_of(admin_id: UUID) -> str:
    async with untenanted_session() as session:
        return str((await warnings.mine(session, admin_id)).email)


async def deliveries(warning: UUID, admin_id: UUID) -> dict[str, tuple[str, int, str | None]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT channel, status, attempts, detail FROM outside_service_deliveries "
                "WHERE warning_id = :w AND admin_user_id = :a"
            ),
            {"w": warning, "a": admin_id},
        )
        return {str(r[0]): (str(r[1]), int(r[2]), r[3]) for r in rows.all()}


async def prove(admin_id: UUID) -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_warning_channels (admin_user_id, whatsapp_on, whatsapp_e164, "
                "whatsapp_verified_at) VALUES (:id, true, :n, now())"
            ),
            {"id": admin_id, "n": NUMBER},
        )


async def age(warning: UUID, minutes: int = 200) -> None:
    """The wait before the next try is over."""
    async with untenanted_session() as session:
        await session.execute(
            text(
                "UPDATE outside_service_deliveries SET updated_at = now() - "
                "make_interval(mins => :m) WHERE warning_id = :w"
            ),
            {"w": warning, "m": minutes},
        )


async def test_several_services_at_once_are_one_email_and_one_whatsapp(post: Post) -> None:
    me = await _make_operator()
    await prove(me)
    first, *_ = [await owe(key) for key in ("gemini", "sarvam", "cartesia")]
    await sender.sweep_service_warnings({})
    address = await email_of(me)
    assert len(post.to(address)) == 1
    assert [m.to_e164 for m in post.whatsapps] == [NUMBER]
    assert await deliveries(first, me) == {
        "email": ("sent", 1, None),
        "whatsapp": ("sent", 1, None),
    }
    await sender.sweep_service_warnings({})
    assert len(post.to(address)) == 1


async def test_the_first_change_waits_for_its_neighbours(post: Post) -> None:
    await _make_operator()
    warning = await owe("gemini")
    with pytest.raises(Retry):
        await sender.send_service_warning({"job_try": 1}, {"warning_id": str(warning)})
    assert post.emails == []
    await sender.send_service_warning({"job_try": 2}, {"warning_id": str(warning)})
    assert post.emails


async def test_a_service_taken_off_the_list_is_not_told(post: Post) -> None:
    await _make_operator()
    await owe("a-service-we-dropped")
    await sender.deliver_owed()
    assert post.emails == []


async def test_a_change_that_is_gone_is_not_waited_for(post: Post) -> None:
    answer = await sender.send_service_warning({}, {"warning_id": str(uuid4())})
    assert answer == "sent 0, failed 0"


async def test_one_way_failing_does_not_hold_back_the_other_and_is_tried_again(
    post: Post,
) -> None:
    me = await _make_operator()
    address = await email_of(me)
    await prove(me)
    warning = await owe("gemini")
    post.email_raises = True
    await sender.deliver_owed()
    assert len(post.whatsapps) == 1
    found = await deliveries(warning, me)
    assert found["email"] == ("failed", 1, "RuntimeError")
    assert found["whatsapp"][0] == "sent"

    post.email_raises = False
    await sender.deliver_owed()
    assert post.to(address) == [], "its wait is not over"
    await age(warning)
    await sender.deliver_owed()
    assert len(post.to(address)) == 1
    assert len(post.whatsapps) == 1
    assert (await deliveries(warning, me))["email"] == ("sent", 2, None)


async def test_only_the_newest_change_of_a_service_is_sent(post: Post) -> None:
    me = await _make_operator()
    await owe("gemini", "low")
    await owe("gemini", "fine")
    await sender.deliver_owed()
    [subject] = post.to(await email_of(me))
    assert subject.endswith("is fine again")


async def test_a_warning_that_reaches_nobody_is_an_alarm(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    raised: list[str] = []
    monkeypatch.setattr(sender, "alert", lambda _stage, code, **_: raised.append(code))
    await _make_operator()
    warning = await owe("gemini")
    post.email_works = False
    for _ in range(sender.TRIES_BEFORE_ALARM):
        assert raised == []
        await sender.deliver_owed()
        await age(warning)
    assert raised == ["service_warning_undelivered"]


async def test_whatsapp_waits_for_meta_and_email_goes_alone(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    meta(monkeypatch, {"service_low": "PENDING"})
    me = await _make_operator()
    await prove(me)
    warning = await owe("gemini")
    await sender.deliver_owed()
    assert post.whatsapps == []
    assert (await deliveries(warning, me))["whatsapp"] == ("failed", 1, "waiting_for_meta")
    assert len(post.to(await email_of(me))) == 1

    # Meta approves, our kept answer runs out, and nobody presses anything.
    meta(monkeypatch, {})
    await get_redis().delete(KEPT)
    await age(warning)
    await sender.deliver_owed()
    assert [m.template for m in post.whatsapps] == ["whyb_service_balance_v1"]


# --- what the carriers report afterwards ----------------------------------------------


async def refer(warning: UUID, way: str, ref: str) -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(
                "UPDATE outside_service_deliveries SET provider_ref = :r "
                "WHERE warning_id = :w AND channel = :c"
            ),
            {"w": warning, "c": way, "r": ref},
        )


async def test_an_email_that_bounces_goes_by_whatsapp_though_that_is_off(post: Post) -> None:
    from apps.workers.email_events import record_email_event

    me = await _make_operator()
    await prove(me)
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE admin_warning_channels SET whatsapp_on = false WHERE admin_user_id = :i"),
            {"i": me},
        )
    warning = await owe("gemini")
    await sender.deliver_owed()
    assert post.whatsapps == []
    ref = f"re_{uuid4().hex}"
    await refer(warning, "email", ref)
    event = {"type": "email.failed", "data": {"email_id": ref}}
    assert await record_email_event({}, {"event": event}) == "noted"
    assert len(post.whatsapps) == 1
    found = await deliveries(warning, me)
    assert found["email"] == ("failed", 1, "failed_at_provider")
    assert found["whatsapp"][0] == "sent"


async def test_an_email_lost_at_the_provider_is_really_sent_again(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    """Resend answers a key it has seen with its first answer and sends nothing
    (resend.com/docs/dashboard/emails/idempotency-keys, read 24 Dec 2026), so the next try under
    the lost one's key was taken for sent and nobody was ever told."""
    raised: list[str] = []
    monkeypatch.setattr(sender, "alert", lambda _stage, code, **_kw: raised.append(code))
    await _make_operator()
    warning = await owe("gemini")

    async def lost() -> None:
        ref = f"re_{uuid4().hex}"
        await refer(warning, "email", ref)
        assert await sender.heard_from_resend("email.failed", ref) == "lost"
        await age(warning)

    await sender.deliver_owed()
    first = set(post.keys)
    await lost()
    # A try nobody took in between does not bring the first key back.
    post.keys.clear()
    post.email_works = False
    await sender.deliver_owed()
    post.email_works = True
    await age(warning)
    await sender.deliver_owed()
    assert post.keys and not first & set(post.keys)
    raised.clear()
    await lost()
    assert raised == ["service_warning_undelivered"], "nobody has it, and no try is left waiting"


async def test_an_email_that_arrives_is_marked_so_and_stays_so(post: Post) -> None:
    me = await _make_operator()
    warning = await owe("gemini")
    await sender.deliver_owed()
    ref = f"re_{uuid4().hex}"
    await refer(warning, "email", ref)
    assert await sender.heard_from_resend("email.delivered", ref) == "arrived"
    assert await sender.heard_from_resend("email.bounced", ref) == "not_a_warning"
    assert await sender.heard_from_resend("email.delivery_delayed", ref) == "not_a_warning"
    async with untenanted_session() as session:
        assert (await warnings.last_told(session, me))["email"].state == "arrived"


async def test_a_report_that_cannot_be_kept_does_not_lose_the_addresss_own(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    from apps.workers.email_events import record_email_event

    async def broken(*_: Any) -> str:
        raise RuntimeError("no database")

    monkeypatch.setattr(sender, "heard_from_resend", broken)
    event = {"type": "email.failed", "data": {"email_id": "re_x"}}
    assert await record_email_event({}, {"event": event}) == "noted"


def status_update(word: str, message_id: str) -> dict[str, Any]:
    """One message status as Meta posts it, for our own account."""
    status: dict[str, Any] = {"id": message_id, "status": word, "timestamp": "1797766800"}
    if word == "failed":
        status["errors"] = [{"code": 131026}]
    value = {"metadata": {"phone_number_id": "100000000000001"}, "statuses": [status]}
    return {
        "object": "whatsapp_business_account",
        "entry": [{"id": "200000000000002", "changes": [{"field": "messages", "value": value}]}],
    }


async def test_a_whatsapp_that_is_not_delivered_goes_by_email_though_that_is_off(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    from apps.api.whatsapp.webhooks import extract_events, message_ref
    from apps.workers.whatsapp_meta import ingest_whatsapp_event

    meta(monkeypatch, {})
    me = await _make_operator()
    await prove(me)
    async with untenanted_session() as session:
        await warnings.set_switches(
            session, actor(me), me, email_on=False, whatsapp_on=True, ip=None
        )
    wamid = f"wamid.{uuid4().hex}"
    post.whatsapp_result = SendResult(SendStatus.DELIVERED, ref=message_ref(wamid))
    warning = await owe("gemini")
    await sender.deliver_owed()
    address = await email_of(me)
    assert post.to(address) == []

    [lost] = extract_events(status_update("failed", wamid))
    assert await ingest_whatsapp_event({}, {"event": lost.payload()}) == "lost"
    assert len(post.to(address)) == 1
    assert (await deliveries(warning, me))["whatsapp"] == ("failed", 1, "meta_131026")


async def test_meta_reports_arrival_and_what_is_not_a_warning_is_left_alone(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    from apps.api.whatsapp.webhooks import extract_events, message_ref
    from apps.workers.whatsapp_meta import ingest_whatsapp_event

    meta(monkeypatch, {})
    me = await _make_operator()
    await prove(me)
    wamid = f"wamid.{uuid4().hex}"
    post.whatsapp_result = SendResult(SendStatus.DELIVERED, ref=message_ref(wamid))
    await owe("gemini")
    await sender.deliver_owed()
    [read] = extract_events(status_update("read", wamid))
    assert wamid not in json.dumps(read.payload())
    assert await ingest_whatsapp_event({}, {"event": read.payload()}) == "arrived"
    async with untenanted_session() as session:
        assert (await warnings.last_told(session, me))["whatsapp"].state == "arrived"

    [other] = extract_events(status_update("delivered", "wamid.other"))
    assert await ingest_whatsapp_event({}, {"event": other.payload()}) == "not_a_warning"
    [early] = extract_events(status_update("failed", "wamid.other"))
    with pytest.raises(Retry):
        await ingest_whatsapp_event({"job_try": 1}, {"event": early.payload()})
    last = await ingest_whatsapp_event({"job_try": 3}, {"event": early.payload()})
    assert last == "not_a_warning"


async def test_metas_approval_sends_what_was_waiting_at_once(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    from apps.api.whatsapp.webhooks import extract_events

    meta(monkeypatch, {"service_low": "PENDING"})
    await prove(await _make_operator())
    await owe("gemini")
    await sender.deliver_owed()
    assert post.whatsapps == []
    meta(monkeypatch, {})
    update = {"event": "APPROVED", "message_template_name": "whyb_service_balance_v1"}
    change = {"field": "message_template_status_update", "value": update}
    [approved] = extract_events(
        {
            "object": "whatsapp_business_account",
            "entry": [{"id": "200000000000002", "changes": [change]}],
        }
    )
    assert await sender.heard_from_meta(approved) == "own_account_changed"
    assert len(post.whatsapps) == 1
    assert await sender.heard_from_meta(replace(approved, kind="activity")) == "own_account"


async def test_a_way_is_left_alone_after_its_last_try(post: Post) -> None:
    me = await _make_operator()
    warning = await owe("gemini")
    post.email_works = False
    await sender.deliver_owed()
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE outside_service_deliveries SET attempts = :n WHERE warning_id = :w"),
            {"n": sender.MOST_TRIES, "w": warning},
        )
    await age(warning, minutes=600)
    post.emails.clear()
    await sender.deliver_owed()
    assert post.to(await email_of(me)) == []


# --- our WhatsApp at Meta -------------------------------------------------------------


def meta(
    monkeypatch: pytest.MonkeyPatch,
    statuses: dict[str, str | None],
    *,
    number: str = "CONNECTED",
    down: bool = False,
) -> list[str]:
    """A set-up account whose templates are APPROVED unless `statuses` says otherwise."""
    cfg = get_settings()
    monkeypatch.setattr(cfg, "whatsapp_provider", "meta_cloud_api")
    monkeypatch.setattr(cfg, "whatsapp_cloud_access_token", "not-a-real-token")
    monkeypatch.setattr(cfg, "whatsapp_cloud_phone_number_id", "100000000000001")
    monkeypatch.setattr(cfg, "whatsapp_cloud_account_id", "200000000000002")
    asked: list[str] = []
    by_name = {
        warnings.template_name(key): statuses.get(key, "APPROVED") for key in warnings.TEMPLATE_KEYS
    }

    async def phone(**_: Any) -> graph.PhoneInfo:
        asked.append("number")
        if down:
            raise graph.GraphError("phone_info", status=0, meta_code=None)
        return graph.PhoneInfo(None, None, None, None, None, status=number)

    async def find(*, name: str, **_: Any) -> graph.HeldTemplate | None:
        word = by_name[name]
        return graph.HeldTemplate(template_id="1", status=word, parts=None) if word else None

    monkeypatch.setattr(graph, "phone_info", phone)
    monkeypatch.setattr(graph, "find_template", find)
    return asked


@pytest.mark.parametrize(
    ("statuses", "number", "state"),
    [
        ({}, "CONNECTED", "ready"),
        ({}, "PENDING", "number_waiting"),
        ({"service_fine": None}, "CONNECTED", "not_sent"),
        ({"service_fine": "PENDING"}, "CONNECTED", "waiting"),
        ({"admin_code": "REJECTED"}, "CONNECTED", "refused"),
    ],
)
async def test_what_meta_says_becomes_one_state(
    post: Post,
    monkeypatch: pytest.MonkeyPatch,
    statuses: dict[str, str | None],
    number: str,
    state: str,
) -> None:
    meta(monkeypatch, statuses, number=number)
    assert (await warnings.own_whatsapp()).state == state


async def test_metas_answer_is_kept_and_asked_again_on_demand(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    asked = meta(monkeypatch, {})
    first = await warnings.own_whatsapp()
    assert await warnings.own_whatsapp() == first
    assert len(asked) == 1
    await warnings.own_whatsapp(fresh=True)
    assert len(asked) == 2


async def test_meta_not_answering_is_not_ready_and_is_not_kept(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    meta(monkeypatch, {}, down=True)
    own = await warnings.own_whatsapp()
    assert (own.unread, own.state) == (True, "waiting")
    assert not own.can_send("service_low")
    meta(monkeypatch, {})
    assert (await warnings.own_whatsapp()).state == "ready"


async def test_a_kept_answer_that_cannot_be_read_is_asked_again(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    meta(monkeypatch, {})
    await get_redis().set(KEPT, json.dumps({"old": 1}))
    assert (await warnings.own_whatsapp()).state == "ready"


async def test_an_account_not_set_up_names_what_is_missing(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    cfg = get_settings()
    monkeypatch.setattr(cfg, "app_env", "staging")
    own = await warnings.own_whatsapp()
    assert own.state == "not_set_up"
    assert own.missing[0] == "whatsapp_provider"
    monkeypatch.setattr(cfg, "whatsapp_provider", "meta_cloud_api")
    assert "whatsapp_provider" not in (await warnings.own_whatsapp()).missing


async def test_redis_out_still_sends(post: Post, monkeypatch: pytest.MonkeyPatch) -> None:
    class Broken:
        def __getattr__(self, _name: str) -> Any:
            raise ConnectionError("redis gone")

    meta(monkeypatch, {})
    monkeypatch.setattr(warnings, "get_redis", Broken)
    to = Destination(to_e164=NUMBER, opt_in_at=datetime.now(UTC))
    assert (await warnings.send_whatsapp(to, "service_fine", ("a", "b"))).delivered
    post.whatsapp_result = SendResult(SendStatus.REJECTED, reason="template_not_approved")
    assert not (await warnings.send_whatsapp(to, "service_fine", ("a", "b"))).delivered


async def test_no_proof_no_message(post: Post) -> None:
    result = await warnings.send_whatsapp(
        Destination(to_e164=NUMBER, opt_in_at=None), "service_low", ("a",)
    )
    assert result.reason == "recipient_not_opted_in"
    assert post.whatsapps == []


def test_the_code_goes_in_the_body_and_in_the_copy_button() -> None:
    body = _body(WhatsAppMessage(NUMBER, "t", "en", ("123456",), code_button=True))
    assert [part["type"] for part in body["template"]["components"]] == ["body", "button"]
    assert body["template"]["components"][1]["parameters"] == [{"type": "text", "text": "123456"}]
    plain = _body(WhatsAppMessage(NUMBER, "t", "en", ("a",)))
    assert [part["type"] for part in plain["template"]["components"]] == ["body"]


async def test_send_to_meta_submits_only_what_meta_does_not_hold(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    meta(monkeypatch, {"service_low": None, "admin_code": None})
    sent: list[tuple[str, dict[str, Any]]] = []

    async def call(step: str, method: str, path: str, **kw: Any) -> Any:
        sent.append((path, kw["body"]))
        return {"id": "9", "status": "PENDING"}

    monkeypatch.setattr(graph, "_call", call)
    token = await _make_admin()
    async with client() as http:
        answer = await http.post("/v1/ops/warnings/templates", headers=_headers(token))
    assert answer.status_code == 200, answer.text
    assert {path for path, _ in sent} == {"/200000000000002/message_templates"}
    low, code = (body for _, body in sent)
    assert (low["name"], low["category"], low["language"]) == (
        "whyb_service_balance_v1",
        "UTILITY",
        "en",
    )
    assert low["components"][-1]["buttons"][0]["url"].endswith("/admin/balances")
    assert code["category"] == "AUTHENTICATION"


async def test_send_to_meta_is_refused_until_set_up_and_while_meta_is_down(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    token = await _make_admin()
    monkeypatch.setattr(get_settings(), "whatsapp_provider", "meta_cloud_api")
    async with client() as http:
        unset = await http.post("/v1/ops/warnings/templates", headers=_headers(token))
        meta(monkeypatch, {}, down=True)
        down = await http.post("/v1/ops/warnings/templates", headers=_headers(token))
    assert unset.json()["type"].endswith("/own_whatsapp_not_set_up")
    assert down.json()["type"].endswith("/own_whatsapp_unread")


async def test_metas_reason_for_refusing_the_messages_reaches_the_operator(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    meta(monkeypatch, {"admin_code": None, "client_paid": None})
    asked: list[str] = []

    async def call(step: str, *_: Any, **kw: Any) -> Any:
        asked.append(kw["body"]["category"])
        if kw["body"]["category"] == "AUTHENTICATION":
            raise graph.GraphError(step, status=status, meta_code=10, user_message="No access.")
        return {"id": "9", "status": "PENDING"}

    monkeypatch.setattr(graph, "_call", call)
    token = await _make_admin()
    async with client() as http:
        status = 403
        refused = await http.post("/v1/ops/warnings/templates", headers=_headers(token))
        status = 500
        down = await http.post("/v1/ops/warnings/templates", headers=_headers(token))
    assert refused.json()["type"].endswith("/own_whatsapp_templates_refused")
    assert "The code for your number: No access (Meta code 10)." in refused.text
    # The one after the refused one went all the same; Meta being down stops the rest.
    assert asked == ["AUTHENTICATION", "UTILITY", "AUTHENTICATION"]
    assert down.json()["type"].endswith("/own_whatsapp_unread")


# --- the routes -----------------------------------------------------------------------


def client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


async def test_a_normal_admin_sets_their_own_warnings_end_to_end(
    post: Post, caplog: pytest.LogCaptureFixture
) -> None:
    caplog.set_level(logging.DEBUG)
    me = await _make_operator()
    head = _headers(f"dev:admin:{me}")
    mine, number, confirm, test = (
        f"/v1/ops/warnings{tail}" for tail in ("", "/number", "/number/confirm", "/test")
    )
    async with client() as http:
        start = (await http.get(mine, headers=head)).json()
        assert (start["email_on"], start["whatsapp_on"], start["number_masked"]) == (
            True,
            False,
            None,
        )
        on = {"email_on": True, "whatsapp_on": True}
        early = await http.put(mine, headers=head, json=on)
        assert early.json()["type"].endswith("/admin_whatsapp_not_confirmed")

        bad = await http.post(number, headers=head, json={"number": "123"})
        assert bad.json()["type"].endswith("/admin_whatsapp_number")
        added = await http.post(number, headers=head, json={"number": "90000 12345"})
        assert added.status_code == 200, added.text
        assert added.json()["code_waiting"] is True
        assert added.json()["number_masked"] == "+91 ••••• ••345"
        soon = await http.post(number, headers=head, json={"number": "90000 12345"})
        assert soon.json()["type"].endswith("/admin_code_just_sent")

        [sent] = post.whatsapps
        code = sent.variables[0]
        wrong = "000000" if code != "000000" else "111111"
        refused = await http.post(confirm, headers=head, json={"code": wrong})
        assert refused.json()["type"].endswith("/admin_code_wrong")
        done = (await http.post(confirm, headers=head, json={"code": code})).json()
        assert (done["number_confirmed"], done["whatsapp_on"]) == (True, True)
        again = await http.post(confirm, headers=head, json={"code": code})
        assert again.status_code == 200

        tested = await http.post(test, headers=head)
        assert tested.json() == {"email": "sent", "whatsapp": "sent"}
        assert len(post.to(await email_of(me))) == 1
        twice = await http.post(test, headers=head)
        assert twice.json()["type"].endswith("/warning_test_just_sent")

        off = {"email_on": False, "whatsapp_on": False}
        quiet = (await http.put(mine, headers=head, json=off)).json()
        assert (quiet["email_on"], quiet["whatsapp_on"]) == (False, False)
        await get_redis().delete(f"whyb:service-warnings:test:{me}")
        nothing = await http.post(test, headers=head)
        assert nothing.json() == {"email": "off", "whatsapp": "off"}

        gone = (await http.delete(number, headers=head)).json()
        assert (gone["number_masked"], gone["number_confirmed"]) == (None, False)
    assert "9000012345" not in caplog.text
    assert code not in caplog.text
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT row_to_json(a)::text FROM audit_log a "
                "WHERE action = 'admin_warnings.changed' AND object_id = :id"
            ),
            {"id": str(me)},
        )
        written = [str(r[0]) for r in rows.all()]
    assert len(written) == 4
    assert "90000" not in "".join(written)


async def test_a_new_number_is_not_believed_on_the_old_ones_proof(post: Post) -> None:
    me = await _make_operator()
    await prove(me)
    async with client() as http:
        changed = await http.post(
            "/v1/ops/warnings/number",
            headers=_headers(f"dev:admin:{me}"),
            json={"number": "9000054321"},
        )
    assert (changed.json()["number_confirmed"], changed.json()["whatsapp_on"]) == (False, False)


def actor(me: UUID | None) -> Principal:
    return Principal(realm="admin", user_id=me, tenant_id=None, role="operator")


async def test_a_code_is_used_up_after_five_wrong_tries_and_expires(post: Post) -> None:
    me = await _make_operator()
    by = actor(me)
    assert await warnings.confirm_number(by, me, "1", ip=None) == "expired"
    await warnings.start_number(by, me, NUMBER, ip=None)
    for _ in range(warnings.CODE_MAX_ATTEMPTS):
        assert await warnings.confirm_number(by, me, "wrong", ip=None) == "wrong"
    right = post.whatsapps[0].variables[0]
    assert await warnings.confirm_number(by, me, right, ip=None) == "used_up"
    assert warnings.refuse_code("used_up").code == "admin_code_over"
    async with untenanted_session() as session:
        await session.execute(
            text(
                "UPDATE admin_warning_channels SET code_attempts = 0, code_expires_at = :past "
                "WHERE admin_user_id = :id"
            ),
            {"id": me, "past": datetime.now(UTC) - timedelta(minutes=1)},
        )
    assert await warnings.confirm_number(by, me, right, ip=None) == "expired"


async def test_a_code_that_did_not_go_can_be_asked_for_again_at_once(post: Post) -> None:
    me = await _make_operator()
    post.whatsapp_result = SendResult(SendStatus.REJECTED, reason="recipient_unreachable")
    with pytest.raises(ProblemError) as refused:
        await warnings.start_number(actor(me), me, NUMBER, ip=None)
    assert refused.value.code == "admin_code_not_sent"
    post.whatsapp_result = SendResult(SendStatus.DELIVERED)
    assert (await warnings.start_number(actor(me), me, NUMBER, ip=None)).code_waiting


async def test_no_number_is_taken_while_meta_has_not_approved_the_code(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    meta(monkeypatch, {"admin_code": "PENDING"})
    me = await _make_operator()
    head = _headers(f"dev:admin:{me}")
    async with client() as http:
        refused = await http.post("/v1/ops/warnings/number", headers=head, json={"number": NUMBER})
        screen = await http.get("/v1/ops/warnings", headers=head)
    assert refused.json()["type"].endswith("/own_whatsapp_not_ready")
    shown = screen.json()["whatsapp"]
    assert shown["state"] == "waiting"
    assert {m["key"]: m["status"] for m in shown["messages"]}["admin_code"] == "waiting"


async def test_the_test_says_whatsapp_is_waiting_for_meta(
    post: Post, monkeypatch: pytest.MonkeyPatch
) -> None:
    me = await _make_operator()
    await prove(me)
    meta(monkeypatch, {"service_low": "REJECTED", "service_fine": None})
    head = _headers(f"dev:admin:{me}")
    async with client() as http:
        answer = await http.post("/v1/ops/warnings/test", headers=head)
        screen = (await http.get("/v1/ops/warnings", headers=head)).json()
    assert answer.json() == {"email": "sent", "whatsapp": "waiting_for_meta"}
    assert {m["key"]: m["status"] for m in screen["whatsapp"]["messages"]} == {
        "service_low": "refused",
        "service_fine": "not_sent",
        "admin_code": "approved",
        "client_paid": "approved",
        "payment_received": "approved",
        "campaign_round": "approved",
    }
    assert screen["told_by_whatsapp"] == 0


async def test_a_failed_test_says_so(post: Post, monkeypatch: pytest.MonkeyPatch) -> None:
    from apps.api.ops import admin_warning_routes as routes

    class Broken:
        async def set(self, *_: Any, **__: Any) -> None:
            raise ConnectionError("redis gone")

    me = await _make_operator()
    await prove(me)
    post.email_works = False
    post.whatsapp_result = SendResult(SendStatus.TRANSPORT_FAILED, reason="down")
    monkeypatch.setattr(routes, "get_redis", Broken)
    async with client() as http:
        answer = await http.post("/v1/ops/warnings/test", headers=_headers(f"dev:admin:{me}"))
    assert answer.json() == {"email": "failed", "whatsapp": "failed"}
    with pytest.raises(ProblemError):
        routes._me(actor(None))


async def test_a_normal_admin_cannot_submit_templates(post: Post) -> None:
    me = await _make_operator()
    async with client() as http:
        refused = await http.post("/v1/ops/warnings/templates", headers=_headers(f"dev:admin:{me}"))
    assert refused.status_code == 403


async def test_a_revoked_admin_is_told_nothing(post: Post) -> None:
    gone = _id_of(await _make_admin())
    address = await email_of(gone)
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE admin_users SET deactivated_at = now() WHERE id = :id"), {"id": gone}
        )
    async with untenanted_session() as session:
        with pytest.raises(ProblemError):
            await warnings.mine(session, gone)
    await owe("gemini")
    await sender.deliver_owed()
    assert post.to(address) == []


def test_meta_unknown_is_never_shown_as_ready() -> None:
    assert OwnWhatsApp(unread=True).state == "waiting"
