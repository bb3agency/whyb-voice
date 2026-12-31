"""A clinic's days across the year's end: what the desk pastes, and what every place then says."""

from __future__ import annotations

from datetime import UTC, date, datetime, time, timedelta
from uuid import UUID, uuid4

import pytest
from apps.api.appointments import calendar_sync, calls, lists, service
from apps.api.appointments.rules import Figures, reminder_at
from apps.api.campaigns.list_table import from_text
from apps.api.crm import attention
from apps.api.crm.lead_definition import BECAME_LEADS_SQL
from apps.api.db.session import tenant_session
from apps.workers.appointments import appointment_tick
from apps.workers.pipeline import _withdraw_goal_stage
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.appointments_calendar_test import _channel
from tests.appointments_calls_test import _ring
from tests.appointments_routes_test import BASE
from tests.appointments_support import RAVI, Calendar, book, clinic, google, held, soon, times
from tests.business_profile_test import _owner
from tests.callback_dispatch_test import _daytime
from tests.lead_columns_test import _client
from whyb_shared.calling_window import IST

__all__ = ["_daytime", "google"]

#: Tuesday, with the list for that day.
NOW = datetime(2026, 12, 29, 8, 30, tzinfo=IST)


def _read(text: str) -> tuple[list[tuple[str | None, str]], list[str]]:
    found = lists.read(from_text(text), now=NOW, day=date(2026, 12, 29), person="patient")
    return (
        [(b.name, f"{b.starts_at.astimezone(IST):%d %b %Y %H:%M}") for b in found.bookings],
        [one.why for one in found.left_out],
    )


@pytest.mark.parametrize(
    ("line", "booked"),
    [
        ("11 am Baby Anil 9876543212", ("Baby Anil", "29 Dec 2026 11:00")),
        ("1 Jan 11 am Hari Rao 9876543212", ("Hari Rao", "01 Jan 2027 11:00")),
        ("2 January Hari Rao 9876543212 4 pm", ("Hari Rao", "02 Jan 2027 16:00")),
        ("12 noon Hari Rao 9876543212", ("Hari Rao", "29 Dec 2026 12:00")),
        ("Hari Rao - 98765 43212 - 10 am", ("Hari Rao", "29 Dec 2026 10:00")),
        ("5:15 pm - 98765 43212 - Hari Rao", ("Hari Rao", "29 Dec 2026 17:15")),
        # A row's own number still goes, whatever name follows it.
        ("12 Mary George 5 pm 9876543212", ("Mary George", "29 Dec 2026 17:00")),
        ("1. June Thomas 4 pm 9876543212", ("June Thomas", "29 Dec 2026 16:00")),
    ],
)
def test_a_line_keeps_its_hour_and_its_day(line: str, booked: tuple[str, str]) -> None:
    """FAILS IF: "1 Jan 11 am" loses its 1 as the row's number, and the person is rung this
    morning about a visit on New Year's Day."""
    assert _read(f"{line}\nSita 9876543211 6 pm") == (
        [booked, ("Sita", "29 Dec 2026 18:00")],
        [],
    )


def test_a_day_written_over_rows_is_theirs() -> None:
    text = (
        "Tuesday 29 Dec\n4 pm Ravi 9876543210\nWed 30 Dec\n10 am Asha 9876543211\n"
        "31/12/2026\n11 am Uma 9876543212\nSat 2 Jan\n4 pm Om 9876543213"
    )
    assert _read(text) == (
        [
            ("Ravi", "29 Dec 2026 16:00"),
            ("Asha", "30 Dec 2026 10:00"),
            ("Uma", "31 Dec 2026 11:00"),
            ("Om", "02 Jan 2027 16:00"),
        ],
        [],
    )
    assert _read("Appointments for tomorrow\n10 am Ravi 9876543210") == (
        [("Ravi", "30 Dec 2026 10:00")],
        [],
    )


def test_under_another_weekday_alone_nobody_is_put_on_the_day_on_screen() -> None:
    text = "Tue\n4 pm Ravi 9876543210\nFriday\n10 am Asha 9876543211\n1/1 11 am Uma 9876543212"
    assert _read(text) == (
        [("Ravi", "29 Dec 2026 16:00"), ("Uma", "01 Jan 2027 11:00")],
        ["no_day"],
    )


def test_somebody_with_no_number_gives_nobody_else_their_day() -> None:
    text = "5 pm Ravi 9876543210\nSita 2 Jan\n6 pm Uma 9876543212"
    assert _read(text) == (
        [("Ravi", "29 Dec 2026 17:00"), ("Uma", "29 Dec 2026 18:00")],
        ["no_phone"],
    )


@pytest.mark.parametrize(
    ("talked", "starts", "told"),
    [
        # Before calls open, for that morning: the reminder would ring them ten minutes later.
        ("29 08:50", "29 10:15", True),
        ("29 10:00", "29 11:30", True),
        # The night before, and long enough ahead: they are reminded in the morning.
        ("29 21:30", "30 10:30", False),
        ("29 08:50", "29 16:30", False),
        ("29 12:00", "30 10:15", False),
    ],
)
def test_somebody_who_took_a_time_before_nine_is_not_rung_at_nine(
    talked: str, starts: str, told: bool
) -> None:
    """FAILS IF: somebody books at 8:50 for 10:15 and their phone rings at 9 to remind them."""
    figures = Figures(
        reminder_on=True,
        reminder_minutes=120,
        evening_at=time(19),
        tries=1,
        retry_minutes=20,
        late_on=False,
        late_minutes=10,
        after_talk_minutes=180,
    )

    def at(words: str) -> datetime:
        return datetime.strptime(f"2026-12-{words}", "%Y-%m-%d %H:%M").replace(tzinfo=IST)

    goes = reminder_at(at(starts), figures, now=at(talked), talked_at=at(talked))
    assert (goes is None) is told


@pytest.mark.parametrize(
    ("wanted_in", "listed"),
    [(timedelta(hours=26), True), (None, True), (-timedelta(minutes=5), False)],
)
async def test_another_time_asked_for_on_the_late_call_waits_for_the_owner(
    wanted_in: timedelta | None, listed: bool
) -> None:
    """FAILS IF: ten minutes after their time somebody says "tomorrow at 11 instead", and Needs
    attention and the bell never tell the owner."""
    tenant_id, _, _ = await clinic()
    row, now = await book(tenant_id, soon()), datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE appointments SET starts_at = :at WHERE id = :id"),
            {"at": now - timedelta(minutes=12), "id": row.id},
        )
    row = await held(tenant_id, row.id)
    async with tenant_session(tenant_id) as session:
        await service.wants_time(
            session,
            row,
            wanted_at=None if wanted_in is None else now + wanted_in,
            words=None,
            tenant_id=tenant_id,
            by=service.Actor("caller"),
        )
    async with tenant_session(tenant_id) as session:
        found = await attention.bookings_waiting(session)
    assert [item.id for item in found.items] == ([str(row.id)] if listed else [])


async def _rung_already(session: AsyncSession, tenant_id: UUID, agent_id: UUID) -> None:
    """One of the three calls a person may get in a day, two hours ago."""
    await session.execute(
        text(
            "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
            "status, from_e164, to_e164, created_at, updated_at) VALUES "
            "(gen_random_uuid(), :t, :a, gen_random_uuid()::text, 'outbound', "
            "'no_answer', '+918000000001', :p, now() - interval '2 hours', now())"
        ),
        {"t": tenant_id, "a": agent_id, "p": RAVI},
    )


@pytest.mark.parametrize(("starts_in", "why"), [(3, "too_late"), (30, None)])
async def test_a_reminder_that_has_to_wait_past_the_time_says_so(
    starts_in: int, why: str | None
) -> None:
    """FAILS IF: somebody rung three times about today's visit moves it to tomorrow morning, may
    not be rung again before it, and the page goes on as if a reminder were coming."""
    tenant_id, agent_id, _ = await clinic()
    row = await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE appointments SET starts_at = now() + make_interval(hours => :h)"),
            {"h": starts_in},
        )
        for _ in range(3):
            await _rung_already(session, tenant_id, agent_id)
    assert (await _ring(tenant_id, row.id))["dialled"] == 0
    await appointment_tick({})
    async with _client() as http:
        shown = await http.get(f"{BASE}/{row.id}", headers=await _owner(tenant_id))
    assert (shown.json()["next_call"], shown.json()["no_call_reason"]) == (None, why)
    assert (await held(tenant_id, row.id)).state == "booked"


async def test_a_late_call_still_comes_after_a_reminder_nobody_could_make() -> None:
    """FAILS IF: the desk that has late visitors rung loses that call too, or it is held to the
    time of the visit, which a late call comes after."""
    tenant_id, agent_id, _ = await clinic(late_on=True, late_minutes=10)
    row = await book(tenant_id, soon())
    # At noon or at six, whichever comes next: in calling hours, and before the day's limit lifts.
    soonest = datetime.now(IST) + timedelta(hours=1)
    today = soonest.replace(minute=0, second=0, microsecond=0)
    visits = (today.replace(hour=h) + timedelta(days=d) for d in (0, 1) for h in (12, 18))
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE appointments SET starts_at = :at"),
            {"at": next(at for at in visits if at >= soonest)},
        )
        for _ in range(3):
            await _rung_already(session, tenant_id, agent_id)
    assert (await _ring(tenant_id, row.id))["dialled"] == 0
    await appointment_tick({})
    after = await held(tenant_id, row.id)
    assert (after.call_kind, after.no_call_reason, after.next_call_at is None) == (
        "late",
        None,
        False,
    )
    late = calls.CallRef(appointment_id=row.id, version=after.version, kind="late", attempt=0)
    async with tenant_session(tenant_id) as session:
        assert await calls.comes_in_time(session, late, at=after.starts_at + timedelta(hours=1))


async def test_two_children_written_into_the_calendar_for_one_time_are_both_here(
    google: Calendar,
) -> None:
    """FAILS IF: the doctor writes Rahul and Priya in for four, and the desk's page has Rahul."""
    tenant_id, _, _ = await clinic(calendar=True)
    for event_id, title in (
        ("typed1", f"Rahul fever {RAVI}"),
        ("typed2", f"Priya fever {RAVI}"),
        ("copied", f"Rahul fever {RAVI}"),
    ):
        google.by_hand(event_id, summary=title, created="2026-12-01T10:00:00Z", **times(soon()))
    for added in (2, 0):
        assert (await calendar_sync.pull(tenant_id, await _channel(tenant_id))).added == added
    async with tenant_session(tenant_id) as session:
        names = await session.execute(text("SELECT name FROM appointments ORDER BY name"))
        assert names.scalars().all() == ["Priya fever", "Rahul fever"]


@pytest.mark.parametrize("test_call", [True, False])
async def test_a_visit_booked_on_a_call_is_the_calls_move_and_not_the_teams(
    test_call: bool,
) -> None:
    """FAILS IF: the owner's test call that books a visit is counted as an interested patient, or
    a caller who booked reads "Set by your team"."""
    tenant_id, agent_id, _ = await clinic()
    call_id = uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "from_e164, to_e164, paid_test_call, created_at, updated_at) VALUES (:id, :t, :a, "
                ":e, 'inbound', 'in_progress', :p, '+918000000001', :test, now(), now())"
            ),
            {
                "id": call_id,
                "t": tenant_id,
                "a": agent_id,
                "e": str(call_id),
                "p": RAVI,
                "test": test_call,
            },
        )
        row, _ = await service.create(
            session,
            service.New(
                name="Ravi",
                phone_e164=RAVI,
                starts_at=soon(),
                ends_at=soon() + timedelta(minutes=30),
                source="call",
                agent_id=agent_id,
                source_call_id=call_id,
            ),
            tenant_id=tenant_id,
            by=service.Actor("agent", call_id=call_id),
        )
    async with tenant_session(tenant_id) as session:
        counted = await session.scalar(text(f"SELECT count(*) FROM {BECAME_LEADS_SQL} AS bl"))
        found = await session.execute(text("SELECT id, status, status_set_by FROM leads"))
        lead_id, status, set_by = found.one()
        # What a later reading of that call says of the goal leaves a visit that stands alone.
        await session.execute(text("UPDATE leads SET last_call_id = :c"), {"c": call_id})
        withdrawn = await _withdraw_goal_stage(session, lead_id, "interested", call_id=call_id)
    assert (counted, status, set_by) == (0 if test_call else 1, "hot", "system")
    assert not withdrawn
    async with tenant_session(tenant_id) as session:
        await service.cancel(
            session,
            await service.get(session, row.id, lock=True),
            tenant_id=tenant_id,
            by=service.Actor("caller", call_id=call_id),
        )
        assert await _withdraw_goal_stage(session, lead_id, "interested", call_id=call_id)


@pytest.mark.parametrize("days", [-1, 500])
async def test_a_day_that_cannot_be_kept_is_refused_in_whole_sentences(days: int) -> None:
    """FAILS IF: under "That time has passed" the desk reads a list of one, "in the past"."""
    tenant_id, _, _ = await clinic()
    body = {"name": "Nila", "phone": RAVI, "starts_at": soon(days).isoformat()}
    async with _client() as http:
        answer = await http.post(BASE, json=body, headers=await _owner(tenant_id))
    said = answer.json()
    assert (answer.status_code, said["remediation"]) == (422, "Nothing was saved.")
    assert not said.get("errors")
