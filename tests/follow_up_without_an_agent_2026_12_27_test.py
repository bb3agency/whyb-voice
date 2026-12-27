"""A Follow-up, or a line's own call-back switch, whose agent can no longer make calls."""

from __future__ import annotations

import uuid

import pytest
from apps.api.agents import lifecycle
from apps.api.db.session import tenant_session
from apps.api.follow_ups import runner, starters
from apps.api.notifications import sources
from sqlalchemy import text
from tests.callback_dispatch_test import _dialable_tenant
from tests.engine_dial_hold_test import _daytime  # noqa: F401 - autouse
from tests.follow_ups_runs_test import (
    _call,
    _call_follow_up,
    _callbacks_of,
    _due_now,
    _lead,
    _start,
)
from tests.inbound_today_test import _line
from tests.journeys_follow_ups_audit_test import _on_line
from tests.own_call_loop_test import carrier  # noqa: F401 - fixture
from tests.shared_lines_plivo_test import World, _business, _people_of, world  # noqa: F401

pytestmark = [pytest.mark.rls]


# --- a line's own "call back missed callers" ----------------------------------------------------


async def _two_agents_and_a_line() -> tuple[uuid.UUID, uuid.UUID, uuid.UUID, uuid.UUID]:
    """An agent that calls out, and a line answered by one that only answers; its switch is on."""
    tenant, caller = await _dialable_tenant()
    async with tenant_session(tenant) as session:
        answers = uuid.UUID(
            str(await session.scalar(text("SELECT id FROM agents WHERE id <> :a"), {"a": caller}))
        )
        await session.execute(
            text("UPDATE agents SET direction = 'inbound', status = 'live' WHERE id = :a"),
            {"a": answers},
        )
    line = await _line(tenant, answers)
    async with tenant_session(tenant) as session:
        state = await starters.set_line_call_back(
            session, tenant_id=tenant, line_id=line, on=True, user_id=None
        )
    assert state.state == "on"
    return tenant, caller, answers, line


async def _gone(tenant: uuid.UUID, agent: uuid.UUID) -> None:
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "UPDATE agents SET status = 'archived', archived_at = now(), "
                "engine_agent_ref = NULL WHERE id = :a"
            ),
            {"a": agent},
        )


async def _missed(tenant: uuid.UUID, answers: uuid.UUID, line: uuid.UUID) -> uuid.UUID:
    """Somebody rings the line and is missed; the run that is to ring them, five minutes on."""
    lead, phone = await _lead(tenant, answers)
    call = await _call(
        tenant, answers, lead_id=lead, phone=phone, outcome="missed", status="no_answer"
    )
    await _on_line(tenant, call, line)
    async with tenant_session(tenant) as session:
        (run,) = await runner.start_for_call(session, tenant_id=tenant, call_id=call)
    await runner.drive(tenant, run)
    await _due_now(tenant, run)
    await runner.drive(tenant, run)
    return run


async def test_a_lines_switch_does_not_say_on_when_nobody_can_ring_its_callers_back() -> None:
    tenant, caller, answers, line = await _two_agents_and_a_line()
    await _gone(tenant, caller)
    async with tenant_session(tenant) as session:
        assert (await starters.line_call_back(session, line)).state == "cannot"
    run = await _missed(tenant, answers, line)
    assert await _callbacks_of(tenant, run) == [], "its own agent only answers calls"


async def test_another_agent_rings_a_lines_missed_callers_when_the_first_is_deleted() -> None:
    """Nobody chose the agent on the line's page: we did, and we can again."""
    tenant, caller, answers, line = await _two_agents_and_a_line()
    async with tenant_session(tenant) as session:
        other = await lifecycle.create_agent(
            session,
            tenant_id=tenant,
            name="Second caller",
            direction="outbound",
            language_primary="te-IN",
        )
        await session.execute(
            text("UPDATE agents SET status = 'live', engine_agent_ref = :ref WHERE id = :a"),
            {"a": other, "ref": f"fakeagent_{uuid.uuid4().hex}"},
        )
    await _gone(tenant, caller)
    async with tenant_session(tenant) as session:
        assert (await starters.line_call_back(session, line)).state == "on"
    run = await _missed(tenant, answers, line)
    async with tenant_session(tenant) as session:
        booked = (await session.execute(text("SELECT agent_id FROM scheduled_callbacks"))).all()
    assert [row[0] for row in booked] == [other]
    assert len(await _callbacks_of(tenant, run)) == 1


async def test_the_owner_hears_once_a_day_that_a_follow_up_has_nobody_to_call_with() -> None:
    tenant, caller = await _dialable_tenant()
    follow_up = await _call_follow_up(tenant, caller)
    await _gone(tenant, caller)
    for _ in range(2):
        lead, _phone = await _lead(tenant, caller)
        await runner.drive(tenant, await _start(tenant, follow_up, lead))
    async with tenant_session(tenant) as session:
        bell = [i for i in await sources.posted(session, limit=20) if "follow-ups" in str(i.href)]
    assert [(i.title, i.href) for i in bell] == [
        ("Test follow-up called nobody", f"/follow-ups/{follow_up}")
    ]
