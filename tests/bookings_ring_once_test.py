"""A booking's calls: nobody rung twice, nobody rung who must not be, and the page says why."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from apps.api.appointments import rules, service
from apps.api.appointments import settings as own
from apps.api.compliance import dnc
from apps.api.db.session import tenant_session
from apps.workers.appointments import appointment_tick
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from tests.appointments_calls_test import PERSON, _ends, _ring
from tests.appointments_support import (
    RAVI,
    book,
    clinic,
    due_now,
    held,
    history,
    soon,
)
from tests.callback_dispatch_test import _daytime

__all__ = ["_daytime"]


@pytest.fixture(autouse=True)
def _any_hour(monkeypatch: pytest.MonkeyPatch) -> None:
    """The next try is timed from the real clock; what is tested here is not the hour."""
    monkeypatch.setattr(rules, "within_window", lambda _at: True)


async def _shortly(tenant_id: UUID, appointment_id: UUID, *, minutes: int = 90) -> service.Row:
    """Its reminder's minute has passed and its time has not come."""
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE appointments SET starts_at = now() + make_interval(mins => :m), "
                "ends_at = now() + make_interval(mins => :m + 30) WHERE id = :id"
            ),
            {"id": appointment_id, "m": minutes},
        )
        return await service.get(session, appointment_id)


async def _edit(tenant_id: UUID, appointment_id: UUID, **sets: object) -> service.Row:
    async with tenant_session(tenant_id) as session:
        return await service.edit(
            session,
            await service.get(session, appointment_id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
            sets=dict(sets),
        )


async def _replan_all(tenant_id: UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await service.replan_all(session, tenant_id=tenant_id, now=datetime.now(UTC))


async def test_a_name_put_right_while_they_are_being_rung_does_not_ring_them_again() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    await _shortly(tenant_id, row.id)
    assert (await _ring(tenant_id, row.id))["dialled"] == 1
    await _edit(tenant_id, row.id, with_whom="Dr Rao")
    await appointment_tick({})
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0
    await _ends(tenant_id, spoke=True)
    after = await held(tenant_id, row.id)
    assert (after.next_call_at, after.calls_made, after.with_whom) == (None, 1, "Dr Rao")
    assert (await history(tenant_id, row.id))[-1] == "reminder_answered"


async def test_the_next_try_keeps_its_time_and_count_when_something_else_changes() -> None:
    tenant_id, _, _ = await clinic(tries=1, retry_minutes=20)
    row = await book(tenant_id, soon())
    await _shortly(tenant_id, row.id)
    await _ring(tenant_id, row.id)
    await _ends(tenant_id, spoke=False)
    planned = (await held(tenant_id, row.id)).next_call_at
    assert planned is not None and planned > datetime.now(UTC) + timedelta(minutes=15)

    await _edit(tenant_id, row.id, name="Ravi Kumar")
    same = await held(tenant_id, row.id)
    assert (same.next_call_at, same.call_attempt) == (planned, 1)

    async with tenant_session(tenant_id) as session:
        await own.save(session, tenant_id=tenant_id, changes={"duration_minutes": 60})
    await _replan_all(tenant_id)
    kept = await held(tenant_id, row.id)
    assert kept.next_call_at is not None and kept.call_attempt == 1
    assert abs(kept.next_call_at - planned) < timedelta(seconds=5)


async def test_a_longer_booking_is_not_a_moved_one() -> None:
    """FAILS IF: somebody who said they are coming is rung again because it takes longer."""
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        coming = await service.said_coming(session, row, tenant_id=tenant_id, by=PERSON)
        longer = await service.move(
            session,
            coming,
            starts_at=row.starts_at,
            ends_at=row.ends_at + timedelta(minutes=30),
            tenant_id=tenant_id,
            by=PERSON,
        )
    assert (longer.state, longer.next_call_at) == ("coming", None)
    assert longer.ends_at == row.ends_at + timedelta(minutes=30)


async def test_a_number_put_right_is_reminded_afresh() -> None:
    tenant_id, _, _ = await clinic(tries=0)
    row = await book(tenant_id, soon())
    await _shortly(tenant_id, row.id)
    await _ring(tenant_id, row.id)
    await _ends(tenant_id, spoke=False)
    assert (await held(tenant_id, row.id)).state == "no_answer"
    after = await _edit(tenant_id, row.id, phone_e164="+919876543299")
    assert after.state == "booked" and after.call_kind == "reminder"


async def test_a_page_that_is_off_calls_nobody() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        await own.save(session, tenant_id=tenant_id, changes={"shown": False})
    # Turned off by what the business is judged to do, so nothing worked the calls out again.
    assert (await _ring(tenant_id, row.id))["dialled"] == 0
    after = await held(tenant_id, row.id)
    assert (after.next_call_at, after.no_call_reason) == (None, "off")
    assert (await book(tenant_id, soon(3))).no_call_reason == "off"


async def test_reminders_switched_off_stop_the_one_waiting_for_a_line() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    async with tenant_session(tenant_id) as session:
        await own.save(session, tenant_id=tenant_id, changes={"reminder_on": False})
    await _replan_all(tenant_id)
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0
    await appointment_tick({})
    after = await held(tenant_id, row.id)
    assert (after.next_call_at, after.no_call_reason, after.calls_made) == (None, "off", 0)


async def test_a_call_called_off_by_do_not_call_is_not_planned_every_minute() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    await _shortly(tenant_id, row.id)
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    async with tenant_session(tenant_id) as session:
        await dnc.add_numbers(
            session, tenant_id=tenant_id, raw_numbers=[RAVI], source="customer_request"
        )
    for _ in range(2):
        await appointment_tick({})
        assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0
        after = await held(tenant_id, row.id)
        assert (after.no_call_reason, after.next_call_at, after.calls_made) == ("refused", None, 0)
        assert after.call_booked_at is None


async def _callback_ends(tenant_id: UUID, status: str, call_status: str | None) -> None:
    async with tenant_session(tenant_id) as session:
        found = (
            await session.execute(
                text(
                    "UPDATE scheduled_callbacks SET status = :s, settled_at = now() "
                    "WHERE source_execution_id LIKE 'appointment:%' AND settled_at IS NULL "
                    "RETURNING last_call_id"
                ),
                {"s": status},
            )
        ).first()
        assert found is not None
        if call_status is not None:
            await session.execute(
                text("UPDATE calls SET status = :s WHERE id = :id"),
                {"s": call_status, "id": found[0]},
            )
    await appointment_tick({})


async def test_nobody_is_said_not_to_answer_a_call_that_never_went_out() -> None:
    tenant_id, _, _ = await clinic(tries=0)
    row = await book(tenant_id, soon())
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    await _callback_ends(tenant_id, "missed", None)
    after = await held(tenant_id, row.id)
    assert (after.state, after.no_call_reason, after.calls_made) == ("booked", "account", 0)
    assert await history(tenant_id, row.id) == ["booked", "reminder_refused"]


async def test_one_that_may_have_rung_is_not_tried_again() -> None:
    tenant_id, _, _ = await clinic(tries=2)
    row = await book(tenant_id, soon())
    await _ring(tenant_id, row.id)
    await _callback_ends(tenant_id, "failed", "queued")
    after = await held(tenant_id, row.id)
    assert (after.state, after.next_call_at) == ("no_answer", None)


async def test_a_late_call_held_up_for_long_is_not_placed_days_after() -> None:
    """The account was closed, or our workers were down, when its minute came."""
    tenant_id, _, _ = await clinic(late_on=True, late_minutes=10)
    row = await book(tenant_id, soon())
    here = await book(tenant_id, soon(clock="17:30"), phone="+919876543211")
    async with tenant_session(tenant_id) as session:
        await service.mark_arrived(
            session,
            await service.get(session, here.id, lock=True),
            arrived=True,
            tenant_id=tenant_id,
            by=PERSON,
        )
        await session.execute(
            text(
                "UPDATE appointments SET call_kind = 'late', "
                "starts_at = now() - interval '2 days', "
                "ends_at = now() - interval '47 hours', next_call_at = now() - interval '2 days' "
                "WHERE id = :id"
            ),
            {"id": row.id},
        )
    await appointment_tick({})
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0
    assert (await held(tenant_id, row.id)).next_call_at is None
