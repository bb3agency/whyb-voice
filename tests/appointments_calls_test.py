"""The two calls a booking places, from the minute tick to what became of them (D-1332)."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from uuid import UUID

import pytest
from apps.api.appointments import calls, in_call, rules, service
from apps.api.appointments import settings as own
from apps.api.compliance import dnc
from apps.api.crm import attention
from apps.api.db.session import tenant_session
from apps.api.engine import get_engine
from apps.workers.appointments import appointment_tick
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from tests.appointments_support import (
    RAVI,
    Calendar,
    book,
    clinic,
    due_now,
    far_from_midnight,
    google,
    held,
    history,
    soon,
)
from tests.callback_dispatch_test import _daytime, _dialable_tenant
from whyb_shared.engine import CallContext

__all__ = ["_daytime", "google"]

PERSON = service.Actor("person")


async def _ring(tenant_id: UUID, appointment_id: UUID) -> dict[str, int]:
    await due_now(tenant_id, appointment_id)
    await appointment_tick({})
    return await dispatch_due_callbacks(tenant_id, slots=5)


async def _ends(tenant_id: UUID, *, spoke: bool) -> UUID:
    """The call that is out ends, and the tick reads it back."""
    async with tenant_session(tenant_id) as session:
        call_id = (
            await session.execute(
                text(
                    "UPDATE calls SET status = :status, ended_at = now(), duration_s = :s "
                    "WHERE id = (SELECT last_call_id FROM scheduled_callbacks "
                    "WHERE source_execution_id LIKE 'appointment:%' "
                    "ORDER BY created_at DESC LIMIT 1) RETURNING id"
                ),
                {"status": "completed" if spoke else "no_answer", "s": 40 if spoke else 0},
            )
        ).scalar_one()
    await dispatch_due_callbacks(tenant_id, slots=5)
    await appointment_tick({})
    return UUID(str(call_id))


async def _started(tenant_id: UUID, appointment_id: UUID, *, minutes_ago: int = 12) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE appointments SET starts_at = now() - make_interval(mins => :m), "
                "ends_at = now() - make_interval(mins => :m) + interval '30 minutes' WHERE id = :id"
            ),
            {"id": appointment_id, "m": minutes_ago},
        )


async def test_a_reminder_is_placed_once_and_the_agent_knows_what_for(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    assert (row.call_kind, row.next_call_at) == ("reminder", soon() - timedelta(minutes=120))
    seen: list[CallContext] = []
    engine = get_engine()
    original = engine.start_outbound_call

    async def spy(ref: str, to: str, ctx: CallContext):  # type: ignore[no-untyped-def]
        seen.append(ctx)
        return await original(ref, to, ctx)

    monkeypatch.setattr(engine, "start_outbound_call", spy)
    assert (await _ring(tenant_id, row.id))["dialled"] == 1
    await appointment_tick({})
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0
    (context,) = seen
    assert context.context_note and "4:30" in context.context_note
    assert "First make sure it is them" in context.context_note

    await _ends(tenant_id, spoke=True)
    after = await held(tenant_id, row.id)
    assert (after.state, after.calls_made, after.next_call_at) == ("booked", 1, None)
    assert after.asked_at is not None
    assert await history(tenant_id, row.id) == ["booked", "reminder_answered"]


async def test_one_nobody_answers_is_tried_again_then_left_to_the_owner(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # The next try is timed from the real clock, and near closing time there rightly is none.
    monkeypatch.setattr(rules, "within_window", lambda _at: True)
    tenant_id, _, _ = await clinic(tries=1, retry_minutes=20)
    row = await book(tenant_id, soon())
    await _ring(tenant_id, row.id)
    await _ends(tenant_id, spoke=False)
    again = await held(tenant_id, row.id)
    assert again.call_attempt == 1 and again.next_call_at is not None
    assert timedelta(0) < again.next_call_at - datetime.now(UTC) <= timedelta(minutes=20)
    await _ring(tenant_id, row.id)
    await _ends(tenant_id, spoke=False)
    left = await held(tenant_id, row.id)
    assert (left.state, left.next_call_at, left.calls_made) == ("no_answer", None, 2)
    assert await history(tenant_id, row.id) == ["booked", "reminder_tried", "reminder_missed"]


async def test_a_call_already_booked_is_stood_down_when_the_booking_changes() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    await due_now(tenant_id, row.id)
    await appointment_tick({})
    async with tenant_session(tenant_id) as session:
        await service.cancel(
            session,
            await service.get(session, row.id, lock=True),
            tenant_id=tenant_id,
            by=PERSON,
        )
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 0
    await appointment_tick({})
    after = await held(tenant_id, row.id)
    assert (after.state, after.next_call_at, after.no_call_reason) == ("cancelled", None, "over")


async def test_a_person_who_asked_not_to_be_called_is_not_and_is_not_planned_again() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        await dnc.add_numbers(
            session, tenant_id=tenant_id, raw_numbers=[RAVI], source="customer_request"
        )
    assert (await _ring(tenant_id, row.id))["dialled"] == 0
    await appointment_tick({})
    after = await held(tenant_id, row.id)
    assert (after.no_call_reason, after.next_call_at) == ("refused", None)


async def test_the_late_call_waits_for_a_desk_that_marks_who_has_come(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: people sitting in the waiting room are rung to ask where they are."""
    far_from_midnight(monkeypatch)
    tenant_id, _, _ = await clinic(late_on=True, late_minutes=10)
    late, here = (
        await book(tenant_id, soon()),
        await book(tenant_id, soon(clock="16:00"), phone="+919876543211"),
    )
    for one in (late, here):
        await _started(tenant_id, one.id)
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE appointments SET call_kind = 'late' WHERE id = :id"), {"id": one.id}
            )
    assert (await _ring(tenant_id, late.id))["dialled"] == 0
    assert (await held(tenant_id, late.id)).no_call_reason == "answered"

    async with tenant_session(tenant_id) as session:
        await service.mark_arrived(
            session,
            await service.get(session, here.id, lock=True),
            arrived=True,
            tenant_id=tenant_id,
            by=PERSON,
        )
        await session.execute(
            text("UPDATE appointments SET call_kind = 'late' WHERE id = :id"), {"id": late.id}
        )
    assert (await _ring(tenant_id, late.id))["dialled"] == 1
    await _ends(tenant_id, spoke=True)
    assert (await history(tenant_id, late.id))[-1] == "late_answered"
    assert (await held(tenant_id, late.id)).next_call_at is None


async def test_call_now_rings_somebody_who_has_already_answered() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        coming = await service.said_coming(session, row, tenant_id=tenant_id, by=PERSON)
        assert coming.next_call_at is None
        await service.call_at(session, coming, now=datetime.now(UTC))
    await appointment_tick({})
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 1


async def _says(
    tenant_id: UUID, agent_id: UUID, phone: str = RAVI, call_id: UUID | None = None, **args: str
) -> in_call.Answer:
    return await in_call.answer(
        tenant_id,
        agent_id=agent_id,
        call_id=call_id or uuid.uuid4(),
        phone_e164=phone,
        args=args,
    )


async def test_what_they_say_on_the_call_is_kept() -> None:
    tenant_id, agent_id, _ = await clinic()
    row = await book(tenant_id, soon())
    await _ring(tenant_id, row.id)
    async with tenant_session(tenant_id) as session:
        call_id = await session.scalar(
            text("SELECT last_call_id FROM scheduled_callbacks ORDER BY created_at DESC LIMIT 1")
        )
    # Answered from another phone: the booking is the one the call was placed for.
    said = await _says(tenant_id, agent_id, "+919800000000", call_id, answer="coming")
    assert said.status == "coming"
    await _ends(tenant_id, spoke=True)
    after = await held(tenant_id, row.id)
    assert (after.state, after.next_call_at) == ("coming", None)


async def test_nobody_hears_of_a_booking_that_is_not_theirs() -> None:
    tenant_id, agent_id, _ = await clinic()
    await book(tenant_id, soon())
    assert (await _says(tenant_id, agent_id, "+919800000000", answer="ask")).status == "none_found"
    other, their_agent = await _dialable_tenant()
    assert (await _says(other, their_agent, answer="ask")).status == "none_found"


async def test_a_new_time_is_given_only_where_the_calendar_says_it_is_free(
    google: Calendar,
) -> None:
    tenant_id, agent_id, _ = await clinic()
    row = await book(tenant_id, soon())
    wants = {"answer": "new_time", "day": f"{soon(3):%Y-%m-%d}", "time": "11:00 am"}
    asked = await _says(tenant_id, agent_id, **wants, said_when="eleven the day after")
    assert asked.status == "asked"
    after = await held(tenant_id, row.id)
    assert (after.state, after.starts_at, after.wanted_at) == (
        "wants_time",
        soon(),
        soon(3, "11:00"),
    )

    tenant_id, agent_id, _ = await clinic(calendar=True)
    row = await book(tenant_id, soon())
    google.busy = [
        {"start": soon(3, "11:00").isoformat(), "end": soon(3, "11:30").isoformat()},
    ]
    assert (await _says(tenant_id, agent_id, **wants)).status == "taken"
    google.busy = []
    assert (await _says(tenant_id, agent_id, **wants)).status == "free"
    assert (await held(tenant_id, row.id)).starts_at == soon()
    assert (await _says(tenant_id, agent_id, **wants, confirmed="yes")).status == "moved"
    moved = await held(tenant_id, row.id)
    assert (moved.starts_at, moved.state) == (soon(3, "11:00"), "booked")
    assert moved.next_call_at is not None


async def test_the_same_person_at_the_same_time_is_one_booking() -> None:
    tenant_id, _, _ = await clinic()
    first, second = await book(tenant_id, soon()), await book(tenant_id, soon())
    assert first.id == second.id


async def test_a_change_of_the_settings_changes_every_call_ahead() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        await own.save(session, tenant_id=tenant_id, changes={"reminder_minutes": 60})
        await service.replan_all(session, tenant_id=tenant_id, now=datetime.now(UTC))
    assert (await held(tenant_id, row.id)).next_call_at == soon() - timedelta(minutes=60)
    async with tenant_session(tenant_id) as session:
        await own.save(session, tenant_id=tenant_id, changes={"reminder_on": False})
        await service.replan_all(session, tenant_id=tenant_id, now=datetime.now(UTC))
    after = await held(tenant_id, row.id)
    assert (after.next_call_at, after.no_call_reason) == (None, "off")


@pytest.mark.parametrize(
    "table", ["appointments", "appointment_steps", "appointment_settings", "calendar_channels"]
)
async def test_another_account_sees_no_rows(table: str, google: Calendar) -> None:
    tenant_id, _, account = await clinic(calendar=True)
    await book(tenant_id, soon())
    other, _ = await _dialable_tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO calendar_channels (id, tenant_id, credential_id, calendar_id) "
                "VALUES (:i, :t, :c, 'primary') ON CONFLICT DO NOTHING"
            ),
            {"i": uuid.uuid4(), "t": tenant_id, "c": account},
        )
        assert await session.scalar(text(f"SELECT count(*) FROM {table}")) == 1
    async with tenant_session(other) as session:
        theirs = await session.scalar(
            text(f"SELECT count(*) FROM {table} WHERE tenant_id = :t"), {"t": tenant_id}
        )
        assert theirs == 0


async def test_the_history_cannot_be_rewritten() -> None:
    tenant_id, _, _ = await clinic()
    await book(tenant_id, soon())
    for statement in (
        "UPDATE appointment_steps SET kind = 'moved'",
        "DELETE FROM appointment_steps",
    ):
        with pytest.raises(DBAPIError):
            async with tenant_session(tenant_id) as session:
                await session.execute(text(statement))


def test_a_key_reads_back() -> None:
    ref = calls.CallRef(uuid.uuid4(), 3, "late", 1)
    assert calls.parse_key(calls.key_of(ref)) == ref
    for other in (None, "exec_1", "appointment:x:1:late:0", "appointment:1:2"):
        assert calls.parse_key(other) is None


async def test_one_the_owner_must_settle_is_in_needs_attention_until_it_is() -> None:
    tenant_id, _, _ = await clinic()
    row = await book(tenant_id, soon())
    async with tenant_session(tenant_id) as session:
        assert (await attention.bookings_waiting(session)).total == 0
        asked = await service.wants_time(
            session, row, wanted_at=soon(3), words=None, tenant_id=tenant_id, by=PERSON
        )
        (item,) = (await attention.bookings_waiting(session)).items
        assert item.title == "Ravi wants another time" and "4:30" in item.detail
        assert RAVI not in item.title + item.detail
        await service.move(
            session,
            asked,
            starts_at=soon(3),
            ends_at=soon(3) + timedelta(minutes=30),
            tenant_id=tenant_id,
            by=PERSON,
        )
        assert (await attention.bookings_waiting(session)).total == 0
