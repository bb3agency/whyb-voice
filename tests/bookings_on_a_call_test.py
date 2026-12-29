"""What a caller is told of their own booking stays true through the call, and a slot is one
person's however it was taken."""

from __future__ import annotations

import time
import uuid
from datetime import datetime
from typing import Any

import httpx
import pytest
from apps.api.actions import execution
from apps.api.actions.execution import CallFacts
from apps.api.actions.schema import CalendarConfig
from apps.api.actions.service import LoadedTool
from apps.api.appointments import service
from apps.api.db.session import tenant_session
from apps.api.engine.in_call_actions import CALL_ID_HEADER, SECRET_HEADER
from sqlalchemy import text
from tests.appointments_calls_test import PERSON, _ring, _says
from tests.appointments_support import (
    RAVI,
    Calendar,
    book,
    clinic,
    clinic_calendar,
    google,
    held,
    soon,
)
from tests.callback_dispatch_test import _daytime
from tests.own_call_loop_test import SECRET, Place, carrier, loop, place, rings

__all__ = ["_daytime", "carrier", "google", "loop", "place"]


async def test_a_time_asked_for_again_is_given_again(
    place: Place, loop: httpx.AsyncClient, google: Calendar
) -> None:
    """FAILS IF: moved to eleven, then to noon, then back to eleven, the last is only said."""
    await clinic_calendar(place.tenant)
    row = await book(place.tenant, soon())
    opened = await rings(loop, place.e164, caller=RAVI)

    async def says(**args: str) -> str:
        answer = await loop.post(
            "/v1/worker/engine-actions/pipecat/booking",
            params={"agent": place.ref},
            json=args,
            headers={SECRET_HEADER: SECRET, CALL_ID_HEADER: opened["engine_call_id"]},
        )
        return str(answer.json()["status"])

    day = f"{soon(3):%Y-%m-%d}"
    for clock, stored in (("11:00 am", "11:00"), ("12:00 pm", "12:00"), ("11:00 am", "11:00")):
        wants = {"answer": "new_time", "day": day, "time": clock, "confirmed": "yes"}
        assert await says(**wants) == "moved"
        assert (await held(place.tenant, row.id)).starts_at == soon(3, stored)


async def _agent_books(
    tenant_id: uuid.UUID,
    credential_id: uuid.UUID,
    agent_id: uuid.UUID,
    at: datetime,
    *,
    audit: bool = False,
) -> str:
    tool = LoadedTool(
        id=uuid.uuid4(),
        tenant_id=tenant_id,
        agent_id=agent_id,
        kind="calendar",
        provider="google",
        name="book_visit",
        description="Book a visit.",
        pre_call_message=None,
        trigger="during_call",
        enabled=True,
        credential_id=credential_id,
        config=CalendarConfig(
            operation="book", calendar_id="primary", start_param="start", duration_min=30
        ).model_dump(),
        params=[{"name": "start", "source": "ai", "description": "When"}],
    )
    async with tenant_session(tenant_id) as session:
        done = await execution.execute_action(
            session,
            tool=tool,
            received={"start": at.isoformat()},
            source="in_call",
            audit=audit,
            call=CallFacts(call_ref=f"c-{time.time()}", caller_e164=RAVI, direction="inbound"),
        )
    return done.status


async def test_a_slot_the_desk_has_just_filled_is_not_booked_on_a_call(google: Calendar) -> None:
    """The desk's booking has not reached Google yet, so the calendar still calls it free."""
    tenant_id, agent_id, account = await clinic(calendar=True)
    assert account is not None
    await book(tenant_id, soon(), phone="+919876543211", name="Lakshmi")
    assert await _agent_books(tenant_id, account, agent_id, soon()) == "slot_taken"
    assert await _agent_books(tenant_id, account, agent_id, soon(clock="17:30")) == "booked"


async def test_a_booking_made_while_the_queue_is_away_is_still_booked(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: the event stands in Google and the caller is told it could not be made."""
    tenant_id, agent_id, account = await clinic(calendar=True)
    assert account is not None

    async def away(*_: Any, **__: Any) -> None:
        raise ConnectionError

    monkeypatch.setattr(execution, "enqueue", away)
    assert await _agent_books(tenant_id, account, agent_id, soon(), audit=True) == "booked"
    assert len(google.events) == 1
    async with tenant_session(tenant_id) as session:
        kept = await session.scalar(
            text(
                "SELECT payload->>'status' FROM outbox_messages "
                "WHERE job = :job AND payload->>'tenant_id' = :tid"
            ),
            {"job": execution.ACTION_AUDIT_JOB, "tid": str(tenant_id)},
        )
    assert kept == "booked"


async def test_a_yes_to_the_old_time_is_not_a_yes_to_the_new_one() -> None:
    tenant_id, agent_id, _ = await clinic()
    row = await book(tenant_id, soon())
    await _ring(tenant_id, row.id)
    async with tenant_session(tenant_id) as session:
        call_id = await session.scalar(text("SELECT last_call_id FROM scheduled_callbacks"))
        await service.move(
            session,
            await service.get(session, row.id, lock=True),
            starts_at=soon(3, "17:00"),
            ends_at=soon(3, "17:30"),
            tenant_id=tenant_id,
            by=PERSON,
        )
    told = await _says(tenant_id, agent_id, RAVI, call_id, answer="coming")
    assert told.status == "tell_time"
    assert (await held(tenant_id, row.id)).state == "booked"
    said = await _says(tenant_id, agent_id, RAVI, call_id, answer="coming", confirmed="yes")
    assert said.status == "coming"
    assert (await held(tenant_id, row.id)).state == "coming"


async def test_somebody_marked_as_here_stays_so_whatever_they_say() -> None:
    tenant_id, agent_id, _ = await clinic()
    row = await book(tenant_id, soon())
    await _ring(tenant_id, row.id)
    async with tenant_session(tenant_id) as session:
        call_id = await session.scalar(text("SELECT last_call_id FROM scheduled_callbacks"))
        await service.mark_arrived(
            session,
            await service.get(session, row.id, lock=True),
            arrived=True,
            tenant_id=tenant_id,
            by=PERSON,
        )
    for said in ("coming", "cancel"):
        assert (await _says(tenant_id, agent_id, RAVI, call_id, answer=said)).status == "here"
    assert (await held(tenant_id, row.id)).state == "arrived"


async def test_two_people_are_not_given_the_same_new_time(google: Calendar) -> None:
    """The first one's change has not reached Google when the second asks."""
    tenant_id, agent_id, _ = await clinic(calendar=True)
    other = "+919876543211"
    await book(tenant_id, soon())
    await book(tenant_id, soon(clock="17:30"), phone=other, name="Lakshmi")
    wants: dict[str, Any] = {"answer": "new_time", "day": f"{soon(3):%Y-%m-%d}", "time": "11:00 am"}
    first = await _says(tenant_id, agent_id, **wants, confirmed="yes")
    assert first.status == "moved"
    second = await _says(tenant_id, agent_id, other, **wants, confirmed="yes")
    assert second.status == "taken"


async def test_a_new_time_is_not_given_when_the_business_is_shut(google: Calendar) -> None:
    tenant_id, agent_id, _ = await clinic(calendar=True)
    row = await book(tenant_id, soon())
    open_day = f"{soon(3):%a}".lower()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO business_profiles (id, tenant_id, hours) VALUES "
                "(gen_random_uuid(), :t, jsonb_build_object(CAST(:d AS text), "
                "jsonb_build_object('opens', '09:00', 'closes', '18:00'))) "
                "ON CONFLICT (tenant_id) DO UPDATE SET hours = EXCLUDED.hours"
            ),
            {"t": tenant_id, "d": open_day},
        )
    late: dict[str, Any] = {"answer": "new_time", "day": f"{soon(3):%Y-%m-%d}", "time": "10:00 pm"}
    assert (await _says(tenant_id, agent_id, **late, confirmed="yes")).status == "taken"
    assert (await held(tenant_id, row.id)).starts_at == soon()
    inside = {**late, "time": "11:00 am"}
    assert (await _says(tenant_id, agent_id, **inside)).status == "free"
