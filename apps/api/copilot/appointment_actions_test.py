"""Pip reads and changes bookings (D-1332): the same functions the page calls."""

from __future__ import annotations

from dataclasses import replace
from typing import Any
from uuid import UUID, uuid4

import pytest
from sqlalchemy import text
from tests.appointments_support import RAVI, book, held, soon
from tests.lead_columns_test import _tenant

from apps.api.appointments import settings as own
from apps.api.copilot import tools
from apps.api.copilot.actions import Executed, ToolActor, WriteRefusedError
from apps.api.copilot.appointment_actions import (
    APPOINTMENT_ADD,
    APPOINTMENT_CHANGE,
    APPOINTMENTS_LIST,
)
from apps.api.db.session import tenant_session
from apps.api.ingest import lead_policy


async def _keeps() -> UUID:
    t = await _tenant()
    async with tenant_session(t.tenant_id) as session:
        await own.save(session, tenant_id=t.tenant_id, changes={"shown": True})
    return t.tenant_id


async def _does(tenant_id: UUID, tool: Any, **args: Any) -> Executed:
    """Proposed, then pressed: what runs is the plan's own arguments."""
    async with tenant_session(tenant_id) as session:
        user_id = await session.scalar(text("SELECT user_id FROM memberships LIMIT 1"))
        actor = ToolActor(tenant_id, UUID(str(user_id)), "owner", False)
        plan = await tool.plan(session, actor, args)
        done: Executed = await tool.execute(session, actor, plan.args)
        return done


async def test_pip_adds_moves_and_marks_one() -> None:
    tenant_id = await _keeps()
    at = f"{soon():%Y-%m-%dT%H:%M}"
    asked = {"phone": "98765 43210", "name": "Ravi", "at": at, "with_whom": None}
    added = await _does(tenant_id, APPOINTMENT_ADD, **asked)
    assert added.applied and "4:30 pm" in added.detail.lower()
    again = await _does(tenant_id, APPOINTMENT_ADD, **asked)
    assert not again.applied
    row_id = UUID(added.audit_summary["appointment_id"])
    assert (await held(tenant_id, row_id)).phone_e164 == RAVI

    async with tenant_session(tenant_id) as session:
        listed = await APPOINTMENTS_LIST.run(
            session,
            tools.ToolContext(tenant_id=tenant_id, role="owner", user_id=uuid4()),
            {"day": f"{soon():%Y-%m-%d}"},
        )
    assert f"[appointment_id {row_id}]" in listed and "Ravi" in listed and RAVI not in listed

    change = {"appointment_id": str(row_id), "at": None}
    await _does(
        tenant_id,
        APPOINTMENT_CHANGE,
        **{**change, "change": "move", "at": f"{soon(3):%Y-%m-%dT%H:%M}"},
    )
    assert (await held(tenant_id, row_id)).starts_at == soon(3)
    for what, state in (("arrived", "arrived"), ("not_arrived", "booked"), ("cancel", "cancelled")):
        await _does(tenant_id, APPOINTMENT_CHANGE, **change, change=what)
        assert (await held(tenant_id, row_id)).state == state


async def test_pip_keeps_one_on_a_day_the_business_is_closed() -> None:
    """FAILS IF: Pip says a reminder is coming on a holiday, or cannot let it go out."""
    tenant_id = await _keeps()
    row = await book(tenant_id, soon())
    kept = {"appointment_id": str(row.id), "change": "keep", "at": None}
    with pytest.raises(WriteRefusedError):
        await _does(tenant_id, APPOINTMENT_CHANGE, **kept)
    async with tenant_session(tenant_id) as session:
        plan = await lead_policy.load_plan(session)
        await lead_policy.save_and_apply(
            session,
            tenant_id=tenant_id,
            plan=replace(plan, holidays=(soon().date(),)),
            user_id=None,
            tell_callers=True,
        )
        listed = await APPOINTMENTS_LIST.run(
            session,
            tools.ToolContext(tenant_id=tenant_id, role="owner", user_id=uuid4()),
            {"day": f"{soon():%Y-%m-%d}"},
        )
    assert "1 waiting on the owner" in listed and "closed that day" in listed
    done = await _does(tenant_id, APPOINTMENT_CHANGE, **kept)
    assert done.applied and (await held(tenant_id, row.id)).no_call_reason != "closed_day"
    async with tenant_session(tenant_id) as session:
        twice = await APPOINTMENT_CHANGE.execute(
            session, ToolActor(tenant_id, uuid4(), "owner", False), kept
        )
    assert not twice.applied


async def test_pip_asks_again_for_what_cannot_be() -> None:
    tenant_id = await _keeps()
    row = await book(tenant_id, soon())
    asked = {"phone": RAVI, "name": None, "with_whom": None}
    for at in ("tomorrow", "2020-01-01T10:00", "2199-01-01T10:00"):
        with pytest.raises(WriteRefusedError):
            await _does(tenant_id, APPOINTMENT_ADD, **asked, at=at)
    with pytest.raises(WriteRefusedError):
        await _does(tenant_id, APPOINTMENT_ADD, **{**asked, "phone": "12"}, at="2027-01-05T10:00")
    with pytest.raises(WriteRefusedError):
        await _does(
            tenant_id, APPOINTMENT_CHANGE, appointment_id=str(row.id), change="move", at=None
        )


async def test_the_card_shows_the_whole_number_it_will_have_rung() -> None:
    """FAILS IF: Pip reads one digit wrong and the owner agrees to "number ending 10"."""
    tenant_id = await _keeps()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET own_words = CAST(:words AS jsonb)"),
            {"words": '{"booking": "appointment"}'},
        )
        actor = ToolActor(tenant_id, uuid4(), "owner", False)
        asked = {"phone": "98765 43210", "name": "Ravi", "with_whom": "Dr Rao"}
        plan = await APPOINTMENT_ADD.plan(
            session, actor, {**asked, "at": f"{soon():%Y-%m-%dT%H:%M}"}
        )
    assert plan.proposed.startswith(f"Ravi on {RAVI}, ") and RAVI not in plan.summary
    assert plan.summary.startswith("Add an appointment for ")
