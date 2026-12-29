"""A new lead under the client's own calling plan (D-716), through the ingest route.

The plan only ever narrows when a lawful call is placed: a "hold for me" plan puts an
after-hours lead in the release queue, a wait books the call for later, and a plan that
opens after the platform window does is where a night lead's call lands. Nothing here
rings at once, and every booked call still meets `check_dispatch` when it falls due.
"""

from __future__ import annotations

import json
import uuid
from datetime import time, timedelta
from typing import Any

import pytest
from apps.api.compliance.service import CALLING_HOURS_RULE
from apps.api.db.session import tenant_session
from apps.api.ingest import lead_policy
from apps.api.ingest.lead_policy import LeadCallPlan
from apps.api.ingest.service import HELD_FOR_RELEASE_RULE
from sqlalchemy import text
from tests.follow_ups_support import set_new_lead_call
from tests.ingest_deferred_window_test import (
    _callbacks,
    _no_dial,
    _pin_gate_clock,
    _post,
    _utc_at_ist,
)
from tests.lead_ingest_test import _tenant_with_ingest
from tests.swipe_actions_test import _outbound_agent


async def _with_plan(plan: LeadCallPlan, **call: Any) -> tuple[uuid.UUID, Any]:
    """The account's hours from `plan`; the wait and retries on "Call new leads" (D-940)."""
    tenant_id, _agent_id, webhook_id = await _tenant_with_ingest()
    async with tenant_session(tenant_id) as session:
        await lead_policy.save_plan(session, tenant_id=tenant_id, plan=plan, user_id=None)
    if call:
        await set_new_lead_call(uuid.UUID(str(tenant_id)), **call)
    return uuid.UUID(str(tenant_id)), webhook_id


async def _opening(tenant_id: uuid.UUID, hours: dict[str, Any] | None) -> LeadCallPlan:
    """The plan of a business that saved none, with these opening hours in its profile."""
    async with tenant_session(tenant_id) as session:
        await session.execute(text("DELETE FROM business_profiles"))
        if hours is not None:
            await session.execute(
                text(
                    "INSERT INTO business_profiles (id, tenant_id, hours) "
                    "VALUES (gen_random_uuid(), :t, CAST(:h AS jsonb))"
                ),
                {"t": tenant_id, "h": json.dumps(hours)},
            )
    async with tenant_session(tenant_id) as session:
        return await lead_policy.load_plan(session)


async def test_a_business_with_no_plan_starts_from_its_own_opening_hours() -> None:
    """FAILS IF: a business that never opened Sources and hours has new leads rung every day
    09:00-21:00 whatever its profile says, so a shop shut on Sunday is called on Sunday."""
    tenant_id = uuid.UUID(str((await _tenant_with_ingest())[0]))
    plan = await _opening(
        tenant_id,
        {
            "mon": {"opens": "10:00", "closes": "19:00"},
            "tue": {"opens": "10:00", "closes": "20:30"},
            "thu": {"opens": "18:00", "closes": "02:00"},
            "sun": None,
        },
    )
    assert plan.days == ("mon", "tue", "wed", "thu", "fri", "sat")
    assert (plan.hours_start, plan.hours_end) == (time(10, 0), time(20, 30))
    late = await _opening(tenant_id, {"fri": {"opens": "08:00", "closes": "23:00"}})
    assert (late.hours_start, late.hours_end) == lead_policy.DEFAULT_WINDOW
    assert late.days == lead_policy.WEEKDAYS
    night = await _opening(tenant_id, {"fri": {"opens": "21:30", "closes": "23:00"}})
    assert (night.hours_start, night.hours_end) == lead_policy.DEFAULT_WINDOW
    assert await _opening(tenant_id, None) == lead_policy.DEFAULT_PLAN
    assert await _opening(tenant_id, {}) == lead_policy.DEFAULT_PLAN
    every_day_shut = dict.fromkeys(("mon", "tue", "wed", "thu", "fri", "sat", "sun"))
    assert await _opening(tenant_id, every_day_shut) == lead_policy.DEFAULT_PLAN


async def test_saving_only_the_call_back_settings_keeps_the_opening_hours() -> None:
    tenant_id = uuid.UUID(str((await _tenant_with_ingest())[0]))
    before = await _opening(tenant_id, {"mon": {"opens": "10:00", "closes": "18:00"}, "sun": None})
    async with tenant_session(tenant_id) as session:
        await lead_policy.save_callback_policy(
            session,
            tenant_id=tenant_id,
            policy=lead_policy.CallbackPolicy(grace_minutes=60, default_days=2),
            user_id=None,
        )
    async with tenant_session(tenant_id) as session:
        after = await lead_policy.load_plan(session)
    assert (after.hours_start, after.hours_end) == (time(10), time(18)) and "sun" not in after.days
    assert (after.hours_start, after.hours_end, after.days) == (
        before.hours_start,
        before.hours_end,
        before.days,
    )


async def _held(tenant_id: uuid.UUID) -> int:
    async with tenant_session(tenant_id) as session:
        return int(
            (
                await session.execute(
                    text("SELECT count(*) FROM lead_call_holds WHERE status = 'held'")
                )
            ).scalar_one()
        )


async def test_an_after_hours_lead_on_a_hold_plan_waits_for_the_client(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    # 19:30 IST on a Tuesday: inside the platform's window, after the client's hours.
    _pin_gate_clock(monkeypatch, _utc_at_ist(2026, 10, 13, 19, 30))
    dialled = _no_dial(monkeypatch)
    tenant_id, webhook_id = await _with_plan(
        LeadCallPlan(hours_start=time(10), hours_end=time(18), after_hours="hold")
    )

    body = await _post(webhook_id, "9876507721")

    assert (body["dispatched"], body["blocked"]) == (False, HELD_FOR_RELEASE_RULE)
    assert dialled == []
    assert await _held(tenant_id) == 1
    assert await _callbacks(tenant_id, "+919876507721") == []


async def test_a_held_lead_whose_agent_was_retired_is_called_by_another(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    _pin_gate_clock(monkeypatch, _utc_at_ist(2026, 10, 13, 19, 30))
    _no_dial(monkeypatch)
    tenant_id, webhook_id = await _with_plan(
        LeadCallPlan(hours_start=time(10), hours_end=time(18), after_hours="hold")
    )
    await _post(webhook_id, "9876507722")
    works = await _outbound_agent(tenant_id)
    async with tenant_session(tenant_id) as session:
        hold_id, retired = (
            await session.execute(text("SELECT id, agent_id FROM lead_call_holds"))
        ).one()
        await session.execute(
            text("UPDATE agents SET status = 'archived', archived_at = now() WHERE id = :a"),
            {"a": retired},
        )
        await lead_policy.release_held(session, tenant_id=tenant_id, hold_id=hold_id, user_id=None)
        booked = await session.scalar(text("SELECT agent_id FROM scheduled_callbacks"))
    assert booked == works != retired


async def test_a_plan_that_waits_books_the_call_for_after_the_wait(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    now = _utc_at_ist(2026, 10, 13, 11)
    _pin_gate_clock(monkeypatch, now)
    dialled = _no_dial(monkeypatch)
    tenant_id, webhook_id = await _with_plan(LeadCallPlan(), wait_minutes=2, wait_seconds=120)

    body = await _post(webhook_id, "9876507722")

    assert body["blocked"] == "plan_wait"
    assert dialled == []
    [row] = await _callbacks(tenant_id, "+919876507722")
    assert row[0] == now + timedelta(seconds=120)
    assert await _held(tenant_id) == 0


async def test_a_night_lead_is_booked_for_the_plans_opening_not_the_platforms(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The platform would ring at 09:00; this client opens at 11:00, and the later of the
    two is the lawful time they asked for."""
    _pin_gate_clock(monkeypatch, _utc_at_ist(2026, 10, 13, 22))
    dialled = _no_dial(monkeypatch)
    tenant_id, webhook_id = await _with_plan(LeadCallPlan(hours_start=time(11)))

    body = await _post(webhook_id, "9876507723")

    assert body["blocked"] == CALLING_HOURS_RULE
    assert dialled == []
    [row] = await _callbacks(tenant_id, "+919876507723")
    assert row[0] == _utc_at_ist(2026, 10, 14, 11)
