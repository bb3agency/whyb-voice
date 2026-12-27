"""A reminder of a lead's date is not rung once closed days or a pause moved it past the date."""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import datetime, time, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.db.session import tenant_session
from apps.api.follow_ups import runner, service
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from tests.callback_dispatch_test import _dialable_tenant
from tests.follow_ups_runs_test import _events, _lead, _run
from tests.follow_ups_support import publish
from tests.moved_clock import (
    MovedClock,
    a_monday,
    forget_moved_days,
    make_moved_clock,
    moved_clock,
)
from whyb_shared.calling_window import IST

pytestmark = [pytest.mark.rls]

#: The office rings people on weekdays, ten to six; its visits are on any day.
MONDAY = a_monday(at=time(10, 1), tz=IST)
FRIDAY = MONDAY.replace(hour=17, minute=30) + timedelta(days=4)
SATURDAY = MONDAY + timedelta(days=5)


@pytest.fixture
async def clock() -> AsyncIterator[MovedClock]:
    await make_moved_clock()
    with moved_clock() as moved:
        yield moved
    await forget_moved_days()


async def _office(**step: Any) -> tuple[UUID, UUID, UUID]:
    """The account, its agent, and a live reminder the day before `visit_date` at ten."""
    tenant, agent = await _dialable_tenant()
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO lead_call_policies (id, tenant_id, hours_start, hours_end, days, "
                "holidays, created_at, updated_at) VALUES (gen_random_uuid(), :t, '10:00', "
                "'18:00', ARRAY['mon','tue','wed','thu','fri'], '{}', now(), now()) "
                "ON CONFLICT (tenant_id) DO UPDATE SET hours_start = '10:00', hours_end = "
                "'18:00', days = EXCLUDED.days, holidays = '{}'"
            ),
            {"t": tenant},
        )
    follow_up = await publish(
        tenant,
        trigger={
            "kind": "lead_date",
            "field": "visit_date",
            "offset_days": step.pop("offset_days", -1),
            "at": "10:00",
        },
        steps=step.pop("steps", None)
        or [{"id": "s1", "kind": "call", "agent_id": str(agent), **step}],
    )
    return tenant, agent, follow_up


async def _falls_due(clock: MovedClock, tenant: UUID, agent: UUID, visit: datetime) -> None:
    await _lead(tenant, agent, data={"visit_date": visit.date().isoformat()})
    async with tenant_session(tenant) as session:
        assert await runner.start_for_dates(session, tenant_id=tenant, now=clock.now(IST))


async def _booked(tenant: UUID) -> list[tuple[str, str]]:
    async with tenant_session(tenant) as session:
        rows = await session.execute(
            text("SELECT status, requested_at FROM scheduled_callbacks ORDER BY requested_at")
        )
        return [(str(r[0]), f"{r[1].astimezone(IST):%a %H:%M}") for r in rows]


async def test_a_reminder_the_weekend_moved_past_the_visit_is_not_rung(clock: MovedClock) -> None:
    clock.at(SATURDAY)
    tenant, agent, follow_up = await _office()
    await _falls_due(clock, tenant, agent, SATURDAY + timedelta(days=1))
    run = await _run(tenant, follow_up)
    await runner.drive(tenant, run["id"])
    assert await _booked(tenant) == [], "Sunday's visit was to be spoken of on Monday"
    assert ("s1", "call", "date_passed") in await _events(tenant, run["id"])
    assert (await _run(tenant, follow_up))["status"] == "done"


async def test_a_reminder_that_still_comes_in_time_is_rung(clock: MovedClock) -> None:
    clock.at(SATURDAY + timedelta(days=1))
    tenant, agent, follow_up = await _office()
    await _falls_due(clock, tenant, agent, SATURDAY + timedelta(days=2))
    await runner.drive(tenant, (await _run(tenant, follow_up))["id"])
    assert await _booked(tenant) == [("scheduled", "Mon 10:00")]


async def test_the_next_try_of_a_reminder_is_not_rung_after_the_visit(clock: MovedClock) -> None:
    clock.at(FRIDAY)
    tenant, agent, follow_up = await _office(retries=2, retry_minutes=60)
    await _falls_due(clock, tenant, agent, SATURDAY)
    await runner.drive(tenant, (await _run(tenant, follow_up))["id"])
    clock.on(minutes=2)
    assert (await dispatch_due_callbacks(tenant, slots=5))["dialled"] == 1
    assert [when for status, when in await _booked(tenant) if status == "scheduled"] == []


async def test_a_step_meant_for_after_the_visit_is_rung(clock: MovedClock) -> None:
    clock.at(SATURDAY)
    tenant, agent, follow_up = await _office(
        steps=[
            {"id": "s1", "kind": "wait", "days": 3, "next": "s2"},
            {"id": "s2", "kind": "call", "agent_id": None},
        ]
    )
    await _falls_due(clock, tenant, agent, SATURDAY + timedelta(days=1))
    run = (await _run(tenant, follow_up))["id"]
    await runner.drive(tenant, run)
    clock.on(days=3)
    await runner.drive(tenant, run)
    assert await _booked(tenant) == [("scheduled", "Tue 10:01")]


async def test_a_reminder_paused_past_the_visit_is_not_rung_on_resume(clock: MovedClock) -> None:
    clock.at(MONDAY + timedelta(days=3))
    tenant, agent, follow_up = await _office(wait_minutes=60)
    await _falls_due(clock, tenant, agent, FRIDAY)
    run = (await _run(tenant, follow_up))["id"]
    await runner.drive(tenant, run)
    async with tenant_session(tenant) as session:
        await service.pause(session, follow_up)
    clock.on(days=4)
    async with tenant_session(tenant) as session:
        await service.resume(session, follow_up, tenant_id=tenant)
    await runner.drive(tenant, run)
    assert [status for status, _ in await _booked(tenant)] == ["cancelled"]
