"""The business hears that somebody cancelled on a call, the ways it hears of a booking (D-1370)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.appointments import service
from apps.api.appointments import settings as own
from apps.api.crm import attention
from apps.api.db.session import tenant_session
from apps.api.notifications import preferences
from apps.api.notifications.service import feed
from apps.api.team_alerts import service as team
from apps.workers import notifications, pipeline, push_alerts
from apps.workers import team_alerts as worker
from sqlalchemy import text
from tests.appointments_calls_test import _says
from tests.appointments_support import book, soon
from tests.hot_lead_channels_test import CALLER_TEST_E164, _hot_lead
from tests.team_alerts_test import _alert_payloads, _owner_payloads


class _Mail:
    name = "test"

    def __init__(self) -> None:
        self.sent: list[tuple[str, str]] = []

    def send(self, *, to: str, subject: str, body: str, **_: Any) -> bool:
        del to
        self.sent.append((subject, body))
        return True


@pytest.fixture
def mail(monkeypatch: pytest.MonkeyPatch) -> _Mail:
    box = _Mail()
    for module in (notifications, worker):
        monkeypatch.setattr(module, "get_transport", lambda _purpose=None: box)
    return box


class _Caller:
    """Somebody with two bookings minutes apart, on a call with the agent."""

    def __init__(self, tenant_id: UUID, agent_id: UUID, call_id: UUID, lead_id: UUID) -> None:
        self.tenant_id, self.agent_id = tenant_id, agent_id
        self.call_id, self.lead_id = call_id, lead_id
        self.rows: list[service.Row] = []

    async def cancels(self, which: str) -> None:
        said = await _says(
            self.tenant_id,
            self.agent_id,
            CALLER_TEST_E164,
            self.call_id,
            answer="cancel",
            which=which,
        )
        assert said.status == "cancelled"

    async def is_written_up(self) -> str:
        """What the pipeline does last, of a call with no outcome of the business's own."""
        return await pipeline._maybe_notify_hot_lead(
            self.tenant_id,
            self.agent_id,
            self.lead_id,
            self.call_id,
            None,
            connected=True,
            data={},
            labels={},
        )


async def _caller() -> _Caller:
    made = await _hot_lead("cancels")
    tenant_id = UUID(made["tenant_id"])
    async with tenant_session(tenant_id) as session:
        agent_id = await session.scalar(text("SELECT agent_id FROM leads"))
        await own.save(session, tenant_id=tenant_id, changes={"shown": True})
        await session.execute(
            text("UPDATE organizations SET own_words = CAST(:w AS jsonb)"),
            {"w": '{"booking": "appointment", "bookings": "appointments"}'},
        )
    caller = _Caller(tenant_id, UUID(str(agent_id)), UUID(made["call_id"]), UUID(made["lead_id"]))
    for clock in ("11:00", "11:05"):
        caller.rows.append(await book(tenant_id, soon(clock=clock), phone=CALLER_TEST_E164))
    return caller


async def test_the_owner_and_the_team_are_written_to_once(mail: _Mail) -> None:
    """FAILS IF: a patient cancels by phone, the hour stays empty and nobody at the desk knows."""
    caller = await _caller()
    async with tenant_session(caller.tenant_id) as session:
        contact = await team.add_contact(
            session, tenant_id=caller.tenant_id, address="desk@example.com"
        )
        await session.execute(
            text("UPDATE team_alert_contacts SET verified_at = now() WHERE id = :id"),
            {"id": contact.id},
        )
    assert await caller.is_written_up() == "not_worth_telling"
    await caller.cancels("all")
    assert await caller.is_written_up() == "queued"
    assert await caller.is_written_up() == "already_told"

    (owner,) = await _owner_payloads(caller.tenant_id)
    assert await notifications.notify_hot_lead({"job_try": 1}, owner) == "sent"
    (teams,) = await _alert_payloads(caller.tenant_id)
    assert await worker.deliver_team_alert({"job_try": 1}, teams) == "sent"
    (to_owner, owners), (to_team, desks) = mail.sent
    assert to_owner == "Appointment cancelled on a call"
    assert to_team.startswith("Cancelled on a call: ")
    for body in (owners, desks):
        assert "Cancelled their appointment" in body and "11:00 AM" in body and "11:05 AM" in body
        assert "The time is free again." in body
        assert "waiting for you" not in body and "call them back" not in body


async def test_one_cancelled_beside_an_outcome_is_one_alert_with_both(mail: _Mail) -> None:
    caller = await _caller()
    await caller.cancels("11:05 AM")
    async with tenant_session(caller.tenant_id) as session:
        told = await team.tell_everyone(
            session,
            tenant_id=caller.tenant_id,
            agent_id=caller.agent_id,
            call_id=caller.call_id,
            lead_id=caller.lead_id,
            trigger="after_call",
            reasons=[
                {"kind": "outcome", "label": "Wants a visit"},
                *await team.cancelled_reasons(
                    session, tenant_id=caller.tenant_id, call_id=caller.call_id
                ),
            ],
        )
    assert told == "queued"
    (owner,) = await _owner_payloads(caller.tenant_id)
    assert await notifications.notify_hot_lead({"job_try": 1}, owner) == "sent"
    ((_, body),) = mail.sent
    assert "Someone is waiting for you" in body and "Cancelled their appointment" in body
    assert "11:00 AM" not in body.split("About the call")[0]


async def test_the_bell_and_the_phone_say_it_too() -> None:
    caller = await _caller()
    await caller.cancels("11:05 AM")
    now = datetime.now(UTC)
    day = soon().date().isoformat()
    async with tenant_session(caller.tenant_id) as session:
        (item,) = (await attention.bookings_cancelled(session)).items
        assert item.title == "Ravi cancelled their appointment"
        assert item.detail.endswith("11:05 AM is free again.")
        assert item.href == f"/appointments?day={day}"
        on_phone = await push_alerts.candidates(session, since=now - timedelta(hours=1), now=now)
        assert "booking_cancelled" in {one.kind for one in on_phone}
        bell = await feed(session, tenant_id=caller.tenant_id, user_id=None, limit=20)
        assert "booking_cancelled" in {one.kind for one in bell.items}
    # As the rest of what a call flags, it is the owner's to switch off.
    assert preferences.ATTENTION_KIND["booking_cancelled"] == "hot_lead"

    # Booked again by the same person: the time they gave up is no news any more.
    await book(caller.tenant_id, soon(5), phone=CALLER_TEST_E164)
    async with tenant_session(caller.tenant_id) as session:
        assert (await attention.bookings_cancelled(session)).items == []


async def test_what_the_desk_cancels_or_an_owner_tries_out_is_no_news() -> None:
    caller = await _caller()
    async with tenant_session(caller.tenant_id) as session:
        await service.cancel(
            session,
            await service.get(session, caller.rows[0].id, lock=True),
            tenant_id=caller.tenant_id,
            by=service.Actor("person"),
        )
        assert (await attention.bookings_cancelled(session)).items == []
    assert not await pipeline._a_booking_was_cancelled(caller.tenant_id, caller.call_id)
    await caller.cancels("11:05 AM")
    # A call that could not be read is told of all the same.
    assert await pipeline._a_booking_was_cancelled(caller.tenant_id, caller.call_id)
    async with tenant_session(caller.tenant_id) as session:
        await session.execute(text("UPDATE calls SET paid_test_call = true"))
        assert (await attention.bookings_cancelled(session)).items == []


async def test_one_put_back_was_not_cancelled() -> None:
    caller = await _caller()
    await caller.cancels("11:05 AM")
    async with tenant_session(caller.tenant_id) as session:
        row = await service.get(session, caller.rows[1].id, lock=True)
        await service.move(
            session,
            row,
            starts_at=row.starts_at,
            ends_at=row.ends_at,
            tenant_id=caller.tenant_id,
            by=service.Actor("person"),
        )
    assert await caller.is_written_up() == "not_worth_telling"
