"""What a client's own Google Calendar may and may not turn into a booking."""

from __future__ import annotations

import time
from datetime import UTC, datetime

import pytest
from apps.api.actions import credentials as creds
from apps.api.actions import execution, setups
from apps.api.actions import service as actions
from apps.api.appointments import calendar_sync, calls, events, service
from apps.api.db.session import tenant_session
from apps.workers.appointments import _tenant_calendars
from tests.appointments_calendar_test import _channel, _in_google, _push
from tests.appointments_calls_test import PERSON
from tests.appointments_support import RAVI, Calendar, clinic, google, held, soon, times
from tests.callback_dispatch_test import _daytime

__all__ = ["_daytime", "google"]

ZOOM = (
    "Join Zoom Meeting\nhttps://us06web.zoom.us/j/98765432101\n\nMeeting ID: 987 6543 2101\n\n"
    "One tap mobile\n+918071279440,,98765432101# India"
)


@pytest.mark.parametrize(
    ("title", "name"),
    [
        ("Ravi 45 9876543210", "Ravi 45"),
        ("Ravi (30) 98765 43210", "Ravi (30"),
        ("Ravi 9876543210 31 Dec", "Ravi 31 Dec"),
        ("Token 12 - 98765-43210 Ravi", "Token 12 - Ravi"),
    ],
)
def test_a_number_beside_an_age_or_a_token_is_still_found(title: str, name: str) -> None:
    event = events.read({"id": "x", "summary": title, **times(soon())})
    assert event is not None
    assert (event.phone_e164, event.name) == (RAVI, name)


@pytest.mark.parametrize("title", ["Order 1234567890", "Id 987 6543 2101", "GST 123456789012345"])
def test_other_figures_are_no_number(title: str) -> None:
    event = events.read({"id": "x", "summary": title, **times(soon())})
    assert event is not None and event.phone_e164 is None


async def test_a_video_meeting_in_the_calendar_is_nobody_s_booking(google: Calendar) -> None:
    """Its dial-in number is a meeting's, and would be rung as a person's reminder."""
    tenant_id, _, _ = await clinic(calendar=True)
    channel = await _channel(tenant_id)
    google.by_hand("zoom", summary="Review with the bank", description=ZOOM, **times(soon()))
    google.by_hand(
        "online",
        summary="Lakshmi",
        description=f"98765 43211\n{ZOOM}",
        **times(soon(clock="17:30")),
    )
    assert (await calendar_sync.pull(tenant_id, channel)).added == 1
    async with tenant_session(tenant_id) as session:
        (row,) = await service.of_day(session, soon().date())
    assert (row.name, row.phone_e164) == ("Lakshmi", "+919876543211")


async def test_a_repeating_event_cut_short_there_calls_off_the_rest(google: Calendar) -> None:
    """FAILS IF: visits taken out of a weekly event are written into the calendar again."""
    tenant_id, _, _ = await clinic(calendar=True)
    channel = await _channel(tenant_id)
    weekly = f"weekly_{soon():%Y%m%d}T110000Z"
    google.by_hand(weekly, summary=f"Ravi {RAVI}", **times(soon()))
    assert (await calendar_sync.pull(tenant_id, channel)).added == 1
    async with tenant_session(tenant_id) as session:
        (row,) = await service.of_day(session, soon().date())

    del google.events[weekly]
    google.by_hand("weekly", summary=f"Ravi {RAVI}", **times(soon(-7)))
    await calendar_sync.pull(tenant_id, channel)
    after = await held(tenant_id, row.id)
    assert (after.state, after.next_call_at) == ("cancelled", None)


async def test_what_the_desk_writes_on_an_event_is_not_said_on_a_call(google: Calendar) -> None:
    """A title may say what the visit is for, whoever wrote the booking first."""
    tenant_id, agent_id, _ = await clinic(calendar=True)
    row, event_id = await _in_google(tenant_id, google)
    channel = await _channel(tenant_id)

    async def asks_for() -> str | None:
        fresh = await held(tenant_id, row.id)
        ref = calls.CallRef(row.id, fresh.version, "reminder", 0)
        async with tenant_session(tenant_id) as session:
            return (await calls.what_for(session, ref, agent_id=agent_id))[1]

    assert await asks_for() == "Ravi"
    google.by_hand(event_id, **times(soon(3)))
    await calendar_sync.pull(tenant_id, channel)
    assert await asks_for() == "Ravi", "a move there leaves the name the desk typed"

    google.by_hand(event_id, summary="Ravi root canal", **times(soon(4)))
    await calendar_sync.pull(tenant_id, channel)
    assert (await held(tenant_id, row.id)).name == "Ravi root canal"
    assert await asks_for() is None

    async with tenant_session(tenant_id) as session:
        fresh = await service.get(session, row.id, lock=True)
        await service.edit(
            session, fresh, tenant_id=tenant_id, by=PERSON, sets={"name": "Ravi Kumar"}
        )
    assert await asks_for() == "Ravi Kumar"


async def test_one_cancelled_while_google_was_disconnected_leaves_the_calendar(
    google: Calendar,
) -> None:
    """FAILS IF: their slot stays taken there, and callers are told so."""
    tenant_id, _, account = await clinic(calendar=True)
    assert account is not None
    row, event_id = await _in_google(tenant_id, google)
    async with tenant_session(tenant_id) as session:
        assert await creds.delete_credential(session, credential_id=account)
    async with tenant_session(tenant_id) as session:
        await service.cancel(
            session,
            await service.get(session, row.id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
        )
        again = await creds.create_credential(
            session, tenant_id=tenant_id, kind="google_calendar", label="Desk", secret="refresh"
        )
        await actions.reconnect_lost(session, kind="google_calendar", credential_id=again.id)
    execution._ACCESS[(str(again.id), again.version)] = ("at", time.monotonic() + 3000, {})
    await _tenant_calendars(tenant_id, datetime.now(UTC))
    assert await _push(tenant_id, row.id) == "deleted"
    assert google.events[event_id]["status"] == "cancelled"


async def test_the_calendar_bookings_are_kept_in_is_in_use_with_no_agent_in_it(
    google: Calendar,
) -> None:
    """FAILS IF: Disconnect says "No agent uses it", and bookings then stop reaching Google."""
    tenant_id, _, account = await clinic(calendar=True)
    async with tenant_session(tenant_id) as session:
        (used,) = await setups.credential_usage(session)
    assert (used.credential_id, used.agents, used.bookings) == (account, (), True)
