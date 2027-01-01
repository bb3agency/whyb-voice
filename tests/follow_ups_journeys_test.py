"""Whole stories of people and their follow-ups (D-1418): the founder's three bookings, and a buyer
from the enquiry to the visit."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.appointments import calls as booking_calls
from apps.api.appointments import service as bookings
from apps.api.appointments import settings as own
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.follow_ups import people, plan, runner, situations
from apps.workers import follow_ups as worker
from sqlalchemy import text
from tests import people_first_support as s
from tests.appointments_support import clinic
from tests.follow_ups_leave_alone_test import _books, _reply
from tests.follow_ups_support import set_new_lead_call
from whyb_shared.calling_window import IST, ist_wall_clock

#: A Monday far enough ahead that every time in these stories is still to come.
MONDAY = ist_wall_clock(datetime.now(UTC)).date() + timedelta(
    days=7 + (7 - ist_wall_clock(datetime.now(UTC)).weekday()) % 7
)


def _clock(clock: str, *, days: int = 0) -> datetime:
    hour, minute = clock.split(":")
    day = MONDAY + timedelta(days=days)
    return datetime(day.year, day.month, day.day, int(hour), int(minute), tzinfo=IST)


async def _books_on_a_call(
    tenant_id: UUID, agent_id: UUID, *, called_at: datetime, comes_at: datetime
) -> tuple[UUID, str, UUID]:
    """A patient rings at `called_at` and takes `comes_at`, with a Follow-up of theirs going on."""
    lead_id, number = await s.person(tenant_id, agent_id, name="Ravi")
    async with tenant_session(tenant_id) as session:
        live = await runner.new_lead_follow_up(session, source_id=None)
        assert live is not None
        await runner.start_run(
            session,
            tenant_id=tenant_id,
            follow_up=live,
            lead_id=lead_id,
            phone_e164=number,
            trigger_ref="delivery:form",
        )
    call_id = await s.talk(tenant_id, agent_id, lead_id, number, direction="inbound")
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE calls SET created_at = :at, started_at = :at, ended_at = :at"),
            {"at": called_at},
        )
        row, _ = await bookings.create(
            session,
            bookings.New(
                name="Ravi",
                phone_e164=number,
                starts_at=comes_at,
                ends_at=comes_at + timedelta(minutes=30),
                source="call",
                source_call_id=call_id,
            ),
            tenant_id=tenant_id,
            by=bookings.Actor("agent", call_id=call_id),
            now=called_at,
        )
        # The step is stamped by the database's own clock, and the story has another: what was taken
        # on this call was taken when the call was.
        await session.execute(
            text(
                "INSERT INTO appointment_steps (id, tenant_id, appointment_id, kind, by_kind, "
                "call_id, to_at, at) VALUES (:i, :t, :a, 'booked', 'agent', :c, :to, :at)"
            ),
            {
                "i": uuid7(),
                "t": tenant_id,
                "a": row.id,
                "c": call_id,
                "to": comes_at,
                "at": called_at,
            },
        )
        resolved = await own.resolve(session, tenant_id=tenant_id)
        await bookings.replan(session, await bookings.get(session, row.id), resolved, now=called_at)
    return lead_id, number, row.id


@pytest.mark.parametrize(
    ("called", "comes", "next_day", "reminded"),
    [
        # "calls at 11 a.m. and books for 4:30 p.m. and then calling them at 2:30 is fine"
        ("11:00", "16:30", 0, "14:30"),
        # "takes a booking at 1:30 p.m. and then calling them back at 2:30 would not be appealing"
        ("13:30", "16:30", 0, None),
        # "calls at 6 p.m. and books for 9:30 a.m. and then calling them at 7 p.m. ... again"
        ("18:00", "09:30", 1, None),
    ],
)
async def test_the_founders_three_bookings(
    called: str, comes: str, next_day: int, reminded: str | None
) -> None:
    """FAILS IF: somebody who has just booked is rung about it, by the booking or by a Follow-up; or
    somebody who booked in the morning is not reminded."""
    tenant_id, agent_id, _ = await clinic(reminder_minutes=120)
    await set_new_lead_call(tenant_id, agent_id=agent_id, wait_minutes=30)
    called_at, comes_at = _clock(called), _clock(comes, days=next_day)
    _lead, number, appointment_id = await _books_on_a_call(
        tenant_id, agent_id, called_at=called_at, comes_at=comes_at
    )
    assert await s.runs_of(tenant_id, number) == [("stopped", "booked")]
    row = await s.seen(tenant_id, number, now=called_at)
    assert row is not None and row.booking_at == comes_at
    if reminded is not None:
        assert row.next is not None and row.view == "next"
        assert (row.next.purpose, row.next.by) == ("reminder", "call")
        assert row.next.at == _clock(reminded) and len(row.things) == 1
    else:
        assert row.next is None and row.view == "waiting"
        assert row.waits is not None and row.waits.kind == "visit"
    # Every quarter of an hour until they come: what is rung is the one reminder, or nothing.
    rung, at = [], called_at
    while at < comes_at:
        async with tenant_session(tenant_id) as session:
            if await booking_calls.book_due(session, tenant_id=tenant_id, now=at):
                rung.append(at)
                await session.execute(
                    text(
                        "UPDATE appointments SET call_booked_at = NULL, state = 'coming', "
                        "call_kind = NULL WHERE id = :id"
                    ),
                    {"id": appointment_id},
                )
        at += timedelta(minutes=15)
    assert rung == ([] if reminded is None else [_clock(reminded)])


async def _next(tenant_id: UUID, number: str) -> tuple[str, str] | None:
    row = await s.seen(tenant_id, number)
    return None if row is None or row.next is None else (row.next.purpose, row.next.by)


async def test_a_buyer_from_the_enquiry_to_the_visit(monkeypatch: pytest.MonkeyPatch) -> None:
    """A form, a call, "call me tomorrow at 5", nobody picks up, they need time, they press Call me,
    they book, and only the visit speaks from then on."""
    s.by_day(monkeypatch)
    wire = s.sends(monkeypatch)
    tenant_id, agent_id, _ = await clinic()
    await s.whatsapp(tenant_id, "a_plan", "b_still", replies=["Call me", "Not now"])
    follow_up_id = await set_new_lead_call(tenant_id, agent_id=agent_id, retries=2)
    async with tenant_session(tenant_id) as session:
        await situations.change_follow_up(
            session,
            "deciding",
            situations.Change(on=True),
            tenant_id=tenant_id,
            user_id=None,
        )
    lead_id, suresh = await s.person(tenant_id, agent_id, name="Suresh")

    # He fills in a form and is called at once.
    async with tenant_session(tenant_id) as session:
        live = await runner.new_lead_follow_up(session, source_id=None)
        assert live is not None and live.id == follow_up_id
        await runner.start_run(
            session,
            tenant_id=tenant_id,
            follow_up=live,
            lead_id=lead_id,
            phone_e164=suresh,
            trigger_ref="delivery:form",
        )
    await s.drive_all(tenant_id)
    assert await _next(tenant_id, suresh) == ("first_call", "call")
    await s.passes(tenant_id, minutes=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 1

    # They talk, and he says when to ring again.
    talked = await s.ended(tenant_id, suresh, status="completed", outcome_tag="call_back_booked")
    tomorrow = datetime.now(UTC) + timedelta(hours=26)
    await s.asks_for(tenant_id, agent_id, lead_id, suresh, talked, tomorrow)
    await s.drive_all(tenant_id)
    assert await s.runs_of(tenant_id, suresh) == [("done", "finished")]
    row = await s.seen(tenant_id, suresh)
    assert row is not None and row.next is not None
    assert (row.next.purpose, row.next.at, len(row.things)) == ("asked", tomorrow, 1)

    # Nothing of ours goes before it, however often anything looks.
    for _ in range(25):
        await s.passes(tenant_id, hours=1)
        await s.drive_all(tenant_id)
        assert (await s.dial_due(tenant_id))["dialled"] == 0
    assert wire.requests == []

    # At his time nobody picks up, so it is tried again, and then they talk: he needs time.
    await s.passes(tenant_id, hours=1, minutes=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 1
    await s.ended(tenant_id, suresh, status="no_answer")
    await s.dial_due(tenant_id)
    assert await _next(tenant_id, suresh) == ("asked", "call")
    await s.passes(tenant_id, hours=2, minutes=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 1
    await s.ended(
        tenant_id,
        suresh,
        status="completed",
        outcome_tag="answered",
        business_outcome="interested",
    )
    await s.dial_due(tenant_id)
    assert await s.waiting_calls(tenant_id, suresh) == []
    row = await s.seen(tenant_id, suresh)
    assert row is not None and row.next is not None
    assert (row.next.situation, row.next.by, row.next.message) == (
        "deciding",
        "whatsapp",
        "a_plan",
    )

    # Three days later he reads the first message, and a week after the call the second.
    for days, sent in ((3, ["a_plan"]), (4, ["a_plan", "b_still"])):
        await s.drive_all(tenant_id)
        await s.passes(tenant_id, days=days, minutes=1)
        await s.drive_all(tenant_id)
        assert wire.names == sent

    # He presses "Call me" on it.
    async with tenant_session(tenant_id) as session:
        ref = await session.scalar(
            text(
                "SELECT payload ->> 'message_ref' FROM lead_events WHERE type = 'notification' "
                "ORDER BY created_at DESC LIMIT 1"
            )
        )
    await _reply(tenant_id, suresh, tap="call_me", about=str(ref))
    assert await _next(tenant_id, suresh) == ("asked", "call")
    await s.passes(tenant_id, minutes=1)
    assert (await s.dial_due(tenant_id))["dialled"] == 1

    # On that call he books a visit. From here only the visit speaks to him.
    async with tenant_session(tenant_id) as session:
        on = UUID(
            str(
                await session.scalar(
                    text("SELECT id FROM calls ORDER BY created_at DESC, id DESC LIMIT 1")
                )
            )
        )
    visit = await _books(tenant_id, suresh, call_id=on, days=5)
    await s.ended(tenant_id, suresh, status="completed", outcome_tag="answered")
    await s.dial_due(tenant_id)
    assert all(status != "waiting" for status, _ in await s.runs_of(tenant_id, suresh))
    row = await s.seen(tenant_id, suresh)
    assert row is not None and row.next is not None
    assert (row.next.source, row.next.purpose, len(row.things)) == ("booking", "reminder", 1)
    assert row.next.appointment_id == visit.id
    before = len(wire.requests)
    for _ in range(4):
        await s.passes(tenant_id, days=1)
        await s.drive_all(tenant_id)
        assert (await s.dial_due(tenant_id))["dialled"] == 0
    assert len(wire.requests) == before

    async with tenant_session(tenant_id) as session:
        found = await plan.read(session, tenant_id=tenant_id, lead_id=lead_id)
    told = [one.kind for one in found.happened]
    assert {"arrived", "called", "asked", "message", "booking", "ended"} <= set(told)


async def test_the_same_call_read_twice_starts_and_stops_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a worker that runs the end of a call again starts a second way through, or writes
    a second ending."""
    s.by_day(monkeypatch)
    tenant_id, agent_id, _ = await clinic()
    await s.whatsapp(tenant_id, "one")
    async with tenant_session(tenant_id) as session:
        await situations.change_follow_up(
            session,
            "deciding",
            situations.Change(on=True),
            tenant_id=tenant_id,
            user_id=None,
        )
    lead_id, number = await s.person(tenant_id, agent_id)
    call_id = await s.talk(tenant_id, agent_id, lead_id, number, business="interested")
    payload: dict[str, Any] = {"tenant_id": tenant_id, "call_id": call_id}
    for _ in range(3):
        await worker.follow_up_call_ended({}, payload)
    assert await s.runs_of(tenant_id, number) == [("waiting", None)]
    no = await s.talk(tenant_id, agent_id, lead_id, number, refusal="price")
    for _ in range(3):
        await worker.follow_up_call_ended({}, {**payload, "call_id": no})
    assert await s.runs_of(tenant_id, number) == [("stopped", "said_no")]
    async with tenant_session(tenant_id) as session:
        found = await people.read(session, tenant_id=tenant_id)
    [row] = found.of("finished")
    assert row.ended is not None and row.ended.how == "said_no"
