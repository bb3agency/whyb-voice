"""What stops a booking's call at the last moment, and what is left when one did not reach them
(D-1370, D-1402)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.appointments import calls, rules, service
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.appointments_support import book, clinic, held, soon

OTHER = "+919876543211"
#: The booking every test is about: half past four, two days on.
TIME = soon()


async def _set(tenant_id: UUID, appointment_id: UUID, **columns: Any) -> None:
    """The booking as it stands when the call is due."""
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                f"UPDATE appointments SET {', '.join(f'{name} = :{name}' for name in columns)} "
                "WHERE id = :id"
            ),
            {"id": appointment_id, **columns},
        )


async def _due(tenant_id: UUID, now: datetime) -> int:
    async with tenant_session(tenant_id) as session:
        return await calls.book_due(session, tenant_id=tenant_id, now=now)


async def _settled(tenant_id: UUID, status: str, now: datetime) -> None:
    """The call-back tick is done with the call, and the booking reads it back."""
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE scheduled_callbacks SET status = :s, settled_at = now()"), {"s": status}
        )
        assert await calls.settle(session, tenant_id=tenant_id, now=now) == 1


async def _late(**settings: Any) -> tuple[UUID, service.Row]:
    """Somebody whose time has passed, on a day the desk marked another person as arrived."""
    tenant_id, _, _ = await clinic(late_on=True, **settings)
    row = await book(tenant_id, TIME)
    here = await book(tenant_id, TIME, phone=OTHER, name="Sita")
    await _set(
        tenant_id, here.id, state="arrived", arrived_at=TIME - timedelta(hours=2), next_call_at=None
    )
    return tenant_id, row


async def test_a_number_erased_since_the_call_was_planned_is_not_rung() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, TIME)
    assert row.next_call_at is not None
    await _set(tenant_id, row.id, phone_e164=None)
    assert await _due(tenant_id, row.next_call_at) == 0
    left = await held(tenant_id, row.id)
    assert (left.next_call_at, left.call_kind, left.no_call_reason) == (None, None, "no_number")


async def test_somebody_who_answered_since_their_time_is_not_asked_where_they_are() -> None:
    tenant_id, row = await _late()
    now = TIME + timedelta(minutes=12)
    due = {"call_kind": "late", "next_call_at": now}
    await _set(tenant_id, row.id, answered_at=TIME + timedelta(minutes=2), **due)
    assert await _due(tenant_id, now) == 0
    left = await held(tenant_id, row.id)
    assert (left.next_call_at, left.no_call_reason) == (None, "answered")

    await _set(tenant_id, row.id, answered_at=None, **due)
    assert await _due(tenant_id, now) == 1, "nothing heard from them, so they are rung"


async def test_a_late_call_held_past_its_moment_is_not_made() -> None:
    tenant_id, row = await _late()
    now = TIME + timedelta(hours=3)
    await _set(tenant_id, row.id, call_kind="late", next_call_at=TIME + timedelta(minutes=10))
    assert await _due(tenant_id, now) == 0
    left = await held(tenant_id, row.id)
    assert (left.next_call_at, left.no_call_reason) == (None, "answered")


@pytest.mark.parametrize(
    ("hours", "waits"), [(1, True), (4, False)], ids=["the day is open", "the day is over"]
)
async def test_we_missed_you_waits_for_the_desk_only_while_the_day_lasts(
    hours: int, waits: bool
) -> None:
    """The desk marked somebody before this one's time and nobody since, so it is not known whether
    it is still marking who comes."""
    tenant_id, row = await _late(late_by="whatsapp", retry_minutes=30)
    now = TIME + timedelta(hours=hours, minutes=15)
    await _set(tenant_id, row.id, call_kind="late", next_call_at=now)
    assert await _due(tenant_id, now) == 0
    left = await held(tenant_id, row.id)
    if waits:
        assert (left.next_call_at, left.no_call_reason) == (now + timedelta(minutes=30), None)
    else:
        assert (left.next_call_at, left.no_call_reason) == (None, "answered")


async def test_choosing_a_new_time_is_a_call_and_never_a_message() -> None:
    tenant_id, _, _ = await clinic(reminder_by="whatsapp", late_by="whatsapp", after_by="whatsapp")
    row = await book(tenant_id, TIME)
    now = TIME - timedelta(hours=5)
    await _set(tenant_id, row.id, state="wants_time", call_kind="new_time", next_call_at=now)
    assert await _due(tenant_id, now) == 1
    placed = await held(tenant_id, row.id)
    assert (placed.call_kind, placed.call_booked_at) == ("new_time", now)
    async with tenant_session(tenant_id) as session:
        assert not await session.scalar(text("SELECT count(*) FROM appointment_messages"))


async def test_who_may_not_be_written_to_is_not_reached_where_only_whatsapp_goes() -> None:
    tenant_id, _, _ = await clinic(reminder_by="whatsapp")
    row = await book(tenant_id, TIME)
    assert row.next_call_at is not None
    await _set(tenant_id, row.id, no_whatsapp=True)
    assert await _due(tenant_id, row.next_call_at) == 0
    left = await held(tenant_id, row.id)
    assert (left.next_call_at, left.no_call_reason) == (None, "not_agreed")


async def _wanted(tenant_id: UUID, row: service.Row, now: datetime) -> bool:
    fresh = await held(tenant_id, row.id)
    assert fresh.call_kind is not None
    ref = calls.CallRef(fresh.id, fresh.version, fresh.call_kind, fresh.call_attempt)
    async with tenant_session(tenant_id) as session:
        return await calls.still_wanted(session, ref, now=now)


async def test_a_reminder_is_not_dialled_once_they_have_come_or_cancelled() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, TIME)
    now = TIME - timedelta(hours=2)
    await _set(tenant_id, row.id, call_booked_at=now, next_call_at=None)
    assert await _wanted(tenant_id, row, now)
    for over in sorted(rules.OVER):
        await _set(tenant_id, row.id, state=over)
        assert not await _wanted(tenant_id, row, now), over


async def test_a_late_call_is_not_dialled_once_they_asked_for_another_time() -> None:
    tenant_id, row = await _late()
    now = TIME + timedelta(minutes=12)
    await _set(tenant_id, row.id, call_kind="late", call_booked_at=now, next_call_at=None)
    assert await _wanted(tenant_id, row, now)
    assert not await _wanted(tenant_id, row, now + timedelta(hours=3)), "its moment has passed"
    await _set(tenant_id, row.id, state="wants_time")
    assert not await _wanted(tenant_id, row, now)


@pytest.mark.parametrize(
    ("minutes", "why"), [(10, "too_late"), (90, "account")], ids=["no time left", "time left"]
)
async def test_a_reminder_that_could_not_be_placed_says_whether_there_was_time(
    minutes: int, why: str
) -> None:
    tenant_id, _, _ = await clinic(tries=0, late_on=False)
    row = await book(tenant_id, TIME)
    assert row.next_call_at is not None
    assert await _due(tenant_id, row.next_call_at) == 1
    await _settled(tenant_id, "missed", TIME - timedelta(minutes=minutes))
    left = await held(tenant_id, row.id)
    assert (left.next_call_at, left.no_call_reason, left.calls_made) == (None, why, 0)


async def test_somebody_who_asked_to_be_called_and_did_not_pick_up_is_the_owners() -> None:
    tenant_id, _, _ = await clinic(after_on=True, tries=0)
    row = await book(tenant_id, TIME)
    now = datetime.now(UTC)
    await _set(
        tenant_id,
        row.id,
        state="arrived",
        arrived_at=now,
        call_kind="after",
        call_by_person=True,
        next_call_at=now,
    )
    assert await _due(tenant_id, now) == 1
    await _settled(tenant_id, "completed", now)
    left = await held(tenant_id, row.id)
    assert (left.next_call_at, left.no_call_reason) == (None, rules.NOT_REACHED)
    assert rules.needs_owner(left.state, left.no_call_reason)
