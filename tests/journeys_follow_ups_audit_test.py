"""Follow-ups at their edges: one ring per missed call, no call back to somebody already
spoken with, a message that falls due at night, and a step no wait lets a run reach."""

from __future__ import annotations

import asyncio
import uuid
from datetime import UTC, date, datetime, time, timedelta
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import pytest
from apps.api.crm import lead_message, swipe
from apps.api.db.session import tenant_session
from apps.api.follow_ups import definition as d
from apps.api.follow_ups import runner, service, starters
from apps.api.follow_ups.schemas import FollowUpCreateIn, FollowUpEditIn
from apps.workers.follow_ups import _tenant_tick
from pydantic import ValidationError
from sqlalchemy import text
from tests.callback_dispatch_test import _dialable_tenant
from tests.follow_ups_runs_test import (
    _call,
    _callbacks_of,
    _daytime,  # noqa: F401 - autouse: the calls here are placed at 11:00 IST
    _due_now,
    _events,
    _lead,
    _published_raw,
    _run,
    _start,
    _tick,
)
from tests.follow_ups_support import publish
from tests.inbound_today_test import _line
from whyb_shared.calling_window import IST, ist_wall_clock

pytestmark = pytest.mark.anyio


async def _account_call_back(tenant_id: UUID) -> UUID:
    async with tenant_session(tenant_id) as session:
        starter = next(
            s for s in await starters.for_account(session) if s.key == starters.MISSED_CALL_STARTER
        )
        row = await service.create(
            session,
            tenant_id=tenant_id,
            name=starter.name,
            trigger=starter.trigger,
            steps=starter.steps,
            settings=starter.settings,
            starter=starter.key,
            user_id=None,
        )
        await service.publish(
            session, row.id, tenant_id=tenant_id, expected_updated_at=row.updated_at, user_id=None
        )
    return row.id


async def _on_line(tenant_id: UUID, call_id: UUID, line_id: UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE calls SET inbound_line_id = :l WHERE id = :c"),
            {"l": line_id, "c": call_id},
        )


async def test_a_line_the_accounts_follow_up_covers_gets_no_second_one() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    account = await _account_call_back(tenant_id)
    line_id = await _line(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        state = await starters.set_line_call_back(
            session, tenant_id=tenant_id, line_id=line_id, on=True, user_id=None
        )
        live = await runner.live_follow_ups(session, "call_ended")
    assert (state.state, state.covered_by) == ("covered", account)
    assert [f.id for f in live] == [account]


async def test_a_missed_caller_is_rung_back_once_when_both_switches_are_on() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    line_id = await _line(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        own = await starters.set_line_call_back(
            session, tenant_id=tenant_id, line_id=line_id, on=True, user_id=None
        )
    await _account_call_back(tenant_id)
    lead_id, phone = await _lead(tenant_id, agent_id)
    missed = await _call(
        tenant_id, agent_id, lead_id=lead_id, phone=phone, outcome="missed", status="no_answer"
    )
    await _on_line(tenant_id, missed, line_id)
    async with tenant_session(tenant_id) as session:
        started = await runner.start_for_call(session, tenant_id=tenant_id, call_id=missed)
        again = await runner.start_for_call(session, tenant_id=tenant_id, call_id=missed)
        of = (
            await session.execute(
                text("SELECT follow_up_id FROM follow_up_runs WHERE id = ANY(:ids)"),
                {"ids": started},
            )
        ).scalars()
        assert list(of) == [own.follow_up_id]
    assert again == []


async def test_a_call_read_late_still_starts_the_follow_up_its_reading_names() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    wait = [{"id": "s1", "kind": "wait", "minutes": 5}]
    every = await publish(tenant_id, trigger={"kind": "call_ended"}, steps=wait)
    keen = await publish(
        tenant_id, trigger={"kind": "call_ended", "outcomes": ["interested"]}, steps=wait
    )
    lead_id, phone = await _lead(tenant_id, agent_id)
    # Read before the caller had a lead, and before the reading said how it went.
    call_id = await _call(tenant_id, agent_id, lead_id=None, phone=phone, outcome="answered")
    async with tenant_session(tenant_id) as session:
        assert len(await runner.start_for_call(session, tenant_id=tenant_id, call_id=call_id)) == 1
        await session.execute(
            text(
                "UPDATE calls SET business_outcome = 'interested', "
                "business_outcome_label = 'Interested', lead_id = :l WHERE id = :c"
            ),
            {"c": call_id, "l": lead_id},
        )
        assert len(await runner.start_for_call(session, tenant_id=tenant_id, call_id=call_id)) == 1
        per = (
            await session.execute(
                text("SELECT follow_up_id, count(*) FROM follow_up_runs GROUP BY follow_up_id")
            )
        ).all()
    assert {row[0]: row[1] for row in per} == {every: 1, keen: 1}


@pytest.mark.parametrize("since", ["answered", "hung_up_early", "heard_a_message"])
async def test_a_missed_caller_we_have_spoken_with_since_is_not_rung(since: str) -> None:
    """Missed at night, answered when they rang again: the morning's call back would tell
    them we missed a call we took. A campaign's message played to them is nobody talking."""
    spoken = since == "answered"
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await _account_call_back(tenant_id)
    lead_id, phone = await _lead(tenant_id, agent_id)
    missed = await _call(
        tenant_id, agent_id, lead_id=lead_id, phone=phone, outcome="missed", status="no_answer"
    )
    async with tenant_session(tenant_id) as session:
        await runner.start_for_call(session, tenant_id=tenant_id, call_id=missed)
    run_id = UUID(str((await _run(tenant_id, follow_up_id))["id"]))
    await runner.drive(tenant_id, run_id)
    await _due_now(tenant_id, run_id)
    await runner.drive(tenant_id, run_id)
    later = await _call(
        tenant_id,
        agent_id,
        lead_id=lead_id,
        phone=phone,
        outcome="hung_up_early" if since == "hung_up_early" else "answered",
    )
    if since == "heard_a_message":
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE calls SET direction = 'outbound', played_s = 20 WHERE id = :c"),
                {"c": later},
            )
    outcome = await _tick(tenant_id)
    assert outcome["dialled"] == (0 if spoken else 1), outcome
    assert (await _callbacks_of(tenant_id, run_id))[0][1] == ("cancelled" if spoken else "dialing")
    assert (await _run(tenant_id, follow_up_id))["step_id"] == ("s3" if spoken else "s2")


async def _whatsapp_run(
    monkeypatch: pytest.MonkeyPatch, answers: list[swipe.WhatsAppSendOut]
) -> tuple[UUID, UUID, UUID, list[str]]:
    keys: list[str] = []

    async def _send(session: Any, **kwargs: Any) -> swipe.WhatsAppSendOut:
        keys.append(kwargs["idempotency_key"])
        return answers[len(keys) - 1]

    monkeypatch.setattr(lead_message, "send_lead_whatsapp", _send)
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await _published_raw(
        tenant_id, [{"id": "s1", "kind": "whatsapp", "template_id": str(uuid.uuid4())}]
    )
    lead_id, _p = await _lead(tenant_id, agent_id)
    return tenant_id, follow_up_id, await _start(tenant_id, follow_up_id, lead_id), keys


@pytest.mark.parametrize("rule", ["calling_hours", "big_red_switch", "platform_maintenance"])
async def test_a_message_the_clock_or_a_halt_refused_goes_later(
    monkeypatch: pytest.MonkeyPatch, rule: str
) -> None:
    blocked = swipe.WhatsAppSendOut(status="blocked", rule=f"whatsapp_blocked_{rule}")
    tenant_id, follow_up_id, run_id, keys = await _whatsapp_run(
        monkeypatch, [blocked, blocked, swipe.WhatsAppSendOut(status="sent")]
    )
    asked = datetime.now(UTC)
    await runner.drive(tenant_id, run_id)
    run = await _run(tenant_id, follow_up_id)
    assert (run["status"], run["step_id"]) == ("waiting", "s1")
    assert run["wake_at"] > asked
    if rule == "calling_hours":
        opens = ist_wall_clock(run["wake_at"])
        assert (opens.hour, opens.minute) == (9, 0) or opens - ist_wall_clock(asked) < timedelta(
            minutes=1
        )
    for _ in range(2):
        await _due_now(tenant_id, run_id)
        await runner.drive(tenant_id, run_id)
    assert (await _run(tenant_id, follow_up_id))["status"] == "done"
    assert (await _events(tenant_id, run_id))[-1] == ("s1", "whatsapp", "sent")
    # Nothing was sent under a refused key, so each try is a send of its own.
    assert keys == [f"follow-up:{run_id}:s1{tail}" for tail in ("", ":1", ":2")]


async def test_a_refusal_waiting_does_not_lift_leaves_the_step(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, follow_up_id, run_id, keys = await _whatsapp_run(
        monkeypatch, [swipe.WhatsAppSendOut(status="blocked", rule="whatsapp_blocked_dnc")]
    )
    await runner.drive(tenant_id, run_id)
    assert (await _run(tenant_id, follow_up_id))["status"] == "done"
    assert len(keys) == 1


async def test_an_action_that_sends_a_message_at_night_waits_for_the_morning_too(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    from apps.api.actions import jobs
    from apps.api.actions.execution import ExecutionResult

    refusal = ExecutionResult(
        ok=False, payload={"error": "whatsapp_blocked_calling_hours"}, status="blocked"
    )
    answers = [refusal, ExecutionResult(ok=True, payload={}, status="delivered")]

    async def _execute(_session: Any, **_kw: Any) -> ExecutionResult:
        return answers.pop(0)

    async def _tool(_session: Any, **_kw: Any) -> Any:
        return SimpleNamespace(id=uuid.uuid4(), enabled=True)

    monkeypatch.setattr("apps.api.actions.execution.execute_action", _execute)
    monkeypatch.setattr(jobs, "tool_for", _tool)
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await _published_raw(
        tenant_id, [{"id": "s1", "kind": "action", "action_id": str(uuid.uuid4())}]
    )
    lead_id, _p = await _lead(tenant_id, agent_id)
    run_id = await _start(tenant_id, follow_up_id, lead_id)
    await runner.drive(tenant_id, run_id)
    run = await _run(tenant_id, follow_up_id)
    assert (run["status"], run["step_id"]) == ("waiting", "s1")
    await _due_now(tenant_id, run_id)
    await runner.drive(tenant_id, run_id)
    assert (await _run(tenant_id, follow_up_id))["status"] == "done"
    assert (await _events(tenant_id, run_id))[-1][2] == "done"


async def test_an_older_calls_end_does_not_move_a_run_waiting_on_a_newer_one() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await publish(
        tenant_id,
        steps=[{"id": "s1", "kind": "call", "agent_id": str(agent_id), "retries": 1}],
    )
    lead_id, phone = await _lead(tenant_id, agent_id)
    run_id = await _start(tenant_id, follow_up_id, lead_id)
    await runner.drive(tenant_id, run_id)
    assert (await _tick(tenant_id))["dialled"] == 1
    first = (await _run(tenant_id, follow_up_id))["waiting_call_id"]
    second = await _call(
        tenant_id, agent_id, lead_id=lead_id, phone=phone, status="ringing", direction="outbound"
    )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE calls SET status = 'no_answer' WHERE id = :c"), {"c": first}
        )
        await session.execute(
            text(
                "UPDATE scheduled_callbacks SET status = 'completed', settled_at = now() "
                "WHERE source_execution_id = :k"
            ),
            {"k": runner.callback_key(run_id, "s1", 1)},
        )
        await runner.wait_on_call(session, run_id, call_id=second, attempt=1)
        assert await runner.on_call_ended(session, call_id=first) == []
    run = await _run(tenant_id, follow_up_id)
    assert (run["status"], run["waiting_call_id"]) == ("waiting", second)


def _problems(steps: list[dict[str, Any]], **settings: Any) -> list[tuple[str | None, str]]:
    trigger = d.load_trigger({"kind": "manual"})
    found = d.shape_problems(trigger, d.load_steps(steps), d.load_settings(settings))
    return [(p.step_id, p.code) for p in found]


def test_a_step_past_the_last_day_is_a_problem_before_it_is_published() -> None:
    steps = [
        {"id": "s1", "kind": "wait", "days": 10, "next": "s2"},
        {"id": "s2", "kind": "wait", "days": 5, "next": "s3"},
        {"id": "s3", "kind": "end"},
    ]
    assert _problems(steps) == [("s3", "never_reached")]
    assert _problems(steps, max_days=16) == []
    # The soonest way in counts: a branch that skips the waits still reaches it.
    branch = [
        {
            "id": "s1",
            "kind": "call",
            "agent_id": str(uuid.uuid4()),
            "next": {"answered": "s3", "not_reached": "s2"},
        },
        {"id": "s2", "kind": "wait", "days": 14, "next": "s3"},
        {"id": "s3", "kind": "end"},
    ]
    assert _problems(branch) == []


def test_a_name_of_blanks_is_refused_by_the_request() -> None:
    body = {"trigger": {"kind": "manual"}, "steps": [{"id": "s1", "kind": "end"}]}
    with pytest.raises(ValidationError):
        FollowUpCreateIn.model_validate({"name": "   ", **body})
    with pytest.raises(ValidationError):
        FollowUpEditIn.model_validate({"name": " "})
    assert FollowUpCreateIn.model_validate({"name": " Win back ", **body}).name == "Win back"


async def test_a_visit_moved_later_while_the_run_sleeps_is_waited_for_again() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await publish(
        tenant_id,
        steps=[
            {
                "id": "s1",
                "kind": "wait",
                "until_field": "visit_date",
                "offset_days": -1,
                "at": "09:30",
                "next": None,
            }
        ],
    )
    visit = (datetime.now(UTC) + timedelta(days=5)).date()
    lead_id, _p = await _lead(tenant_id, agent_id, data={"visit_date": visit.isoformat()})
    run_id = await _start(tenant_id, follow_up_id, lead_id)
    await runner.drive(tenant_id, run_id)

    async def moved_to(day: str) -> None:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(
                    "UPDATE leads SET data = jsonb_set(data, '{visit_date}', "
                    "to_jsonb(CAST(:d AS text))) WHERE id = :l"
                ),
                {"d": day, "l": lead_id},
            )
        await _due_now(tenant_id, run_id)
        await runner.drive(tenant_id, run_id)

    later = visit + timedelta(days=4)
    await moved_to(later.isoformat())
    run = await _run(tenant_id, follow_up_id)
    assert (run["status"], run["step_id"]) == ("waiting", "s1")
    assert run["wake_at"] == runner.at_ist(later - timedelta(days=1), "09:30")
    # Its day came: the run goes on.
    await moved_to(datetime.now(UTC).date().isoformat())
    assert (await _run(tenant_id, follow_up_id))["status"] == "done"


async def test_a_visit_called_off_while_the_run_sleeps_is_not_spoken_of() -> None:
    """The owner takes the date off the lead. The reminder behind the wait went out within
    minutes; a new date is waited for instead."""
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await publish(
        tenant_id,
        steps=[
            {
                "id": "s1",
                "kind": "wait",
                "until_field": "visit_date",
                "offset_days": -1,
                "at": "09:30",
                "next": None,
            }
        ],
    )
    visit = (datetime.now(UTC) + timedelta(days=5)).date()
    lead_id, _p = await _lead(tenant_id, agent_id, data={"visit_date": visit.isoformat()})
    run_id = await _start(tenant_id, follow_up_id, lead_id)
    await runner.drive(tenant_id, run_id)

    async def saved(data: str) -> dict[str, Any]:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text("UPDATE leads SET updated_at = now(), data = CAST(:d AS jsonb) WHERE id = :l"),
                {"d": data, "l": lead_id},
            )
        await _tenant_tick(tenant_id, has_due=False, has_dates=False, slow=True)
        await runner.drive(tenant_id, run_id)
        return dict(await _run(tenant_id, follow_up_id))

    assert (await saved("{}"))["status"] == "waiting"
    again = visit + timedelta(days=2)
    run = await saved(f'{{"visit_date": "{again.isoformat()}"}}')
    assert (run["status"], run["step_id"]) == ("waiting", "s1")
    assert run["wake_at"] == runner.at_ist(again - timedelta(days=1), "09:30")


async def test_a_visit_moved_earlier_wakes_the_run_that_sleeps_until_the_old_day() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await publish(
        tenant_id,
        steps=[
            {
                "id": "s1",
                "kind": "wait",
                "until_field": "visit_date",
                "offset_days": -1,
                "at": "09:30",
                "next": None,
            }
        ],
    )
    visit = (datetime.now(UTC) + timedelta(days=9)).date()
    lead_id, _p = await _lead(tenant_id, agent_id, data={"visit_date": visit.isoformat()})
    run_id = await _start(tenant_id, follow_up_id, lead_id)
    await runner.drive(tenant_id, run_id)

    async def slow_tick() -> None:
        await _tenant_tick(tenant_id, has_due=False, has_dates=False, slow=True)
        await runner.drive(tenant_id, run_id)

    async def moved_to(day: date) -> None:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(
                    "UPDATE leads SET updated_at = now(), data = jsonb_set(data, "
                    "'{visit_date}', to_jsonb(CAST(:d AS text))) WHERE id = :l"
                ),
                {"d": day.isoformat(), "l": lead_id},
            )
        await slow_tick()

    sooner = visit - timedelta(days=5)
    await moved_to(sooner)
    run = await _run(tenant_id, follow_up_id)
    assert (run["status"], run["wake_at"]) == (
        "waiting",
        runner.at_ist(sooner - timedelta(days=1), "09:30"),
    )
    # Nothing changed since: it is left asleep.
    async with tenant_session(tenant_id) as session:
        assert await runner.wake_for_changed_dates(session) == 0
    await moved_to(datetime.now(UTC).date())
    assert (await _run(tenant_id, follow_up_id))["status"] == "done"


@pytest.mark.parametrize("offset", [3, 0, -1])
async def test_a_date_the_workers_slept_through_is_caught_up_only_when_it_still_makes_sense(
    offset: int,
) -> None:
    """Down from yesterday 10:00 until after midnight. "How was your visit?" is still worth
    asking; "your visit is tomorrow" would be a day wrong."""
    tenant_id, agent_id = await _dialable_tenant()
    follow_up_id = await publish(
        tenant_id,
        trigger={"kind": "lead_date", "field": "visit_date", "offset_days": offset, "at": "10:00"},
        steps=[{"id": "s1", "kind": "end"}],
    )
    after_midnight = datetime.combine(
        datetime.now(IST).date() + timedelta(days=2), time(0, 20), tzinfo=IST
    )
    due_day = after_midnight.date() - timedelta(days=1)
    visit = due_day - timedelta(days=offset)
    lead_id, _p = await _lead(tenant_id, agent_id, data={"visit_date": visit.isoformat()})

    async def start() -> int:
        async with tenant_session(tenant_id) as session:
            return await runner.start_for_dates(session, tenant_id=tenant_id, now=after_midnight)

    async def touch(table: str, row_id: UUID, at: datetime) -> None:
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(f"UPDATE {table} SET updated_at = :at WHERE id = :i"), {"at": at, "i": row_id}
            )

    just_now, long_ago = after_midnight - timedelta(minutes=5), after_midnight - timedelta(days=3)
    # Published, or the date typed in, after the time had passed: nothing was missed.
    await touch("follow_ups", follow_up_id, just_now)
    await touch("leads", lead_id, long_ago)
    assert await start() == 0
    await touch("follow_ups", follow_up_id, long_ago)
    await touch("leads", lead_id, just_now)
    assert await start() == 0
    await touch("leads", lead_id, long_ago)
    assert await start() == (1 if offset > 0 else 0)
    assert await start() == 0, "once per date"


async def test_a_follow_up_published_meanwhile_is_read_with_the_steps_it_has_now() -> None:
    """Pausing waited for a colleague's first publish and then read a Follow-up with no steps."""
    tenant_id, _agent_id = await _dialable_tenant()
    async with tenant_session(tenant_id) as session:
        made = await service.create(
            session,
            tenant_id=tenant_id,
            name="After a call",
            trigger=d.load_trigger({"kind": "call_ended"}),
            steps=d.load_steps([{"id": "s1", "kind": "wait", "minutes": 5}]),
            settings=None,
            starter=None,
            user_id=None,
        )

    async def beside() -> service.Row:
        async with tenant_session(tenant_id) as session:
            return await service.get(session, made.id, lock=True)

    async with tenant_session(tenant_id) as session:
        live = await service.publish(
            session, made.id, tenant_id=tenant_id, expected_updated_at=made.updated_at, user_id=None
        )
        waiting = asyncio.create_task(beside())
        await asyncio.sleep(0.5)
        assert not waiting.done()
    read = await waiting
    assert read.live_number == live.live_number == 1
    assert [s.id for s in read.steps] == ["s1"]
    assert not read.has_unpublished_changes
