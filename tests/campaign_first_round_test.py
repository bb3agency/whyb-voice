"""Everyone on a campaign is called once before anybody is tried again, and its owner is told when
that is done, by email, on the bell and on WhatsApp (D-1315)."""

from __future__ import annotations

import json
import uuid
from collections.abc import Sequence
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from apps.api.campaigns import service
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.notifications import campaign_round, preferences
from apps.api.ops.admin_warnings import templates
from apps.workers import campaign_dispatch, notifications
from apps.workers import campaign_round as worker
from apps.workers.campaign_dispatch import dispatch_campaign_tick
from apps.workers.whatsapp import Destination, SendResult, SendStatus
from arq import Retry
from sqlalchemy import text
from tests.campaigns_test import _quiesce, _ready_campaign

PHONES = ("9876580001", "9876580002", "9876580003")
MOBILE = "+919848012345"


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> None:
    """11:00 IST: this file is not about the calling hours."""
    fixed = datetime(2026, 8, 11, 11, 0, tzinfo=UTC)
    monkeypatch.setattr("apps.api.compliance.service.ist_now", lambda: fixed)
    monkeypatch.setattr(campaign_dispatch, "_outbound_pool", lambda: 10_000)


class _Mail:
    accepts = True

    def __init__(self) -> None:
        self.mails: list[dict[str, str]] = []

    def send(self, **mail: str) -> bool:
        self.mails.append(mail)
        return self.accepts


@pytest.fixture
def mail(monkeypatch: pytest.MonkeyPatch) -> _Mail:
    box = _Mail()
    monkeypatch.setattr(notifications, "get_transport", lambda _purpose: box)
    return box


async def _started(*, concurrency: int = 3) -> tuple[uuid.UUID, uuid.UUID]:
    tenant_id, _agent, campaign_id = await _ready_campaign(phones=PHONES, concurrency=concurrency)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET billing_email = :e"),
            {"e": f"{tenant_id.hex[:8]}@example.com"},
        )
        await service.launch_campaign(session, tenant_id=tenant_id, campaign_id=campaign_id)
    await _quiesce(campaign_id)
    return tenant_id, campaign_id


async def _set(tenant_id: uuid.UUID, campaign_id: uuid.UUID, phone: str, to: str) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(f"UPDATE campaign_contacts SET {to} WHERE campaign_id = :c AND phone_e164 = :p"),
            {"c": campaign_id, "p": f"+91{phone}"},
        )


async def _promises(tenant_id: uuid.UUID, job: str) -> list[dict[str, Any]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :j AND payload->>'tenant_id' = :t "
                "ORDER BY created_at"
            ),
            {"j": job, "t": str(tenant_id)},
        )
    return [r if isinstance(r, dict) else json.loads(r) for r in rows.scalars()]


async def _rounds(tenant_id: uuid.UUID) -> list[dict[str, Any]]:
    return await _promises(tenant_id, campaign_round.JOB)


async def test_nobody_is_tried_twice_while_somebody_was_never_called() -> None:
    tenant_id, campaign_id = await _started(concurrency=1)
    first = PHONES[0]
    # Added first and due again already, so by age alone the second try would go out next.
    await _set(tenant_id, campaign_id, first, "attempts = 1, created_at = now() - interval '1 day'")
    await dispatch_campaign_tick({})
    async with tenant_session(tenant_id) as session:
        ringing = (
            (
                await session.execute(
                    text(
                        "SELECT phone_e164 FROM campaign_contacts WHERE campaign_id = :c "
                        "AND status = 'dialing'"
                    ),
                    {"c": campaign_id},
                )
            )
            .scalars()
            .all()
        )
    assert len(ringing) == 1 and f"+91{first}" not in ringing
    assert await _rounds(tenant_id) == []


async def test_the_owner_is_told_once_when_the_last_first_call_has_ended() -> None:
    tenant_id, campaign_id = await _started()
    await dispatch_campaign_tick({})
    assert await _rounds(tenant_id) == [], "three first calls are still ringing"

    again = "status = 'pending', next_attempt_at = now() + interval '1 hour'"
    await _set(tenant_id, campaign_id, PHONES[0], "status = 'connected'")
    await _set(tenant_id, campaign_id, PHONES[1], again)
    await dispatch_campaign_tick({})
    assert await _rounds(tenant_id) == []
    await _set(tenant_id, campaign_id, PHONES[2], again)
    for _ in range(2):
        await dispatch_campaign_tick({})
    (told,) = await _rounds(tenant_id)
    assert told["over"] is False and told["campaign_id"] == str(campaign_id)
    async with tenant_session(tenant_id) as session:
        progress = await service.campaign_progress(session, campaign_id)
    assert progress["status"] == "running" and progress["retries_waiting"] == 2
    assert progress["first_round_at"].isoformat() == told["at"]

    # The rest are reached: the finished email says it, and the round is not told again.
    for phone in PHONES[1:]:
        await _set(tenant_id, campaign_id, phone, "status = 'connected'")
    await dispatch_campaign_tick({})
    assert len(await _rounds(tenant_id)) == 1
    assert len(await _promises(tenant_id, "notify_campaign_finished")) == 1


async def test_nothing_is_said_between_two_calls_while_somebody_was_never_called() -> None:
    """The first call is over and the next one waits for a line: nobody is on a call, and two
    people have never been tried, so nothing is written on them that says why they wait."""
    tenant_id, campaign_id = await _started(concurrency=1)
    await dispatch_campaign_tick({})
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaign_contacts SET status = 'connected' WHERE status = 'dialing'")
        )
        assert await campaign_round.mark(session, campaign_id=campaign_id) is None
        untold = await session.scalar(
            text("SELECT first_round_at IS NULL FROM campaigns WHERE id = :c"), {"c": campaign_id}
        )
    assert untold


async def test_somebody_held_as_called_lately_does_not_hold_the_news_for_a_week() -> None:
    tenant_id, campaign_id = await _started()
    await dispatch_campaign_tick({})
    await _set(tenant_id, campaign_id, PHONES[0], "status = 'connected'")
    await _set(
        tenant_id,
        campaign_id,
        PHONES[1],
        "status = 'pending', next_attempt_at = now() + interval '1 hour'",
    )
    await _set(
        tenant_id,
        campaign_id,
        PHONES[2],
        "status = 'pending', attempts = 0, waiting_rule = 'recently_called', "
        "next_attempt_at = now() + interval '6 days'",
    )
    await dispatch_campaign_tick({})
    (told,) = await _rounds(tenant_id)
    assert told["over"] is False
    async with tenant_session(tenant_id) as session:
        read = await worker._read(session, campaign_id)
    assert read is not None and (read.round.again, read.round.held) == (1, 1)
    assert campaign_round.lines(read.name, read.round)[1:] == [
        "1 person did not answer. We are calling them again, up to 3 calls each.",
        "1 person was called lately, so we call them later.",
    ]


async def test_a_campaign_that_ends_with_its_first_round_is_told_once_by_email(
    mail: _Mail, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, campaign_id = await _started()
    await dispatch_campaign_tick({})
    for phone in PHONES:
        await _set(tenant_id, campaign_id, phone, "status = 'connected'")
    await dispatch_campaign_tick({})
    (told,) = await _rounds(tenant_id)
    assert told["over"] is True
    assert len(await _promises(tenant_id, "notify_campaign_finished")) == 1
    monkeypatch.setattr(get_settings(), "whatsapp_enabled", True)
    assert await worker.notify_campaign_first_round({"job_try": 1}, told) == "finished_says_it"
    assert mail.mails == []
    assert len(await _promises(tenant_id, campaign_round.WHATSAPP_JOB)) == 1


async def test_a_repeating_campaign_whose_run_ends_with_its_first_calls_is_told_once(
    mail: _Mail,
) -> None:
    tenant_id, campaign_id = await _started()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE campaigns SET schedule = jsonb_build_object('kind', 'recurring', "
                "'start_at', to_jsonb(now() + interval '7 days')) WHERE id = :c"
            ),
            {"c": campaign_id},
        )
    await dispatch_campaign_tick({})
    for phone in PHONES:
        await _set(tenant_id, campaign_id, phone, "status = 'connected'")
    async with tenant_session(tenant_id) as session:
        for _ in range(2):
            await campaign_dispatch._settle_finished_campaign(
                session, tenant_id=tenant_id, campaign_id=campaign_id
            )
        progress = await service.campaign_progress(session, campaign_id)
    assert progress["status"] == "scheduled"
    (told,) = await _rounds(tenant_id)
    assert told["over"] is False
    assert await _promises(tenant_id, "notify_campaign_finished") == []
    assert await worker.notify_campaign_first_round({"job_try": 1}, told) == "sent"
    [sent] = mail.mails
    assert "We are calling them again" not in str(sent) and "Nobody is left to call again." in str(
        sent
    )


async def test_starting_again_tells_of_a_new_round_only_for_people_never_called() -> None:
    tenant_id, campaign_id = await _started()
    await dispatch_campaign_tick({})
    for phone in PHONES:
        await _set(tenant_id, campaign_id, phone, "status = 'connected'")
    await dispatch_campaign_tick({})

    async def start() -> datetime | None:
        async with tenant_session(tenant_id) as session:
            await service.launch_campaign(session, tenant_id=tenant_id, campaign_id=campaign_id)
            return (await service.campaign_progress(session, campaign_id))["first_round_at"]

    await _set(tenant_id, campaign_id, PHONES[0], "status = 'pending', attempts = 1")
    assert await start() is not None
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET status = 'completed' WHERE id = :c"), {"c": campaign_id}
        )
    await _set(tenant_id, campaign_id, PHONES[0], "attempts = 0")
    assert await start() is None


async def _owner_chose(
    tenant_id: uuid.UUID, *, off: Sequence[str] = (), quiet: bool = False
) -> None:
    user = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text("INSERT INTO users (id, email) VALUES (:u, :e)"),
            {"u": user, "e": f"{user}@example.com"},
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role) "
                "VALUES (gen_random_uuid(), :t, :u, 'owner')"
            ),
            {"t": tenant_id, "u": user},
        )
        await session.execute(
            text(
                "INSERT INTO notification_preferences (id, tenant_id, user_id, quiet_enabled, off) "
                "VALUES (gen_random_uuid(), :t, :u, :q, CAST(:off AS jsonb))"
            ),
            {"t": tenant_id, "u": user, "q": quiet, "off": json.dumps(list(off))},
        )


async def _told(tenant_id: uuid.UUID, campaign_id: uuid.UUID, at: datetime) -> dict[str, Any]:
    return {
        "tenant_id": str(tenant_id),
        "campaign_id": str(campaign_id),
        "at": at.isoformat(),
        "over": False,
    }


async def test_the_email_says_what_came_of_it_and_that_the_calls_go_on(
    mail: _Mail, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, campaign_id = await _started()
    await _set(tenant_id, campaign_id, PHONES[0], "attempts = 1")
    payload = await _told(tenant_id, campaign_id, datetime.now(UTC))
    for _ in range(2):
        assert await worker.notify_campaign_first_round({"job_try": 1}, payload) == "sent"
    body = mail.mails[0]["body"]
    assert mail.mails[0]["subject"] == "Everyone on your campaign has been called once"
    assert "1 person did not answer. We are calling them again, up to 3 calls each." in body
    for words in ("people called", "answered", "call-backs", "Calls made: 0", "To call again: 1"):
        assert words in body
    assert "+91" not in body
    async with tenant_session(tenant_id) as session:
        bell = await session.execute(
            text("SELECT title FROM notification_deliveries WHERE channel = 'bell'")
        )
        assert len(bell.scalars().all()) == 1

    # One the mail server refuses is tried again, then said to us.
    mail.accepts = False
    alarms: list[str] = []
    monkeypatch.setattr(worker, "alert", lambda _stage, code, **_kw: alarms.append(code))
    with pytest.raises(Retry):
        await worker.notify_campaign_first_round({"job_try": 1}, payload)
    await worker.notify_campaign_first_round({"job_try": worker.WORKER_MAX_TRIES}, payload)
    assert alarms == ["campaign_round_undelivered"]


async def test_nothing_is_sent_for_a_campaign_or_an_address_that_is_gone(mail: _Mail) -> None:
    tenant_id, campaign_id = await _started()
    at = datetime.now(UTC)
    gone = await _told(tenant_id, uuid.uuid4(), at)
    assert await worker.notify_campaign_first_round({"job_try": 1}, gone) == "campaign_missing"
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE organizations SET billing_email = NULL"))
    here = await _told(tenant_id, campaign_id, at)
    assert await worker.notify_campaign_first_round({"job_try": 1}, here) == "no_recipient"
    await _owner_chose(tenant_id, off=["campaign_first_round:email"])
    later = await _told(tenant_id, campaign_id, at + timedelta(minutes=1))
    assert await worker.notify_campaign_first_round({"job_try": 1}, later) == "email_off"
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET status = 'churned', closed_at = now()")
        )
    assert await worker.notify_campaign_first_round({"job_try": 1}, later) == "account_closed"
    assert await worker.send_campaign_round_whatsapp({"job_try": 1}, later) == "account_closed"
    assert mail.mails == []


@pytest.mark.parametrize("opted_in", [True, False])
async def test_whatsapp_goes_to_an_owner_who_agreed(
    opted_in: bool, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, campaign_id = await _started()
    sent: list[tuple[str, tuple[str, ...]]] = []
    answer = SendResult(SendStatus.DELIVERED)

    async def send(_to: Destination, key: str, values: tuple[str, ...]) -> SendResult:
        sent.append((key, values))
        return answer

    async def where(_session: Any, _tenant_id: uuid.UUID) -> Destination:
        return Destination(to_e164=MOBILE, opt_in_at=datetime.now(UTC) if opted_in else None)

    monkeypatch.setattr(worker, "send_whatsapp", send)
    monkeypatch.setattr(worker, "resolve_destination", where)
    payload = {"tenant_id": str(tenant_id), "campaign_id": str(campaign_id)}
    said = await worker.send_campaign_round_whatsapp({"job_try": 1}, payload)
    if not opted_in:
        assert (said, sent) == ("no_opt_in", [])
        return
    assert said == "sent"
    ((key, values),) = sent
    assert key == "campaign_round"
    assert templates()["campaign_round"]["body"].count("{{") == len(values) == 6
    assert "+91" not in " ".join(values)

    answer = SendResult(SendStatus.TRANSPORT_FAILED, reason="timeout")
    with pytest.raises(Retry):
        await worker.send_campaign_round_whatsapp({"job_try": 1}, payload)
    last = {"job_try": worker.WORKER_MAX_TRIES}
    assert await worker.send_campaign_round_whatsapp(last, payload) == "timeout"
    missing = {**payload, "campaign_id": str(uuid.uuid4())}
    assert await worker.send_campaign_round_whatsapp({"job_try": 1}, missing) == "campaign_missing"


async def test_quiet_hours_hold_the_whatsapp_and_send_it_after() -> None:
    tenant_id, campaign_id = await _started()
    day = date(2026, 11, 20)
    night = datetime(day.year, day.month, day.day, 23, tzinfo=preferences.IST)
    morning = night + timedelta(hours=9, minutes=1)
    await _owner_chose(tenant_id, quiet=True)
    async with tenant_session(tenant_id) as session:
        held = await preferences.gate(
            session,
            tenant_id=tenant_id,
            kind=campaign_round.KIND,
            channel="whatsapp",
            dedupe_key="night",
            title="Everyone called once",
            ref={"campaign_id": str(campaign_id), "at": night.isoformat()},
            now=night,
        )
    assert held == "held"
    assert await notifications.release_one(tenant_id, now=morning) == "released"
    (owed,) = await _promises(tenant_id, campaign_round.WHATSAPP_JOB)
    assert owed["campaign_id"] == str(campaign_id)
