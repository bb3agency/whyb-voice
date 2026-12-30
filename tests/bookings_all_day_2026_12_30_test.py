"""A booking whose event the desk makes last all day in Google (D-1359): the owner is asked, and
nobody is rung by the old time until it has one again."""

from __future__ import annotations

from datetime import datetime
from uuid import UUID, uuid4

import pytest
from apps.api.appointments import calendar_sync, in_call
from apps.api.appointments import service as bookings
from apps.api.appointments.calls import CallRef, still_wanted
from apps.api.crm.attention import bookings_waiting
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.appointments_calendar_test import PERSON, _channel, _in_google, _move, _push
from tests.appointments_support import (
    RAVI,
    Calendar,
    all_day,
    clinic,
    google,
    held,
    history,
    soon,
    times,
)

__all__ = ["google"]

pytestmark = pytest.mark.rls


async def _made_all_day(google: Calendar, day: datetime) -> tuple[UUID, bookings.Row, str, UUID]:
    """A booking whose event the desk dragged to the whole of `day`, read by us."""
    tenant_id, _, _ = await clinic(calendar=True)
    before, event_id = await _in_google(tenant_id, google)
    channel = await _channel(tenant_id)
    assert before.next_call_at is not None and before.call_kind == "reminder"
    google.by_hand(event_id, **all_day(day))
    assert (await calendar_sync.pull(tenant_id, channel)).changed == 1
    return tenant_id, before, event_id, channel


async def test_a_booking_made_all_day_waits_for_the_owner_and_rings_nobody(
    google: Calendar,
) -> None:
    tenant_id, before, event_id, channel = await _made_all_day(google, soon(4))
    row = await held(tenant_id, before.id)
    assert (row.state, row.next_call_at, row.call_booked_at) == ("wants_time", None, None)
    async with tenant_session(tenant_id) as session:
        # A call planned before it was dragged is stood down as well.
        planned = CallRef(appointment_id=row.id, version=before.version, kind="reminder", attempt=0)
        assert not await still_wanted(session, planned)
        [item] = (await bookings_waiting(session)).items
    assert item.title == "Ravi wants another time" and item.detail.startswith("Booked for ")

    # Read again, and renamed there: still theirs to settle, and their day is not written over.
    google.by_hand(event_id, summary="Ravi Kumar")
    await calendar_sync.pull(tenant_id, channel)
    async with tenant_session(tenant_id) as session:
        row = await bookings.get(session, before.id, lock=True)
        assert (row.name, row.state, row.next_call_at) == ("Ravi Kumar", "wants_time", None)
        await bookings.edit(
            session, row, tenant_id=tenant_id, by=PERSON, sets={"with_whom": "Dr Rao"}
        )
    assert await _push(tenant_id, before.id) == "written"
    assert google.events[event_id]["start"] == all_day(soon(4))["start"]
    assert (await held(tenant_id, before.id)).state == "wants_time"
    assert await history(tenant_id, before.id) == ["booked", "all_day", "edited", "edited"]


@pytest.mark.parametrize("to", [soon(4, "11:00"), soon()], ids=["a new time", "the time it had"])
async def test_a_time_given_here_is_written_there_and_they_are_called(
    google: Calendar, to: datetime
) -> None:
    tenant_id, before, event_id, _ = await _made_all_day(google, soon(4))
    await _move(tenant_id, before.id, to)
    row = await held(tenant_id, before.id)
    assert (row.state, row.starts_at) == ("booked", to) and row.next_call_at is not None
    assert await _push(tenant_id, before.id) == "written"
    start = google.events[event_id]["start"]
    assert "date" not in start and datetime.fromisoformat(start["dateTime"]) == to


@pytest.mark.parametrize("to", [soon(4, "11:00"), soon()], ids=["a new time", "the time it had"])
async def test_a_time_given_there_is_an_answer_too(google: Calendar, to: datetime) -> None:
    tenant_id, before, event_id, channel = await _made_all_day(google, soon(4))
    google.by_hand(event_id, **times(to))
    assert (await calendar_sync.pull(tenant_id, channel)).changed == 1
    row = await held(tenant_id, before.id)
    assert (row.state, row.starts_at) == ("booked", to) and row.next_call_at is not None


async def test_an_arrival_taken_back_leaves_it_waiting(google: Calendar) -> None:
    tenant_id, before, _, _ = await _made_all_day(google, soon(4))
    for arrived, state in ((True, "arrived"), (False, "wants_time")):
        async with tenant_session(tenant_id) as session:
            row = await bookings.get(session, before.id, lock=True)
            row = await bookings.mark_arrived(
                session, row, arrived=arrived, tenant_id=tenant_id, by=PERSON
            )
        assert (row.state, row.next_call_at) == (state, None)


async def test_a_time_somebody_asked_for_on_a_call_is_settled_as_before(google: Calendar) -> None:
    """The same time for longer answers nothing they asked for."""
    tenant_id, _, _ = await clinic(calendar=True)
    before, _ = await _in_google(tenant_id, google)
    async with tenant_session(tenant_id) as session:
        row = await bookings.get(session, before.id, lock=True)
        await bookings.wants_time(
            session, row, tenant_id=tenant_id, wanted_at=None, words="later", by=PERSON
        )
    await _move(tenant_id, before.id, soon())
    assert (await held(tenant_id, before.id)).state == "wants_time"


@pytest.mark.parametrize("said", ["", "coming"])
async def test_somebody_who_rings_in_about_it_is_told_no_time(google: Calendar, said: str) -> None:
    """FAILS IF: the agent reads out the time the business has just taken away."""
    tenant_id, before, _, _ = await _made_all_day(google, soon(4))
    async with tenant_session(tenant_id) as session:
        agent_id = await session.scalar(text("SELECT id FROM agents LIMIT 1"))
    answer = await in_call.answer(
        tenant_id, agent_id=agent_id, call_id=uuid4(), phone_e164=RAVI, args={"answer": said}
    )
    assert (answer.status, "no time stands" in answer.say) == ("ask_time", True)
    assert (await held(tenant_id, before.id)).state == "wants_time"
