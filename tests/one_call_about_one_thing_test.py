"""Nobody is rung twice about one thing: a time they have just taken, a call back they asked for,
a visit whose booking reminds of itself (D-1382)."""

from __future__ import annotations

from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID, uuid4

import pytest
from apps.api.appointments import rules, service
from apps.api.callbacks import service as callbacks
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.engine import get_engine, reset_engine_cache
from apps.api.follow_ups import runner, starters
from apps.workers.callbacks import dispatch_due_callbacks
from sqlalchemy import text
from tests.appointments_support import RAVI, book, clinic, held
from tests.callback_dispatch_test import _daytime, _dialable_tenant
from tests.follow_ups_runs_test import (
    _due_now,
    _events,
    _lead,
    _run,
    _start,
    _tick,
)
from tests.follow_ups_support import publish
from whyb_shared.calling_window import IST, ist_wall_clock
from whyb_shared.engine import CallContext

__all__ = ["_daytime"]


async def _taken_on_a_call(
    tenant_id: UUID, agent_id: UUID, starts_at: datetime, *, phone: str = RAVI
) -> service.Row:
    async with tenant_session(tenant_id) as session:
        row, _ = await service.create(
            session,
            service.New(
                name="Ravi",
                phone_e164=phone,
                starts_at=starts_at,
                ends_at=starts_at + timedelta(minutes=30),
                source="call",
                agent_id=agent_id,
            ),
            tenant_id=tenant_id,
            by=service.Actor("agent", call_id=uuid4()),
        )
    return await held(tenant_id, row.id)


async def test_a_time_taken_on_a_call_is_not_rung_about_while_it_is_fresh(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: somebody books on the phone for three hours ahead and is rung an hour later."""
    monkeypatch.setattr(rules, "within_window", lambda _: True)
    tenant_id, agent_id, _ = await clinic(reminder_minutes=120)
    now = datetime.now(UTC)
    # Both times are later the same day: in the evening, a few hours ahead is tomorrow, whose
    # reminder waits for calls to open.
    morning = datetime(2026, 8, 11, 10, tzinfo=IST)
    monkeypatch.setattr(rules, "ist_wall_clock", lambda at: morning + (at - now))
    fresh = await _taken_on_a_call(tenant_id, agent_id, now + timedelta(hours=3))
    assert (fresh.next_call_at, fresh.no_call_reason) == (None, "just_told")
    later = await _taken_on_a_call(
        tenant_id, agent_id, now + timedelta(hours=4, minutes=30), phone="+919876543211"
    )
    assert later.next_call_at is not None
    wait = later.next_call_at - now
    assert timedelta(minutes=179) < wait < timedelta(minutes=182), "later, not two hours before"
    async with tenant_session(tenant_id) as session:
        await service.replan_all(session, tenant_id=tenant_id, now=datetime.now(UTC))
    assert (await held(tenant_id, later.id)).next_call_at == later.next_call_at
    assert (await held(tenant_id, fresh.id)).no_call_reason == "just_told"
    # The desk's own entry says nothing of when they last spoke to anybody.
    typed = await book(tenant_id, now + timedelta(hours=3), phone="+919876543212")
    assert typed.next_call_at == typed.starts_at - timedelta(hours=2)


@pytest.fixture
def heard(monkeypatch: pytest.MonkeyPatch) -> list[CallContext]:
    seen: list[CallContext] = []
    reset_engine_cache()
    engine = get_engine()
    original = engine.start_outbound_call

    async def spy(ref: str, to: str, ctx: CallContext) -> Any:
        seen.append(ctx)
        return await original(ref, to, ctx)

    monkeypatch.setattr(engine, "start_outbound_call", spy)
    return seen


async def _ended(tenant_id: UUID, call_id: UUID, outcome: str, status: str = "completed") -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE calls SET status = :s, outcome_tag = :o, ended_at = now(), "
                "duration_s = 60 WHERE id = :c"
            ),
            {"s": status, "o": outcome, "c": call_id},
        )
        moved = await runner.on_call_ended(session, call_id=call_id)
    for run_id in moved:
        await runner.drive(tenant_id, run_id)


@pytest.mark.parametrize("reached", [True, False])
async def test_the_call_back_they_asked_for_is_the_next_call_they_get(
    heard: list[CallContext], reached: bool
) -> None:
    """FAILS IF: somebody asks to be called at five, is, and a day later the Follow-up rings them
    again as if they had only sent an enquiry; or the Follow-up rings them while the call they asked
    for, which nobody picked up, is still to be tried again."""
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await publish(
        tenant_id,
        steps=[
            {"id": "s1", "kind": "call", "agent_id": str(agent_id), "next": {"answered": "s2"}},
            {"id": "s2", "kind": "wait", "days": 1, "next": "s3"},
            {"id": "s3", "kind": "call", "agent_id": str(agent_id)},
        ],
    )
    lead_id, phone = await _lead(tenant_id, agent_id)
    run_id = await _start(tenant_id, follow_up_id, lead_id)
    await runner.drive(tenant_id, run_id)
    await _tick(tenant_id)
    first = (await _run(tenant_id, follow_up_id))["waiting_call_id"]
    at = datetime.now(UTC) + timedelta(days=2)
    async with tenant_session(tenant_id) as session:
        booked = await callbacks.book(
            session,
            callback_id=uuid7(),
            tenant_id=tenant_id,
            agent_id=agent_id,
            source_call_id=first,
            source_execution_id=f"exec_{uuid4().hex[:10]}",
            lead_id=lead_id,
            phone_e164=phone,
            requested_at=at,
            booked_at=datetime.now(UTC),
            note="Call me the day after tomorrow",
            language="te",
        )
    assert booked is not None
    await _ended(tenant_id, first, "call_back_booked")

    # A day on, theirs is still to come: the Follow-up waits for it.
    await _due_now(tenant_id, run_id)
    await runner.drive(tenant_id, run_id)
    waiting = await _run(tenant_id, follow_up_id)
    assert (waiting["status"], waiting["step_id"]) == ("waiting", "s3")
    assert waiting["wake_at"] == at + runner.NOT_RUNG_RETRY
    assert len(heard) == 1

    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE scheduled_callbacks SET requested_at = now() WHERE id = :id"),
            {"id": booked[0]},
        )
    assert (await dispatch_due_callbacks(tenant_id, slots=5))["dialled"] == 1
    async with tenant_session(tenant_id) as session:
        theirs = await session.scalar(
            text("SELECT last_call_id FROM scheduled_callbacks WHERE id = :id"), {"id": booked[0]}
        )
    await _ended(
        tenant_id,
        theirs,
        "answered" if reached else "missed",
        "completed" if reached else "no_answer",
    )
    await dispatch_due_callbacks(tenant_id, slots=5)
    await _due_now(tenant_id, run_id)
    await runner.drive(tenant_id, run_id)
    rung = (await _tick(tenant_id))["dialled"]
    done = await _run(tenant_id, follow_up_id)
    if reached:
        assert (rung, done["status"], done["last_call_id"]) == (0, "done", theirs)
        assert (await _events(tenant_id, run_id))[-1] == ("s3", "call", "answered")
    else:
        assert (rung, done["status"], done["step_id"]) == (0, "waiting", "s3")
        async with tenant_session(tenant_id) as session:
            again = await session.scalar(
                text(
                    "SELECT count(*) FROM scheduled_callbacks WHERE status = 'scheduled' "
                    "AND source_execution_id LIKE 'asked-again:1:%'"
                )
            )
        assert again == 1


async def _remind_the_day_before(tenant_id: UUID, agent_id: UUID) -> UUID:
    return await publish(
        tenant_id,
        trigger={"kind": "lead_date", "field": "visit_date", "offset_days": -1, "at": "00:00"},
        steps=[{"id": "s1", "kind": "call", "agent_id": str(agent_id)}],
    )


async def _tomorrow(tenant_id: UUID, agent_id: UUID) -> tuple[str, datetime]:
    visit = ist_wall_clock(datetime.now(UTC)).replace(
        hour=16, minute=30, second=0, microsecond=0
    ) + timedelta(days=1)
    _lead_id, phone = await _lead(
        tenant_id, agent_id, data={"visit_date": visit.date().isoformat()}
    )
    return phone, visit


async def test_a_call_timed_by_a_date_tells_the_agent_which(heard: list[CallContext]) -> None:
    """FAILS IF: the agent rings to remind of tomorrow's visit and is told only that the business
    set the call up."""
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await _remind_the_day_before(tenant_id, agent_id)
    await _tomorrow(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        await runner.start_for_dates(session, tenant_id=tenant_id, now=datetime.now(UTC))
    await runner.drive(tenant_id, UUID(str((await _run(tenant_id, follow_up_id))["id"])))
    assert (await _tick(tenant_id))["dialled"] == 1
    note = heard[-1].context_note or ""
    assert "their visit date, tomorrow" in note and "First make sure it is them" in note


async def test_a_visit_whose_booking_reminds_of_itself_is_reminded_of_once(
    heard: list[CallContext],
) -> None:
    """FAILS IF: the booking's reminder and a Follow-up on the same date both ring."""
    tenant_id, agent_id, _ = await clinic()
    follow_up_id = await _remind_the_day_before(tenant_id, agent_id)
    phone, visit = await _tomorrow(tenant_id, agent_id)
    row = await book(tenant_id, visit, phone=phone)
    assert row.call_kind == "reminder"
    async with tenant_session(tenant_id) as session:
        await runner.start_for_dates(session, tenant_id=tenant_id, now=datetime.now(UTC))
    run_id = UUID(str((await _run(tenant_id, follow_up_id))["id"]))
    await runner.drive(tenant_id, run_id)
    assert (await _tick(tenant_id))["dialled"] == 0 and heard == []
    assert (await _events(tenant_id, run_id))[-1] == ("s1", "call", "booking_reminds")
    assert (await held(tenant_id, row.id)).next_call_at == row.next_call_at


async def test_a_ready_made_visit_reminder_is_not_offered_beside_bookings(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    async def fields(_session: Any, **_: Any) -> list[Any]:
        from whyb_shared.extraction import ExtractionField

        return [
            ExtractionField.model_validate(
                {"key": "visit_date", "label": "Visit date", "type": "date"}
            )
        ]

    monkeypatch.setattr(starters, "account_fields", fields)
    for bookings, offered in ((True, False), (False, True)):
        tenant_id, _, _ = await clinic(shown=bookings)
        async with tenant_session(tenant_id) as session:
            keys = {s.key for s in await starters.for_account(session)}
        assert ("appointment_reminder" in keys) is offered


async def test_a_run_started_by_hand_names_no_date() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await _remind_the_day_before(tenant_id, agent_id)
    lead_id, phone = await _lead(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        [live] = await runner.live_follow_ups(session, "lead_date")
        made = await runner.start_run(
            session,
            tenant_id=tenant_id,
            follow_up=live,
            lead_id=lead_id,
            phone_e164=phone,
            trigger_ref="manual:x",
        )
        assert made.run is not None and made.run.follow_up_id == follow_up_id
        assert (await runner.what_started(session, made.run.id)).date_of is None
