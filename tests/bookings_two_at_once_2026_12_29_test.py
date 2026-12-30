"""Bookings when two things happen at once, or one stops half-way."""

from __future__ import annotations

import asyncio
import time
import uuid
from datetime import UTC, datetime
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import credentials as creds
from apps.api.actions import execution
from apps.api.actions import service as actions
from apps.api.appointments import calendar_sync, routes, service
from apps.api.appointments import settings as own
from apps.api.compliance import service as compliance
from apps.api.copilot.appointment_actions import APPOINTMENTS_LIST
from apps.api.copilot.tools import ToolContext
from apps.api.db.session import tenant_session
from apps.api.tenancy import own_words
from apps.api.tenancy.own_words import OwnWords
from apps.workers import appointments as calendar_jobs
from apps.workers import callbacks as dialler
from apps.workers.appointments import (
    _tenant_calendars,
    appointment_tick,
    bookings_catch_up,
    pull_calendar,
)
from apps.workers.callbacks import dispatch_due_callbacks
from apps.workers.retention import _erase_appointments, execute_deletion_request
from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.appointments_calendar_test import PERSON, _channel, _in_google, _push
from tests.appointments_calls_test import _ends, _ring, _says
from tests.appointments_routes_test import BASE
from tests.appointments_support import (
    RAVI,
    Calendar,
    book,
    clinic,
    clinic_calendar,
    google,
    held,
    soon,
    times,
)
from tests.bookings_on_a_call_test import _agent_books
from tests.business_profile_test import _owner
from tests.callback_dispatch_test import _daytime
from tests.lead_columns_test import _client
from tests.two_at_once import beside

__all__ = ["_daytime", "google"]


async def _cancel(tenant_id: UUID, row_id: UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await service.cancel(
            session,
            await service.get(session, row_id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
        )


async def _saved_and_not_told(tenant_id: UUID, google: Calendar, row_id: UUID) -> None:
    """Google makes the event and its answer never reaches us."""
    answer = google._insert

    def lost(sent: dict[str, Any]) -> httpx.Response:
        answer(sent)
        raise httpx.ReadTimeout("no answer")

    with pytest.MonkeyPatch.context() as patch:
        patch.setattr(google, "_insert", lost)
        with pytest.raises(calendar_sync.CalendarUnavailableError):
            await _push(tenant_id, row_id)
    assert (await held(tenant_id, row_id)).event_id is None


async def test_one_cancelled_before_google_told_us_it_was_made_is_taken_out_of_the_calendar(
    google: Calendar,
) -> None:
    """FAILS IF: the event stays in the calendar, and the next read of it books, and rings, the
    person who cancelled."""
    tenant_id, _, _ = await clinic(calendar=True)
    row = await book(tenant_id, soon())
    await _saved_and_not_told(tenant_id, google, row.id)
    await _cancel(tenant_id, row.id)
    await _push(tenant_id, row.id)
    (event,) = google.events.values()
    await calendar_sync.pull(tenant_id, await _channel(tenant_id))
    after = await held(tenant_id, row.id)
    assert (event["status"], after.state, after.next_call_at) == ("cancelled", "cancelled", None)


async def test_one_erased_before_google_told_us_it_was_made_is_taken_out_of_the_calendar(
    google: Calendar,
) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row = await book(tenant_id, soon())
    await _saved_and_not_told(tenant_id, google, row.id)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("DELETE FROM outbox_messages"))
        assert await _erase_appointments(session, tenant_id=tenant_id, phone=RAVI) == 1
        told = await session.scalar(
            text("SELECT count(*) FROM outbox_messages WHERE job = 'push_appointment'")
        )
    assert told == 1
    await _push(tenant_id, row.id)
    (event,) = google.events.values()
    assert event["status"] == "cancelled"


@pytest.mark.parametrize("deleted", [False, True])
async def test_what_the_desk_changed_while_google_was_disconnected_stands(
    google: Calendar, deleted: bool
) -> None:
    """FAILS IF: connecting the same account again writes our older time over the desk's later
    one, or puts back a booking the desk took out, and the person is rung for it."""
    tenant_id, _, account = await clinic(calendar=True)
    assert account is not None
    row, event_id = await _in_google(tenant_id, google)
    async with tenant_session(tenant_id) as session:
        assert await creds.delete_credential(session, credential_id=account)
    google.by_hand(event_id, **({"status": "cancelled"} if deleted else times(soon(3))))
    await clinic_calendar(tenant_id)
    await _tenant_calendars(tenant_id, datetime.now(UTC))
    await _push(tenant_id, row.id)
    await calendar_sync.pull(tenant_id, await _channel(tenant_id))
    after = await held(tenant_id, row.id)
    if deleted:
        assert after.state == "cancelled"
        assert [e["status"] for e in google.events.values()] == ["cancelled"]
    else:
        assert after.starts_at == soon(3)
        assert datetime.fromisoformat(google.events[event_id]["start"]["dateTime"]) == soon(3)


async def test_an_event_google_makes_after_all_does_not_book_them_again(google: Calendar) -> None:
    """FAILS IF: a request given up on lands after the cancelling was sent, and the next read of
    the calendar books, and rings, the person who cancelled."""
    tenant_id, _, _ = await clinic(calendar=True)
    row = await book(tenant_id, soon())
    await _saved_and_not_told(tenant_id, google, row.id)
    late, google.events = google.events, {}
    await _cancel(tenant_id, row.id)
    assert await _push(tenant_id, row.id) == "never_there"
    google.events = late
    channel = await _channel(tenant_id)
    assert (await calendar_sync.pull(tenant_id, channel)).changed == 0
    assert await _push(tenant_id, row.id) == "deleted"
    assert (await held(tenant_id, row.id)).state == "cancelled"


async def _told(tenant_id: UUID, lead_id: UUID | None) -> list[tuple[str, str]]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text(
                "SELECT event_type, data->>'status' FROM integration_events "
                "WHERE data->>'lead_id' = :l ORDER BY created_at, id"
            ),
            {"l": str(lead_id)},
        )
        return [(str(r[0]), str(r[1])) for r in rows]


async def test_a_clients_crm_hears_every_stage_a_booking_gives_the_person_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def words(*_: object) -> OwnWords:
        return OwnWords(arrived_is_won=True)

    monkeypatch.setattr(own_words, "words_for", words)
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    made = [("lead.created", "new"), ("lead.updated", "hot")]
    assert await _told(tenant_id, row.lead_id) == made
    await book(tenant_id, soon(3))
    assert await _told(tenant_id, row.lead_id) == made, "the same stage is no news"

    # Pressed by mistake and taken back: they are not left as somebody who came.
    for arrived in (True, False):
        async with tenant_session(tenant_id) as session:
            await service.mark_arrived(
                session,
                await service.get(session, row.id, lock=True),
                arrived=arrived,
                tenant_id=tenant_id,
                by=PERSON,
            )
    assert await _told(tenant_id, row.lead_id) == [
        *made,
        ("lead.updated", "won"),
        ("lead.updated", "hot"),
    ]


async def test_a_change_made_there_while_we_were_reading_is_read_too(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: Google's notice of it finds the calendar being read, and is dropped: that list was
    made before the change, and nobody asks again until the timer."""
    tenant_id, _, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    channel = await _channel(tenant_id)
    listed = calendar_sync._listed

    async def meanwhile(*args: Any, **kwargs: Any) -> Any:
        found = await listed(*args, **kwargs)
        google.by_hand(event_id, **times(soon(3)))
        with pytest.raises(Retry):
            await pull_calendar(
                {"job_try": 1}, {"tenant_id": str(tenant_id), "channel_row_id": str(channel)}
            )
        return found

    with monkeypatch.context() as patch:
        patch.setattr(calendar_sync, "_listed", meanwhile)
        await calendar_sync.pull(tenant_id, channel)
    assert (await calendar_sync.pull(tenant_id, channel)).changed == 1
    assert (await held(tenant_id, row.id)).starts_at == soon(3)
    assert (await calendar_sync.pull(tenant_id, row.id)).changed == 0, "no such calendar"


async def test_reminders_stopped_with_the_credit_go_out_once_it_is_topped_up(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a day's notice, the credit out for an evening, and nobody booked for tomorrow is
    ever rung, with the page still saying calls are stopped."""
    tenant_id, _, _ = await clinic(reminder_minutes=1440, tries=0)
    row = await book(tenant_id, soon(3))
    stopped = True

    async def blockers(*_: object, **__: object) -> list[tuple[str, str]]:
        return [("no_credits", "No credit.")] if stopped else []

    monkeypatch.setattr(compliance, "account_dial_blockers", blockers)
    assert (await _ring(tenant_id, row.id))["dialled"] == 0
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE scheduled_callbacks SET requested_at = now() - interval '3 hours'")
        )
    await dispatch_due_callbacks(tenant_id, slots=5)
    await appointment_tick({})
    assert (await held(tenant_id, row.id)).no_call_reason == "account"
    await bookings_catch_up({})
    assert (await held(tenant_id, row.id)).no_call_reason == "account", "still out of credit"

    stopped = False
    await bookings_catch_up({})
    again = await held(tenant_id, row.id)
    assert (again.no_call_reason, again.next_call_at) == (None, row.next_call_at)
    assert (await _ring(tenant_id, row.id))["dialled"] == 1


async def test_a_day_with_more_bookings_than_the_page_shows_counts_them_all(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a day of 1,000 says 500, and the ones left out are the ones still to come."""
    monkeypatch.setattr(service, "DAY_LIMIT", 2)
    tenant_id, _, _ = await clinic()
    owner = await _owner(tenant_id)
    first, *later = [
        await book(tenant_id, soon(clock=f"{12 + n}:00"), phone=f"+91987654321{n}")
        for n in range(3)
    ]
    async with tenant_session(tenant_id) as session:
        await service.mark_arrived(
            session,
            await service.get(session, first.id, lock=True),
            arrived=True,
            tenant_id=tenant_id,
            by=PERSON,
        )
        context = ToolContext(tenant_id=tenant_id, role="client_owner")
        said = await APPOINTMENTS_LIST.run(session, context, {"day": f"{soon():%Y-%m-%d}"})
    assert "3 booked" in said
    async with _client() as http:
        shown = await http.get(BASE, params={"day": f"{soon():%Y-%m-%d}"}, headers=owner)
    body = shown.json()
    assert (body["counts"]["total"], body["counts"]["arrived"]) == (3, 1)
    assert [item["id"] for item in body["items"]] == [str(row.id) for row in later]


async def test_nobody_is_rung_for_a_booking_cancelled_while_the_gate_was_deciding(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    decide = compliance.check_dispatch

    async def slowly(*args: Any, **kwargs: Any) -> compliance.DispatchDecision:
        decision = await decide(*args, **kwargs)
        await _cancel(tenant_id, row.id)
        return decision

    monkeypatch.setattr(dialler, "check_dispatch", slowly)
    assert (await _ring(tenant_id, row.id))["dialled"] == 0
    async with tenant_session(tenant_id) as session:
        placed = await session.scalar(text("SELECT count(*) FROM calls"))
        left = await session.scalar(text("SELECT status FROM scheduled_callbacks"))
    assert (placed, left) == (0, "cancelled")


async def test_a_call_about_the_old_time_is_no_answer_to_the_new_one() -> None:
    """FAILS IF: somebody given the time they asked for on the call reads "No clear answer"."""
    tenant_id, agent_id, _ = await clinic()
    row = await book(tenant_id, soon())
    await _ring(tenant_id, row.id)
    await _says(tenant_id, agent_id, answer="new_time", time="6:00 pm", day=f"{soon(4):%Y-%m-%d}")
    await _ends(tenant_id, spoke=True)
    asked = await held(tenant_id, row.id)
    assert (asked.state, asked.wanted_at) == ("wants_time", soon(4, "18:00"))
    async with tenant_session(tenant_id) as session:
        assert (await routes._one(session, asked)).last_call is not None
        moved = await service.move(
            session,
            await service.get(session, row.id, lock=True),
            starts_at=soon(4, "18:00"),
            ends_at=soon(4, "18:30"),
            tenant_id=tenant_id,
            by=PERSON,
        )
        shown = await routes._one(session, moved)
    assert (shown.state, shown.last_call) == ("booked", None)


async def test_bookings_a_calendar_refuses_do_not_keep_the_others_from_being_sent(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: an account Google no longer lets us in to holds many bookings, and one that
    missed its turn in the account used now is never sent."""
    monkeypatch.setattr(calendar_jobs, "SENT_AGAIN_AT_ONCE", 1)
    tenant_id, _, _ = await clinic(calendar=True)
    refused = await book(tenant_id, soon())
    waiting = await book(tenant_id, soon(3))
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE appointments SET updated_at = now() - interval '1 hour', "
                "calendar_problem = CASE WHEN id = :id THEN 'reconnect' END"
            ),
            {"id": refused.id},
        )
    sent: list[str] = []

    async def queued(_session: Any, *, job: str, payload: dict[str, str]) -> None:
        sent.append(payload["appointment_id"])

    monkeypatch.setattr(calendar_jobs, "enqueue_outbox", queued)
    await _tenant_calendars(tenant_id, datetime.now(UTC))
    assert sent == [str(waiting.id)]


async def test_one_slot_asked_for_by_several_callers_at_once_is_one_person_s(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    answer = Calendar.__call__

    def busy_with_its_events(self: Calendar, request: httpx.Request) -> httpx.Response:
        self.busy = [
            {"start": event["start"]["dateTime"], "end": event["end"]["dateTime"]}
            for event in self.events.values()
        ]
        return answer(self, request)

    monkeypatch.setattr(Calendar, "__call__", busy_with_its_events)
    tenant_id, agent_id, account = await clinic(calendar=True)
    assert account is not None
    await book(tenant_id, soon())
    at = soon(3, "11:00")
    wants: dict[str, Any] = {
        "answer": "new_time",
        "day": f"{at:%Y-%m-%d}",
        "time": "11:00 am",
        "confirmed": "yes",
    }
    moved, *booked = await asyncio.gather(
        _says(tenant_id, agent_id, **wants),
        _agent_books(tenant_id, account, agent_id, at),
        _agent_books(tenant_id, account, agent_id, at),
    )
    assert [moved.status, *booked].count("booked") + (moved.status == "moved") == 1


async def test_one_phone_with_two_bookings_is_asked_which_before_either_is_changed() -> None:
    """FAILS IF: the son cancels his own visit from the family's phone and his mother's, which
    comes first, is the one cancelled; or asking twice cancels both."""
    tenant_id, agent_id, _ = await clinic()
    hers, his = await book(tenant_id, soon()), await book(tenant_id, soon(3), name="Kiran")
    call = uuid.uuid4()
    theirs = {"day": f"{soon(3):%Y-%m-%d}", "time": "4:30 PM"}

    asked = await _says(tenant_id, agent_id, call_id=call, answer="cancel")
    assert asked.status == "which_one"
    assert all(f"{at:%Y-%m-%d}" in asked.say for at in (soon(), soon(3)))
    assert "Ravi" not in asked.say and "Kiran" not in asked.say

    done = await _says(tenant_id, agent_id, call_id=call, answer="cancel", **theirs)
    assert done.status == "cancelled"
    again = await _says(tenant_id, agent_id, call_id=call, answer="cancel", confirmed="yes")
    assert again.status == "already_cancelled"
    assert (await held(tenant_id, his.id)).state == "cancelled"
    assert (await held(tenant_id, hers.id)).state == "booked"
    # The other one, once they name it; and on another call there is only one to mean.
    now = {"day": f"{soon():%Y-%m-%d}"}
    assert (await _says(tenant_id, agent_id, call_id=call, answer="coming", **now)).status == (
        "coming"
    )
    assert (await _says(tenant_id, agent_id, answer="ask")).status == "tell_time"


async def test_a_new_time_is_for_the_booking_they_named() -> None:
    tenant_id, agent_id, _ = await clinic()
    first, second = await book(tenant_id, soon()), await book(tenant_id, soon(3))
    call = uuid.uuid4()
    wants = {"answer": "new_time", "day": f"{soon(5):%Y-%m-%d}", "time": "11:00 AM"}
    assert (await _says(tenant_id, agent_id, call_id=call, **wants)).status == "which_one"
    named = {"answer": "ask", "day": f"{soon(3):%Y-%m-%d}", "time": "4:30 PM"}
    assert (await _says(tenant_id, agent_id, call_id=call, **named)).status == "tell_time"
    assert (await _says(tenant_id, agent_id, call_id=call, **wants)).status == "asked"
    assert (await held(tenant_id, second.id)).wanted_at == soon(5, "11:00")
    assert (await held(tenant_id, first.id)).state == "booked"


async def test_google_disconnected_and_connected_again_keeps_the_bookings_as_before(
    google: Calendar,
) -> None:
    """What we tell an owner to do when Google stops letting us in. FAILS IF: their bookings then
    quietly stop reaching the calendar they had chosen."""
    tenant_id, _, account = await clinic(calendar=True, reminder_minutes=60)
    assert account is not None
    row, event_id = await _in_google(tenant_id, google)
    async with tenant_session(tenant_id) as session:
        assert await creds.delete_credential(session, credential_id=account)
        again = await creds.create_credential(
            session,
            tenant_id=tenant_id,
            kind="google_calendar",
            label="desk@example.in",
            secret="refresh",
        )
        await actions.reconnect_lost(session, kind="google_calendar", credential_id=again.id)
        now = await own.resolve(session, tenant_id=tenant_id)
    assert now.calendar == own.CalendarRef(again.id, "primary")
    assert now.figures.reminder_minutes == 60
    execution._ACCESS[(str(again.id), again.version)] = ("at", time.monotonic() + 3000, {})
    await _tenant_calendars(tenant_id, datetime.now(UTC))
    assert await _push(tenant_id, row.id) == "written"
    assert list(google.events) == [event_id], "the same event, not a second one"


async def test_a_first_calendar_connected_is_not_chosen_for_them(google: Calendar) -> None:
    tenant_id, _, _ = await clinic()
    await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        made = await creds.create_credential(
            session, tenant_id=tenant_id, kind="google_calendar", label="Mine", secret="refresh"
        )
        await actions.reconnect_lost(session, kind="google_calendar", credential_id=made.id)
        assert (await own.resolve(session, tenant_id=tenant_id)).calendar is None


async def test_somebody_is_erased_while_the_desk_puts_their_booking_right() -> None:
    """FAILS IF: the erasure holds the person's record and waits for the booking, which the desk
    holds while it waits for the record: the desk's save is refused, or the erasure stops and
    waits for the next look at stalled ones."""
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    async with _client() as http:
        filed = await http.post(
            "/v1/compliance/deletion-requests",
            json={"phone": RAVI},
            headers=await _owner(tenant_id),
        )
    job = {"tenant_id": str(tenant_id), "request_id": filed.json()["request_id"]}
    found: list[service.Row] = []

    async def opened(session: AsyncSession) -> None:
        found.append(await service.get(session, row.id, lock=True))

    async def saved(session: AsyncSession) -> None:
        await service.edit(
            session,
            found[0],
            tenant_id=tenant_id,
            by=PERSON,
            sets={"phone_e164": "+919876512345"},
        )

    outcome = await beside(tenant_id, opened, lambda: execute_deletion_request({}, job), then=saved)
    assert outcome.startswith("erased")
    assert (await held(tenant_id, row.id)).phone_e164 == "+919876512345"
    async with tenant_session(tenant_id) as session:
        left = await session.scalar(
            text("SELECT count(*) FROM leads WHERE phone_e164 = :p"), {"p": RAVI}
        )
    assert left == 0
