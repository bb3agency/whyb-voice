"""Bookings kept the same here and in the client's Google Calendar (D-1333)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.appointments import calendar_sync, events, hook_routes, service
from apps.api.appointments import settings as own
from apps.api.compliance.deletion import request_erasure
from apps.api.compliance.export import subject_ref
from apps.api.db.session import tenant_session
from apps.api.main import app
from apps.workers.appointments import _tenant_calendars
from apps.workers.retention import _erase_appointments, execute_deletion_request
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.appointments_support import (
    RAVI,
    Calendar,
    book,
    clinic,
    clinic_calendar,
    google,
    held,
    history,
    soon,
    times,
)

__all__ = ["google"]

PERSON = service.Actor("person")


async def _channel(tenant_id: UUID) -> UUID:
    async with tenant_session(tenant_id) as session:
        (row_id,) = await calendar_sync.ensure_rows(session, tenant_id=tenant_id)
    return row_id


async def _push(tenant_id: UUID, row_id: UUID) -> str:
    return await calendar_sync.push(tenant_id, row_id, title="Appointment")


async def _in_google(tenant_id: UUID, google: Calendar) -> tuple[service.Row, str]:
    row = await book(tenant_id, soon())
    assert await _push(tenant_id, row.id) == "written"
    (event_id,) = google.events
    return await held(tenant_id, row.id), event_id


async def _move(tenant_id: UUID, row_id: UUID, starts_at: datetime) -> service.Row:
    async with tenant_session(tenant_id) as session:
        return await service.move(
            session,
            await service.get(session, row_id, lock=True),
            starts_at=starts_at,
            ends_at=starts_at + timedelta(minutes=30),
            tenant_id=tenant_id,
            by=PERSON,
        )


async def test_what_changes_here_changes_there(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    event = google.events[event_id]
    assert event["summary"] == "Ravi" and RAVI in event["description"]
    assert datetime.fromisoformat(event["start"]["dateTime"]) == soon()
    assert await _push(tenant_id, row.id) == "in_step"

    await _move(tenant_id, row.id, soon(3))
    assert await _push(tenant_id, row.id) == "written"
    assert datetime.fromisoformat(google.events[event_id]["start"]["dateTime"]) == soon(3)

    async with tenant_session(tenant_id) as session:
        await service.cancel(
            session,
            await service.get(session, row.id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
        )
    assert await _push(tenant_id, row.id) == "deleted"
    assert google.events[event_id]["status"] == "cancelled"


async def test_what_changes_there_changes_here(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    channel = await _channel(tenant_id)
    assert (await calendar_sync.pull(tenant_id, channel)).changed == 0, "our own write is no news"

    google.by_hand(event_id, **times(soon(3, "10:00")))
    assert (await calendar_sync.pull(tenant_id, channel)).changed == 1
    moved = await held(tenant_id, row.id)
    assert (moved.starts_at, moved.version) == (soon(3, "10:00"), row.version + 1)
    assert moved.next_call_at is not None and moved.next_call_at < moved.starts_at
    assert await _push(tenant_id, row.id) == "in_step", "the change is not sent back"
    assert (await calendar_sync.pull(tenant_id, channel)).changed == 0

    google.by_hand(event_id, summary="Ravi Kumar")
    await calendar_sync.pull(tenant_id, channel)
    assert (await held(tenant_id, row.id)).name == "Ravi Kumar"

    google.by_hand(event_id, status="cancelled")
    await calendar_sync.pull(tenant_id, channel)
    after = await held(tenant_id, row.id)
    assert (after.state, after.next_call_at) == ("cancelled", None)
    assert await history(tenant_id, row.id) == ["booked", "moved", "edited", "cancelled"]


async def test_changed_on_both_sides_the_later_change_stands(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    google.by_hand(event_id, **times(soon(4)))
    await _move(tenant_id, row.id, soon(3))
    assert await _push(tenant_id, row.id) == "written"
    assert datetime.fromisoformat(google.events[event_id]["start"]["dateTime"]) == soon(3)

    await _move(tenant_id, row.id, soon(5))
    google.by_hand(event_id, **times(soon(6)))
    google.events[event_id]["updated"] = (datetime.now(UTC) + timedelta(seconds=5)).isoformat()
    assert await _push(tenant_id, row.id) == "theirs"
    assert (await held(tenant_id, row.id)).starts_at == soon(6)


async def test_an_event_typed_there_is_a_booking_only_with_a_number(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    channel = await _channel(tenant_id)
    google.by_hand("typed", summary="Lakshmi 98765 43211", **times(soon()))
    google.by_hand("private", summary="Lunch with the bank", **times(soon()))
    pulled = await calendar_sync.pull(tenant_id, channel)
    assert (pulled.added, pulled.changed) == (1, 0)
    async with tenant_session(tenant_id) as session:
        (row,) = await service.of_day(session, soon().date())
    assert (row.name, row.phone_e164, row.source) == ("Lakshmi", "+919876543211", "calendar")
    assert row.call_kind == "reminder"
    assert (await calendar_sync.pull(tenant_id, channel)).added == 0
    assert google.events["typed"]["summary"] == "Lakshmi 98765 43211", "left as it was typed"

    async with tenant_session(tenant_id) as session:
        await own.save(session, tenant_id=tenant_id, changes={"take_new_events": False})
    google.by_hand("later", summary="Suresh 98765 43212", **times(soon()))
    assert (await calendar_sync.pull(tenant_id, channel)).added == 0


async def test_only_an_event_of_this_calendar_is_a_booking(google: Calendar) -> None:
    """FAILS IF: anybody who sends the business an invitation has its agent ring a number."""
    tenant_id, _, _ = await clinic(calendar=True)
    channel = await _channel(tenant_id)
    for said in ("needsAction", "tentative", "accepted"):
        google.by_hand(
            "asked",
            summary="Ravi 98480 01212",
            organizer={"email": "sender@example.com"},
            attendees=[{"email": "desk@example.com", "self": True, "responseStatus": said}],
            **times(soon()),
        )
        assert (await calendar_sync.pull(tenant_id, channel)).added == 0, said
    google.by_hand(
        "ours",
        summary="Sita 98480 01213",
        organizer={"email": "desk@example.com", "self": True},
        attendees=[{"email": "guest@example.com", "responseStatus": "needsAction"}],
        **times(soon()),
    )
    assert (await calendar_sync.pull(tenant_id, channel)).added == 1


async def test_a_copy_made_there_is_another_booking(google: Calendar) -> None:
    """FAILS IF: a copied event, which carries our mark, moves the booking it was copied from."""
    tenant_id, _, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    copied = {k: v for k, v in google.events[event_id].items() if k not in {"id", "start", "end"}}
    google.by_hand("copy", **copied, **times(soon(5)))
    assert (await calendar_sync.pull(tenant_id, await _channel(tenant_id))).added == 1
    assert (await held(tenant_id, row.id)).starts_at == soon()


async def test_google_away_or_refusing(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row = await book(tenant_id, soon())
    channel = await _channel(tenant_id)
    google.fails = 503
    for doing in (_push(tenant_id, row.id), calendar_sync.pull(tenant_id, channel)):
        with pytest.raises(calendar_sync.CalendarUnavailableError):
            await doing
    google.fails = 404
    await _push(tenant_id, row.id)
    assert (await held(tenant_id, row.id)).calendar_problem == "not_found"
    assert (await calendar_sync.pull(tenant_id, channel)).problem == "not_found"
    google.fails = None
    assert await _push(tenant_id, row.id) == "written"
    assert (await held(tenant_id, row.id)).calendar_problem is None


async def test_google_s_notice_reads_that_calendar_and_no_other(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    channel = await _channel(tenant_id)
    monkeypatch.setattr(calendar_sync, "_address", lambda: "https://api.example.in/hook")
    assert await calendar_sync.keep_channel(tenant_id, channel) == "made"
    assert await calendar_sync.keep_channel(tenant_id, channel) == "kept"
    async with tenant_session(tenant_id) as session:
        named, digest = (
            await session.execute(text("SELECT channel_id, token_hash FROM calendar_channels"))
        ).one()
        secret = "known-to-the-test"
        await session.execute(
            text("UPDATE calendar_channels SET token_hash = :h"),
            {"h": calendar_sync.hashed(secret)},
        )
    assert digest and secret not in digest
    queued: list[dict[str, str]] = []

    async def enqueue(job: str, payload: dict[str, str], **_: object) -> str:
        assert job == calendar_sync.PULL_JOB
        queued.append(payload)
        return "job"

    monkeypatch.setattr(hook_routes, "enqueue", enqueue)
    good = calendar_sync.token_for(tenant_id, secret)

    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://test") as http:

        async def notice(token: str, state: str = "exists", channel_id: str = str(named)) -> int:
            answered = await http.post(
                calendar_sync.HOOK_PATH,
                headers={
                    "X-Goog-Channel-ID": channel_id,
                    "X-Goog-Channel-Token": token,
                    "X-Goog-Resource-State": state,
                },
            )
            return answered.status_code

        assert await notice(good, "sync") == 204 and queued == []
        assert await notice(good) == 204
        assert queued == [{"tenant_id": str(tenant_id), "channel_row_id": str(channel)}]
        other, _, _ = await clinic()
        for token in (
            calendar_sync.token_for(tenant_id, "guessed"),
            calendar_sync.token_for(other, secret),
            "nonsense",
            "",
        ):
            assert await notice(token) == 404
        assert await notice(good, channel_id=str(uuid.uuid4())) == 404
        assert await notice(good, channel_id="x") == 404
    assert len(queued) == 1


def test_an_event_as_google_sends_it() -> None:
    assert events.read({"summary": "no id"}) is None
    whole_day = events.read({"id": "a", "summary": "98765 43210", "start": {"date": "2026-12-30"}})
    assert whole_day is not None and not events.is_booking(whole_day)
    gone = events.read({"id": "a", "status": "cancelled"})
    assert gone is not None and gone.cancelled and not events.is_booking(gone)
    noted = events.read(
        {"id": "a", "summary": "Ravi", "description": "<b>+91 98765-43210</b>", **times(soon())}
    )
    assert noted is not None and events.is_booking(noted)
    assert (noted.name, noted.phone_e164) == ("Ravi", RAVI)


async def test_a_calendar_connected_later_takes_the_bookings_already_made(
    google: Calendar,
) -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    assert row.credential_id is None
    made = await clinic_calendar(tenant_id)
    assert await _tenant_calendars(tenant_id, datetime.now(UTC)) == 1
    assert (await held(tenant_id, row.id)).credential_id == made
    assert await _push(tenant_id, row.id) == "written"
    assert len(google.events) == 1


async def test_an_erasure_calls_it_off_and_empties_the_event(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    google.by_hand("typed", summary="Ravi 98765 43210", **times(soon(4)))
    channel = await _channel(tenant_id)
    assert (await calendar_sync.pull(tenant_id, channel)).added == 1
    async with tenant_session(tenant_id) as session:
        assert await _erase_appointments(session, tenant_id=tenant_id, phone=RAVI) == 2
    after = await held(tenant_id, row.id)
    assert (after.state, after.phone_e164, after.name, after.next_call_at) == (
        "cancelled",
        None,
        None,
        None,
    )
    assert await _push(tenant_id, row.id) == "deleted"
    assert google.events[event_id]["status"] == "cancelled"
    # The client's own event is theirs, and is not brought in again.
    assert google.events["typed"]["status"] == "confirmed"
    pulled = await calendar_sync.pull(tenant_id, channel)
    assert (pulled.added, pulled.changed) == (0, 0)


async def test_an_event_we_had_not_read_yet_does_not_bring_an_erased_person_in(
    google: Calendar,
) -> None:
    """The visits of a repeating event come into reach one by one, and each is an event of its
    own: the erasure emptied only those we held. FAILS IF: the next one books, and rings, them."""
    tenant_id, _, _ = await clinic(calendar=True)
    channel = await _channel(tenant_id)
    written = datetime.now(UTC) - timedelta(days=30)
    google.by_hand(
        "visit_9", summary="Ravi 98765 43210", created=written.isoformat(), **times(soon(4))
    )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO deletion_requests (id, tenant_id, phone_e164, subject_ref, scope, "
                "requested_at, completed_at, created_at) "
                "VALUES (:id, :t, NULL, :ref, 'all', now(), now(), now())"
            ),
            {"id": uuid.uuid4(), "t": tenant_id, "ref": subject_ref(RAVI)},
        )
    assert (await calendar_sync.pull(tenant_id, channel)).added == 0
    # Somebody else's is read, and so is one written down for the same person since.
    google.by_hand("other", summary="Lakshmi 98765 43211", **times(soon(4, "11:00")))
    later = datetime.now(UTC) + timedelta(minutes=1)
    google.by_hand("since", summary="Ravi 98765 43210", created=later.isoformat(), **times(soon(5)))
    assert (await calendar_sync.pull(tenant_id, channel)).added == 2


async def test_an_erasure_made_while_the_calendar_is_read_is_seen_by_that_read(
    google: Calendar, monkeypatch: pytest.MonkeyPatch
) -> None:
    """The read holds its bookings unseen until it ends, seconds later, so an erasure that runs
    meanwhile finds nothing to empty. FAILS IF: they are then booked under the certificate."""
    tenant_id, _, _ = await clinic(calendar=True)
    channel = await _channel(tenant_id)
    written = (datetime.now(UTC) - timedelta(days=3)).isoformat()
    google.by_hand("typed", summary="Ravi 98765 43210", created=written, **times(soon(4)))
    real = calendar_sync._missing

    async def meanwhile(*args: Any, **kwargs: Any) -> int:
        async with tenant_session(tenant_id) as other:
            made = await request_erasure(other, tenant_id=tenant_id, phone_e164=RAVI)
        ids = {"tenant_id": str(tenant_id), "request_id": str(made.id)}
        await execute_deletion_request({}, ids)
        return await real(*args, **kwargs)

    with monkeypatch.context() as during:
        during.setattr(calendar_sync, "_missing", meanwhile)
        with pytest.raises(calendar_sync.CalendarUnavailableError):
            await calendar_sync.pull(tenant_id, channel)
    assert (await calendar_sync.pull(tenant_id, channel)).added == 0
    async with tenant_session(tenant_id) as session:
        assert await service.of_day(session, soon(4).date()) == []


async def test_an_event_still_in_their_calendar_does_not_bring_an_erased_person_back(
    google: Calendar,
) -> None:
    """FAILS IF: the client touching their own event books, and rings, the person who was
    erased."""
    tenant_id, _, _ = await clinic(calendar=True)
    google.by_hand("typed", summary="Ravi 98765 43210", **times(soon(4)))
    channel = await _channel(tenant_id)
    assert (await calendar_sync.pull(tenant_id, channel)).added == 1
    async with tenant_session(tenant_id) as session:
        (row,) = await service.of_day(session, soon(4).date())
        assert await _erase_appointments(session, tenant_id=tenant_id, phone=RAVI) == 1
    google.by_hand("typed", summary="Ravi 98765 43210, first visit", **times(soon(5)))
    pulled = await calendar_sync.pull(tenant_id, channel)
    assert (pulled.added, pulled.changed) == (0, 0)
    after = await held(tenant_id, row.id)
    assert (after.state, after.phone_e164, after.name, after.next_call_at) == (
        "cancelled",
        None,
        None,
        None,
    )


async def test_an_event_put_back_in_the_calendar_is_booked_again(google: Calendar) -> None:
    tenant_id, _, _ = await clinic(calendar=True)
    google.by_hand("typed", summary="Ravi 98765 43210", **times(soon(4)))
    channel = await _channel(tenant_id)
    await calendar_sync.pull(tenant_id, channel)
    async with tenant_session(tenant_id) as session:
        (row,) = await service.of_day(session, soon(4).date())
    google.by_hand("typed", status="cancelled")
    await calendar_sync.pull(tenant_id, channel)
    assert (await held(tenant_id, row.id)).state == "cancelled"
    google.by_hand("typed", status="confirmed")
    await calendar_sync.pull(tenant_id, channel)
    assert (await held(tenant_id, row.id)).state == "booked"


async def test_an_erased_persons_event_is_emptied_once_google_answers_again(
    google: Calendar,
) -> None:
    """FAILS IF: Google was away when somebody was erased, their booking is over, and their name
    and number stay in the event for good."""
    tenant_id, _, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE appointments SET state = 'arrived', arrived_at = now(), "
                "starts_at = now() - interval '2 hours', ends_at = now() - interval '1 hour' "
                "WHERE id = :id"
            ),
            {"id": row.id},
        )
        await _erase_appointments(session, tenant_id=tenant_id, phone=RAVI)
    google.fails = 503
    with pytest.raises(calendar_sync.CalendarUnavailableError):
        await _push(tenant_id, row.id)
    google.fails = None
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE appointments SET updated_at = now() - interval '1 hour'")
        )
        await session.execute(text("DELETE FROM outbox_messages WHERE job = 'push_appointment'"))
    await _tenant_calendars(tenant_id, datetime.now(UTC))
    async with tenant_session(tenant_id) as session:
        queued = await session.scalar(
            text(
                "SELECT count(*) FROM outbox_messages WHERE job = 'push_appointment' "
                "AND payload->>'appointment_id' = :id"
            ),
            {"id": str(row.id)},
        )
    assert queued == 1
    assert await _push(tenant_id, row.id) == "written"
    assert "Ravi" not in str(google.events[event_id])
    assert RAVI not in str(google.events[event_id])
