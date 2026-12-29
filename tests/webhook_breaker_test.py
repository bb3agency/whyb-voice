"""The webhook breaker, the test delivery and the delivery-log filters (D-1049, W2.5, W2.6).

- Three days of nothing but failures pauses the endpoint, once, with one notice promised.
- A short or one-off failure, a recent success, or test deliveries never trip it.
- A paused endpoint's deliveries are held, not sent; Resume replays them oldest first,
  and the failures of the streak with them.
- A test delivery is signed, says `"test": true`, is tried once and is marked in the log.
"""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.announcements import service as announcements
from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.integrations import breaker, events, service
from apps.api.integrations.routes import list_deliveries
from apps.api.reliability.service import enqueue_outbox
from apps.workers import outbound_webhooks, webhooks_breaker
from apps.workers.outbound_webhooks import deliver_outbound_webhook
from sqlalchemy import text
from tests.api_security_test import _make_tenant


async def _endpoint(tenant_id: uuid.UUID, *, kind: str = "webhook") -> uuid.UUID:
    endpoint_id = uuid7()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO outbound_webhooks (id, tenant_id, kind, url, secret_ref, events, "
                "active, created_at, updated_at) VALUES (:id, :tid, :kind, "
                "'https://crm.example/hook', 'whsec_x', ARRAY['lead.created'], true, now(), now())"
            ),
            {"id": endpoint_id, "tid": tenant_id, "kind": kind},
        )
    return endpoint_id


async def _delivery(
    tenant_id: uuid.UUID,
    endpoint_id: uuid.UUID,
    *,
    status: str,
    hours_ago: float,
    last_hours_ago: float | None = None,
    test: bool = False,
    body: bool = True,
) -> uuid.UUID:
    """One recorded delivery with its outbox body, `hours_ago` old."""
    delivery_id = uuid7()
    first = datetime.now(UTC) - timedelta(hours=hours_ago)
    last = datetime.now(UTC) - timedelta(
        hours=hours_ago if last_hours_ago is None else last_hours_ago
    )
    async with tenant_session(tenant_id) as session:
        message_id = await enqueue_outbox(
            session,
            job=service.OUTBOUND_WEBHOOK_JOB,
            payload={
                "tenant_id": str(tenant_id),
                "endpoint_id": str(endpoint_id),
                "event": "lead.created",
                "data": {"lead_id": str(uuid7())},
                "delivery_id": str(delivery_id),
            }
            if body
            else {},
        )
        await session.execute(
            text(
                "INSERT INTO webhook_deliveries (id, direction, event_type, status, attempts, "
                "endpoint_id, outbox_message_id, is_test, first_at, last_at, created_at) "
                "VALUES (:id, 'out', 'lead.created', :status, 8, :eid, :mid, :test, :first, "
                ":last, :first)"
            ),
            {
                "id": delivery_id,
                "status": status,
                "eid": endpoint_id,
                "mid": message_id,
                "test": test,
                "first": first,
                "last": last,
            },
        )
    return delivery_id


async def _endpoint_state(tenant_id: uuid.UUID, endpoint_id: uuid.UUID) -> tuple[Any, Any]:
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text("SELECT paused_at, failing_since FROM outbound_webhooks WHERE id = :id"),
                {"id": endpoint_id},
            )
        ).one()
    return row[0], row[1]


async def _notices(endpoint_id: uuid.UUID) -> int:
    async with untenanted_session() as session:
        return int(
            (
                await session.execute(
                    text(
                        "SELECT count(*) FROM outbox_messages WHERE job = :job "
                        "AND payload->>'endpoint_id' = :eid"
                    ),
                    {"job": breaker.PAUSED_NOTICE_JOB, "eid": str(endpoint_id)},
                )
            ).scalar()
            or 0
        )


async def _pause(tenant_id: uuid.UUID) -> list[breaker.Paused]:
    async with tenant_session(tenant_id) as session:
        return await breaker.pause_tripped(session, tenant_id=tenant_id)


async def test_three_days_of_failures_pause_the_endpoint_once_with_one_notice() -> None:
    tenant_id, _, _ = await _make_tenant()
    endpoint_id = await _endpoint(tenant_id)
    await _delivery(tenant_id, endpoint_id, status="delivered", hours_ago=100)
    first = await _delivery(tenant_id, endpoint_id, status="failed", hours_ago=80)
    await _delivery(tenant_id, endpoint_id, status="retrying", hours_ago=30, last_hours_ago=1)

    (paused,) = await _pause(tenant_id)
    assert await _pause(tenant_id) == []  # a second sweep pauses nothing twice

    paused_at, since = await _endpoint_state(tenant_id, endpoint_id)
    assert paused_at is not None
    async with untenanted_session() as session:
        first_at = (
            await session.execute(
                text("SELECT first_at FROM webhook_deliveries WHERE id = :id"), {"id": first}
            )
        ).scalar()
    assert since == first_at == paused.failing_since
    assert await _notices(endpoint_id) == 1


@pytest.mark.parametrize(
    "shape",
    [
        # A success inside the window: the endpoint works.
        [("failed", 80, None), ("delivered", 10, None)],
        # One failure, however old: not a streak.
        [("failed", 90, None)],
        # Failures that began two days ago: not three days yet.
        [("failed", 48, None), ("failed", 2, None)],
        # Old failures, quiet since: nothing has failed in the last day.
        [("failed", 100, None), ("failed", 80, None)],
    ],
)
async def test_a_short_or_stale_streak_does_not_pause(
    shape: list[tuple[str, float, float | None]],
) -> None:
    tenant_id, _, _ = await _make_tenant()
    endpoint_id = await _endpoint(tenant_id)
    for status, hours, last in shape:
        await _delivery(tenant_id, endpoint_id, status=status, hours_ago=hours, last_hours_ago=last)
    assert await _pause(tenant_id) == []


async def test_test_deliveries_never_count_toward_the_streak() -> None:
    tenant_id, _, _ = await _make_tenant()
    endpoint_id = await _endpoint(tenant_id)
    await _delivery(tenant_id, endpoint_id, status="failed", hours_ago=80, test=True)
    await _delivery(tenant_id, endpoint_id, status="failed", hours_ago=2, test=True)
    assert await _pause(tenant_id) == []


async def test_a_paused_endpoint_holds_and_resume_replays_oldest_first(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await _make_tenant()
    endpoint_id = await _endpoint(tenant_id)
    streak = await _delivery(tenant_id, endpoint_id, status="failed", hours_ago=80)
    await _delivery(tenant_id, endpoint_id, status="failed", hours_ago=20, last_hours_ago=1)
    await _pause(tenant_id)

    posted: list[str] = []

    async def fake_deliver(**kwargs: Any) -> service.DeliveryResult:
        posted.append(kwargs["envelope"]["id"])
        return service.DeliveryResult(delivered=True, status_code=200)

    monkeypatch.setattr(service, "deliver", fake_deliver)
    held = uuid7()
    async with tenant_session(tenant_id) as session:
        message_id = await enqueue_outbox(
            session,
            job=service.OUTBOUND_WEBHOOK_JOB,
            payload={
                "tenant_id": str(tenant_id),
                "endpoint_id": str(endpoint_id),
                "event": "lead.created",
                "data": {"lead_id": str(uuid7())},
                "delivery_id": str(held),
            },
        )
    outcome = await deliver_outbound_webhook(
        {"job_try": 1, "job_id": f"{service.OUTBOUND_WEBHOOK_JOB}:{message_id}"},
        {
            "tenant_id": str(tenant_id),
            "endpoint_id": str(endpoint_id),
            "event": "lead.created",
            "data": {"lead_id": str(uuid7())},
            "delivery_id": str(held),
        },
    )
    assert outcome == "held"
    assert posted == []

    async with tenant_session(tenant_id) as session:
        result = await breaker.resume_endpoint(session, endpoint_id=endpoint_id)
    assert result == breaker.Resumed(resumed=True, replayed=3)
    async with tenant_session(tenant_id) as session:
        again = await breaker.resume_endpoint(session, endpoint_id=endpoint_id)
    assert again == breaker.Resumed(resumed=False, replayed=0)
    assert await _endpoint_state(tenant_id, endpoint_id) == (None, None)
    # The hourly sweep running before the first of them is tried again.
    assert await _pause(tenant_id) == []
    assert await _notices(endpoint_id) == 1

    async with untenanted_session() as session:
        order = [
            uuid.UUID(str(r[0]))
            for r in (
                await session.execute(
                    text(
                        "SELECT id FROM webhook_deliveries WHERE endpoint_id = :eid "
                        "AND status = 'retrying' ORDER BY next_attempt_at"
                    ),
                    {"eid": endpoint_id},
                )
            ).all()
        ]
    assert order[0] == streak and order[-1] == held


async def _status(delivery_id: uuid.UUID) -> tuple[str, bool, str | None]:
    async with untenanted_session() as session:
        row = (
            await session.execute(
                text(
                    "SELECT status, next_attempt_at <= now(), reason FROM webhook_deliveries "
                    "WHERE id = :id"
                ),
                {"id": delivery_id},
            )
        ).one()
    return str(row[0]), bool(row[1]), row[2]


async def test_resume_pressed_as_a_delivery_is_put_aside_does_not_leave_it_behind(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The worker had read "paused"; Resume then let go everything held. This one came after."""
    tenant_id, _, _ = await _make_tenant()
    endpoint_id = await _endpoint(tenant_id)
    await _delivery(tenant_id, endpoint_id, status="failed", hours_ago=80)
    await _delivery(tenant_id, endpoint_id, status="failed", hours_ago=20, last_hours_ago=1)
    await _pause(tenant_id)
    asked = breaker.still_paused

    async def _resumed_first(session: Any, *, endpoint_id: uuid.UUID) -> bool:
        async with tenant_session(tenant_id) as other:
            await breaker.resume_endpoint(other, endpoint_id=endpoint_id)
        return await asked(session, endpoint_id=endpoint_id)

    monkeypatch.setattr(outbound_webhooks, "still_paused", _resumed_first)
    late = uuid7()
    payload = {
        "tenant_id": str(tenant_id),
        "endpoint_id": str(endpoint_id),
        "event": "lead.created",
        "data": {"lead_id": str(uuid7())},
        "delivery_id": str(late),
    }
    await deliver_outbound_webhook({"job_try": 1}, payload)
    assert await _status(late) == ("retrying", True, None)


async def test_resume_waits_for_a_delivery_being_put_aside_and_lets_it_go_too() -> None:
    tenant_id, _, _ = await _make_tenant()
    endpoint_id = await _endpoint(tenant_id)
    await _delivery(tenant_id, endpoint_id, status="failed", hours_ago=80)
    await _delivery(tenant_id, endpoint_id, status="failed", hours_ago=20, last_hours_ago=1)
    await _pause(tenant_id)
    held = uuid7()

    async def _resume() -> breaker.Resumed:
        async with tenant_session(tenant_id) as session:
            return await breaker.resume_endpoint(session, endpoint_id=endpoint_id)

    async with tenant_session(tenant_id) as session:
        assert await breaker.still_paused(session, endpoint_id=endpoint_id)
        pressed = asyncio.create_task(_resume())
        await asyncio.sleep(0.3)
        assert not pressed.done()
        await service.record_delivery(
            session,
            delivery_id=held,
            endpoint_id=endpoint_id,
            event="lead.created",
            status=breaker.HELD,
            attempts=0,
            status_code=None,
        )
    assert (await pressed).replayed == 3
    assert (await _status(held))[0] == "retrying"


async def test_resume_refuses_a_deactivated_endpoint() -> None:
    tenant_id, _, _ = await _make_tenant()
    endpoint_id = await _endpoint(tenant_id)
    async with tenant_session(tenant_id) as session:
        await service.deactivate_endpoint(session, endpoint_id=endpoint_id)
    with pytest.raises(ProblemError) as refused:
        async with tenant_session(tenant_id) as session:
            await breaker.resume_endpoint(session, endpoint_id=endpoint_id)
    assert refused.value.code == "endpoint_inactive"


def test_the_notice_names_the_host_never_the_address() -> None:
    words = breaker.destination_words("webhook", "https://crm.example/in?key=SECRET")
    email = webhooks_breaker.compose(
        business="Ravi Motors",
        destination=words,
        since=datetime(2026, 11, 6, 18, 30, tzinfo=UTC),
        slug="ravi",
    )
    assert "crm.example" in email.subject
    assert "SECRET" not in email.subject + email.text + email.html
    assert "since 7 Nov 2026" in email.text, "the IST day"
    assert "Resume" in email.text and "/c/ravi/integrations" in email.text
    assert breaker.destination_words("google_sheets", None) == "your Google Sheet"
    # A business can have one for each campaign (D-1178), so the notice says which.
    named = breaker.destination_words("google_sheets", None, {"spreadsheet_name": "Diwali calls"})
    assert named == "your Google Sheet “Diwali calls”"


class _Mail:
    name = "recorded"

    def __init__(self) -> None:
        self.sent: list[dict[str, Any]] = []

    def send(self, **kwargs: Any) -> bool:
        self.sent.append(kwargs)
        return True


async def _told_in_app(tenant_id: uuid.UUID) -> list[tuple[str, str]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT message, link_url FROM platform_announcements WHERE target_tenant_id = :t"
            ),
            {"t": tenant_id},
        )
        return [(str(r[0]), str(r[1])) for r in rows]


@pytest.mark.parametrize("sheet", [None, "Diwali calls", "D" * 200])
async def test_the_owner_of_a_paused_destination_is_told_by_the_job_it_queued(
    monkeypatch: pytest.MonkeyPatch, sheet: str | None
) -> None:
    """The longest name a spreadsheet may have (200) must not cost the owner the notice."""
    tenant_id, slug, _ = await _make_tenant()
    endpoint_id = await _endpoint(tenant_id, kind="google_sheets" if sheet else "webhook")
    if sheet:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(
                    "UPDATE outbound_webhooks SET mapping = "
                    "jsonb_build_object('spreadsheet_name', CAST(:name AS text)) WHERE id = :id"
                ),
                {"name": sheet, "id": endpoint_id},
            )
    await _delivery(tenant_id, endpoint_id, status="failed", hours_ago=80)
    await _delivery(tenant_id, endpoint_id, status="failed", hours_ago=2)
    await _pause(tenant_id)
    async with untenanted_session() as session:
        payload = await session.scalar(
            text(
                "SELECT payload FROM outbox_messages "
                "WHERE payload->>'endpoint_id' = :e AND job = :j"
            ),
            {"e": str(endpoint_id), "j": breaker.PAUSED_NOTICE_JOB},
        )
    mail = _Mail()
    monkeypatch.setattr(webhooks_breaker, "get_transport", lambda _purpose=None: mail)

    assert await webhooks_breaker.notify_endpoint_paused({"job_try": 1}, payload) == "sent"
    assert mail.sent and f"/c/{slug}/integrations" in mail.sent[0]["body"]
    ((message, link),) = await _told_in_app(tenant_id)
    assert link == "/integrations", "the dashboard puts the account in front"
    assert message.endswith(". Nothing is lost: resume it on Integrations.")
    assert (sheet or "crm.example")[:100] in message

    # A second try of the email posts no second notice, and one resumed meanwhile says nothing.
    await webhooks_breaker.notify_endpoint_paused({"job_try": 2}, payload)
    assert len(await _told_in_app(tenant_id)) == 1
    async with tenant_session(tenant_id) as session:
        await breaker.resume_endpoint(session, endpoint_id=endpoint_id)
    mail.sent.clear()
    assert await webhooks_breaker.notify_endpoint_paused({"job_try": 1}, payload) == "not_paused"
    assert mail.sent == [] and len(await _told_in_app(tenant_id)) == 1


@pytest.mark.parametrize("done", ["resumed", "removed"])
async def test_the_bell_stops_saying_paused_once_it_is_resumed_or_removed(
    monkeypatch: pytest.MonkeyPatch, done: str
) -> None:
    tenant_id, _slug, _ = await _make_tenant()
    twin, endpoint_id = await _endpoint(tenant_id), await _endpoint(tenant_id)
    monkeypatch.setattr(webhooks_breaker, "get_transport", lambda _purpose=None: _Mail())
    for each in (twin, endpoint_id):
        await _delivery(tenant_id, each, status="failed", hours_ago=80)
        await _delivery(tenant_id, each, status="failed", hours_ago=2)
    await _pause(tenant_id)
    for each in (twin, endpoint_id):
        await webhooks_breaker.notify_endpoint_paused(
            {"job_try": 1}, {"tenant_id": str(tenant_id), "endpoint_id": str(each)}
        )

    async def _shown() -> int:
        async with tenant_session(tenant_id) as session:
            return len(await announcements.active_for(session, tenant_id=tenant_id, limit=10))

    async def _over(each: uuid.UUID) -> None:
        async with tenant_session(tenant_id) as session:
            if done == "resumed":
                await breaker.resume_endpoint(session, endpoint_id=each)
            else:
                await service.deactivate_endpoint(session, endpoint_id=each)

    before = await _shown()
    await _over(twin)
    assert await _shown() == before, "the other one, at the same address, is still paused"
    await _over(endpoint_id)
    assert await _shown() == before - 2


async def test_a_test_delivery_is_signed_marked_and_tried_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await _make_tenant()
    endpoint_id = await _endpoint(tenant_id)
    async with tenant_session(tenant_id) as session:
        delivery_id, event = await events.queue_test_delivery(
            session, tenant_id=tenant_id, endpoint_id=endpoint_id, event=None
        )
        payload = (
            await session.execute(
                text("SELECT payload FROM outbox_messages WHERE payload->>'delivery_id' = :d"),
                {"d": str(delivery_id)},
            )
        ).scalar_one()
    assert event == "lead.created" and payload["test"] is True

    sent: list[dict[str, Any]] = []

    async def failing(**kwargs: Any) -> service.DeliveryResult:
        sent.append(kwargs["envelope"])
        return service.DeliveryResult(delivered=False, status_code=503, error="HTTP 503")

    monkeypatch.setattr(service, "deliver", failing)
    outcome = await deliver_outbound_webhook({"job_try": 1}, dict(payload))
    assert outcome == "test failed"
    (envelope,) = sent
    assert envelope["test"] is True and envelope["event"] == "lead.created"
    assert envelope["data"]["name"] == "Test Person"

    async with tenant_session(tenant_id) as session:
        rows = await list_deliveries(
            session, limit=50, _=None, endpoint_id=endpoint_id, status=None, event=None
        )
        failed = await list_deliveries(
            session, limit=50, _=None, endpoint_id=None, status="failed", event=None
        )
        none = await list_deliveries(
            session, limit=50, _=None, endpoint_id=None, status=None, event="dnc.added"
        )
    (row,) = rows
    # Failed, but no retry and no "Send again": a test is pressed again, not resent.
    assert (row.status, row.is_test, row.resendable, row.next_attempt_at) == (
        "failed",
        True,
        False,
        None,
    )
    assert [r.id for r in failed] == [delivery_id]
    assert none == []


async def test_a_test_goes_to_a_webhook_only() -> None:
    tenant_id, _, _ = await _make_tenant()
    endpoint_id = await _endpoint(tenant_id, kind="google_sheets")
    with pytest.raises(ProblemError) as refused:
        async with tenant_session(tenant_id) as session:
            await events.queue_test_delivery(
                session, tenant_id=tenant_id, endpoint_id=endpoint_id, event="lead.created"
            )
    assert refused.value.code == "endpoint_test_webhook_only"
