"""Google and we both writing, a calendar taken away, and what the desk typed there itself."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import credentials as creds
from apps.api.actions import execution
from apps.api.appointments import calendar_sync, routes, service
from apps.api.appointments import settings as own
from apps.api.db.session import tenant_session
from apps.workers.appointments import push_appointment
from apps.workers.retention import _erase_appointments
from arq import Retry
from sqlalchemy import text
from tests.appointments_calendar_test import PERSON, _channel, _in_google, _move, _push
from tests.appointments_support import (
    RAVI,
    Calendar,
    book,
    clinic,
    google,
    held,
    history,
    soon,
    times,
)

__all__ = ["google"]


async def _typed(tenant_id: UUID, google: Calendar, **fields: Any) -> service.Row:
    """An event the desk typed in its own calendar, brought in."""
    google.by_hand("typed", **{"summary": "Lakshmi 98765 43211", **times(soon()), **fields})
    assert (await calendar_sync.pull(tenant_id, await _channel(tenant_id))).added == 1
    async with tenant_session(tenant_id) as session:
        (row,) = await service.of_day(session, soon().date())
    return row


async def test_a_list_read_before_our_change_does_not_undo_it(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    channel = await _channel(tenant_id)
    google.by_hand(event_id, description="Parking at the back")
    listed = calendar_sync._listed

    async def slow(*args: Any, **kwargs: Any) -> Any:
        found = await listed(*args, **kwargs)
        await _move(tenant_id, row.id, soon(3))
        assert await _push(tenant_id, row.id) == "written"
        return found

    monkeypatch.setattr(calendar_sync, "_listed", slow)
    assert (await calendar_sync.pull(tenant_id, channel)).changed == 0
    assert (await held(tenant_id, row.id)).starts_at == soon(3)
    assert await history(tenant_id, row.id) == ["booked", "moved"]


async def test_signing_in_to_another_google_account_calls_nobody_off(google: Calendar) -> None:
    """Reconnect, and pick the clinic's account in place of the owner's: "primary" is another
    calendar now, which never held these events. A deleted event would answer as cancelled."""
    tenant_id, _, _ = await clinic(calendar=True)
    row, _ = await _in_google(tenant_id, google)
    google.events.clear()
    pulled = await calendar_sync.pull(tenant_id, await _channel(tenant_id))
    after = await held(tenant_id, row.id)
    assert (pulled.changed, after.state) == (0, "booked")
    assert after.next_call_at == row.next_call_at
    assert await _push(tenant_id, row.id) == "written"
    (event,) = google.events.values()
    assert datetime.fromisoformat(event["start"]["dateTime"]) == soon()
    await calendar_sync.pull(tenant_id, await _channel(tenant_id))
    assert await history(tenant_id, row.id) == ["booked"]


async def test_the_desks_own_notes_stay_on_the_event(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row = await _typed(tenant_id, google, description="Bring the X-ray. Paid 500.")
    await _move(tenant_id, row.id, soon(3))
    assert await _push(tenant_id, row.id) == "written"
    event = google.events["typed"]
    assert event["description"] == "Bring the X-ray. Paid 500."
    assert event["summary"] == "Lakshmi 98765 43211"
    assert datetime.fromisoformat(event["start"]["dateTime"]) == soon(3)

    ours = await book(tenant_id, soon(4))
    await _push(tenant_id, ours.id)
    event_id = str((await held(tenant_id, ours.id)).event_id)
    google.by_hand(event_id, description=google.events[event_id]["description"] + "\nAllergic")
    await calendar_sync.pull(tenant_id, await _channel(tenant_id))
    async with tenant_session(tenant_id) as session:
        await service.edit(
            session,
            await service.get(session, ours.id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
            sets={"with_whom": "Dr Rao"},
        )
    assert await _push(tenant_id, ours.id) == "written"
    assert google.events[event_id]["description"] == f"{RAVI}\nDr Rao\nAllergic"


async def test_a_number_put_right_here_is_put_right_on_the_event(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row = await _typed(tenant_id, google)
    async with tenant_session(tenant_id) as session:
        await service.edit(
            session,
            await service.get(session, row.id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
            sets={"phone_e164": RAVI},
        )
    await _push(tenant_id, row.id)
    google.by_hand("typed", location="Room 2")
    await calendar_sync.pull(tenant_id, await _channel(tenant_id))
    after = await held(tenant_id, row.id)
    assert (after.name, after.phone_e164) == ("Lakshmi", RAVI)


async def test_one_deleted_there_and_moved_here_later_is_there_again(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    google.by_hand(event_id, status="cancelled")
    await _move(tenant_id, row.id, soon(3))
    assert await _push(tenant_id, row.id) == "written"
    after = await held(tenant_id, row.id)
    assert after.event_id != event_id
    assert google.events[event_id]["status"] == "cancelled"
    assert google.events[str(after.event_id)]["status"] == "confirmed"

    google.by_hand(str(after.event_id), status="cancelled")
    google.events[str(after.event_id)]["updated"] = (
        datetime.now(UTC) + timedelta(seconds=5)
    ).isoformat()
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE appointments SET event_synced_version = NULL"))
    assert await _push(tenant_id, row.id) == "theirs"
    assert (await held(tenant_id, row.id)).state == "cancelled"


async def test_somebody_erased_is_not_brought_back_by_their_event(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row = await _typed(tenant_id, google)
    async with tenant_session(tenant_id) as session:
        await _erase_appointments(session, tenant_id=tenant_id, phone="+919876543211")
    google.by_hand("typed", **times(soon(3)))
    pulled = await calendar_sync.pull(tenant_id, await _channel(tenant_id))
    assert (pulled.added, pulled.changed) == (0, 0)
    after = await held(tenant_id, row.id)
    assert (after.state, after.name, after.phone_e164, after.next_call_at) == (
        "cancelled",
        None,
        None,
        None,
    )


async def test_the_same_booking_typed_there_too_is_one(google: Calendar) -> None:
    """FAILS IF: a person written down in both places is reminded twice."""
    tenant_id, _, _ = await clinic(calendar=True)
    row, _ = await _in_google(tenant_id, google)
    google.by_hand("typed", summary="Ravi 98765 43210", **times(soon()))
    channel = await _channel(tenant_id)
    assert (await calendar_sync.pull(tenant_id, channel)).added == 0

    waiting = await book(tenant_id, soon(3), phone="+919876543211", name="Lakshmi")
    google.by_hand("hers", summary="Lakshmi 98765 43211", description="Fasting", **times(soon(3)))
    assert (await calendar_sync.pull(tenant_id, channel)).added == 0
    assert await _push(tenant_id, waiting.id) == "written"
    assert (await held(tenant_id, waiting.id)).event_id == "hers"
    assert "Fasting" in google.events["hers"]["description"]
    assert row.event_id in google.events and len(google.events) == 3


async def test_disconnecting_the_calendar_keeps_every_other_choice(google: Calendar) -> None:
    """FAILS IF: reminders a client switched off begin again when it disconnects Google."""
    tenant_id, _, account = await clinic(calendar=True, reminder_on=False, reminder_minutes=60)
    assert account is not None
    row, _ = await _in_google(tenant_id, google)
    async with tenant_session(tenant_id) as session:
        assert await creds.delete_credential(session, credential_id=account)
        now = await own.resolve(session, tenant_id=tenant_id)
        shown = await routes._one(session, await service.get(session, row.id))
    assert (now.figures.reminder_on, now.figures.reminder_minutes) == (False, 60)
    assert now.shown and now.calendar is None
    assert shown.calendar is None, "no calendar holds it now"


async def test_a_calendar_that_may_only_be_read_is_not_in_step(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row = await book(tenant_id, soon())
    await calendar_sync.pull(tenant_id, await _channel(tenant_id))
    google.fails = 403
    await _push(tenant_id, row.id)
    google.fails = None
    async with tenant_session(tenant_id) as session:
        state = (await routes._settings(session, tenant_id)).calendar
    assert (state.state, state.problem) == ("problem", "read_only")


async def test_google_not_reached_at_all_is_tried_again(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row = await book(tenant_id, soon())

    async def down(*_: Any, **__: Any) -> httpx.Response:
        raise httpx.ConnectTimeout("no answer")

    monkeypatch.setattr(execution, "send_prepared", down)
    with pytest.raises(Retry):
        await push_appointment(
            {"job_try": 1}, {"tenant_id": str(tenant_id), "appointment_id": str(row.id)}
        )
    with pytest.raises(calendar_sync.CalendarUnavailableError):
        await calendar_sync.pull(tenant_id, await _channel(tenant_id))


async def test_an_erased_person_is_taken_out_of_the_desks_notes_too(google: Calendar) -> None:
    """FAILS IF: a note naming them, or a change made there since, keeps them in the event."""
    tenant_id, _, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE appointments SET state = 'arrived', arrived_at = now() WHERE id = :id"),
            {"id": row.id},
        )
        await _erase_appointments(session, tenant_id=tenant_id, phone=RAVI)
    google.by_hand(event_id, description=f"{RAVI}\nRavi's brother will collect the report")
    google.events[event_id]["updated"] = (datetime.now(UTC) + timedelta(seconds=5)).isoformat()
    assert await _push(tenant_id, row.id) == "written"
    assert "Ravi" not in str(google.events[event_id])
    assert RAVI not in str(google.events[event_id])
