"""D-1418: Pip stops everything for one person, changes what is next for them and calls them now.

Each confirm runs the function the person's own page runs, a card about what is next changes
nothing once that has changed, and the permission and view-as rules of every Pip action hold.
"""

from __future__ import annotations

import json
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from tests import people_first_support as s
from tests.appointments_support import clinic
from tests.callback_dispatch_test import _dialable_tenant
from tests.follow_ups_leave_alone_test import _books
from tests.follow_ups_people_test import _goes_through, _plan, _waits_then_writes
from tests.follow_ups_runs_test import _owner

from apps.api.billing.plans import IST
from apps.api.copilot import write_tools
from apps.api.copilot.actions import ToolActor, WriteRefusedError
from apps.api.copilot.write_tools_test import _audit, _confirm
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.api.follow_ups import plan


@pytest.fixture(autouse=True)
def _daytime(monkeypatch: pytest.MonkeyPatch) -> None:
    s.by_day(monkeypatch)


async def _propose(tenant_id: UUID, name: str, lead_id: UUID, **args: Any) -> Any:
    who = {"role": args.pop("role", "owner"), "impersonating": args.pop("impersonating", False)}
    actor = ToolActor(tenant_id=tenant_id, user_id=await _owner(tenant_id), **who)
    return await write_tools.plan_write(
        name, json.dumps({"lead_id": str(lead_id), **args}), actor=actor
    )


async def _done(tenant_id: UUID, proposal: Any) -> Any:
    return await _confirm(tenant_id, await _owner(tenant_id), proposal.token)


async def _with_a_message_next() -> tuple[UUID, UUID, UUID, str]:
    tenant_id, agent_id = await _dialable_tenant()
    held = await s.whatsapp(tenant_id, "offer")
    made = await _waits_then_writes(tenant_id, held["offer"], 2, "Offer")
    lead_id, number = await s.person(tenant_id, agent_id)
    await _goes_through(tenant_id, made, lead_id)
    return tenant_id, agent_id, lead_id, number


def _in(**ahead: int) -> tuple[datetime, str]:
    """A whole minute ahead, and how Pip is told to write it."""
    at = (datetime.now(UTC) + timedelta(**ahead)).replace(second=0, microsecond=0)
    return at, at.astimezone(IST).strftime("%Y-%m-%dT%H:%M")


async def test_stop_names_what_will_not_go_and_says_what_stopped() -> None:
    tenant_id, _agent_id, lead_id, number = await _with_a_message_next()
    card = await _propose(tenant_id, "follow_up_stop_person", lead_id)
    assert "WhatsApp “offer”" in card.current
    assert "campaign's page" in card.reversal
    assert number not in json.dumps([card.summary, card.current, card.proposed])
    assert (await _plan(tenant_id, lead_id)).row.next is not None, "a card stops nothing"

    done = await _done(tenant_id, card)
    assert done.detail == "Stopped 1 Follow-up."
    assert (await _plan(tenant_id, lead_id)).row.next is None
    assert ("follow_up.person_stopped", "lead", str(lead_id)) in await _audit(tenant_id)

    again = await _done(tenant_id, await _propose(tenant_id, "follow_up_stop_person", lead_id))
    assert again.detail == "Nothing was planned for them."


async def test_what_is_next_takes_another_time_or_becomes_a_call() -> None:
    tenant_id, _agent_id, lead_id, _number = await _with_a_message_next()
    with pytest.raises(WriteRefusedError, match="new time"):
        await _propose(tenant_id, "follow_up_change_next", lead_id, at=None, call_instead=False)
    sooner, said = _in(hours=20)
    card = await _propose(tenant_id, "follow_up_change_next", lead_id, at=said, call_instead=False)
    assert card.cost is None
    await _done(tenant_id, card)
    moved = (await _plan(tenant_id, lead_id)).row.next
    assert moved is not None and (moved.by, moved.at) == ("whatsapp", sooner)

    card = await _propose(tenant_id, "follow_up_change_next", lead_id, at=None, call_instead=True)
    assert "instead of sending the message" in card.summary and "billed" in card.cost
    await _done(tenant_id, card)
    call = (await _plan(tenant_id, lead_id)).row.next
    assert call is not None and call.by == "call"
    with pytest.raises(WriteRefusedError, match="a call already"):
        await _propose(tenant_id, "follow_up_change_next", lead_id, at=None, call_instead=True)


async def test_a_card_changes_nothing_once_something_else_is_next() -> None:
    tenant_id, _agent_id, lead_id, _number = await _with_a_message_next()
    _, said = _in(hours=20)
    card = await _propose(tenant_id, "follow_up_change_next", lead_id, at=said, call_instead=False)
    other, _ = _in(hours=30)
    seen = (await _plan(tenant_id, lead_id)).row.next
    assert seen is not None
    async with tenant_session(tenant_id) as session:
        await plan.change_next(
            session,
            tenant_id=tenant_id,
            lead_id=lead_id,
            token=seen.token,
            at=other,
            call_instead=False,
        )
    with pytest.raises(ProblemError) as refused:
        await _done(tenant_id, card)
    assert refused.value.code == "next_changed"
    with pytest.raises(WriteRefusedError, match="has changed"):
        await _propose(
            tenant_id,
            "follow_up_change_next",
            lead_id,
            at=said,
            call_instead=False,
            token=seen.token,
        )
    left = (await _plan(tenant_id, lead_id)).row.next
    assert left is not None and left.at == other


async def test_nothing_next_takes_no_change() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    lead_id, _ = await s.person(tenant_id, agent_id)
    _, said = _in(hours=20)
    with pytest.raises(WriteRefusedError, match="nothing is planned"):
        await _propose(tenant_id, "follow_up_change_next", lead_id, at=said, call_instead=False)


async def test_call_now_makes_the_call_they_asked_for_and_not_a_second() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    lead_id, number = await s.person(tenant_id, agent_id)
    call_id = await s.talk(tenant_id, agent_id, lead_id, number)
    at = datetime.now(UTC) + timedelta(days=1)
    await s.asks_for(tenant_id, agent_id, lead_id, number, call_id, at)
    card = await _propose(tenant_id, "follow_up_call_now", lead_id)
    assert "takes the place" in card.reversal and "billed" in card.cost
    done = await _done(tenant_id, card)
    assert done.applied
    assert (await s.dial_due(tenant_id))["dialled"] == 1
    assert await s.waiting_calls(tenant_id, number) == []
    assert ("follow_up.called_now", "lead", str(lead_id)) in await _audit(tenant_id)


async def test_a_booking_stays_and_is_moved_where_it_lives() -> None:
    tenant_id, agent_id, _ = await clinic()
    lead_id, number = await s.person(tenant_id, agent_id)
    await _books(tenant_id, number)
    with pytest.raises(WriteRefusedError, match="appointment_change"):
        _, said = _in(hours=20)
        await _propose(tenant_id, "follow_up_change_next", lead_id, at=said, call_instead=False)
    card = await _propose(tenant_id, "follow_up_stop_person", lead_id)
    assert "stays, with nothing more called or sent about it" in card.summary
    assert (await _done(tenant_id, card)).detail.endswith(" stays.")


async def test_a_call_refused_at_the_click_says_why(monkeypatch: pytest.MonkeyPatch) -> None:
    """The hour can turn between the card and the click."""
    tenant_id, agent_id = await _dialable_tenant()
    lead_id, number = await s.person(tenant_id, agent_id)
    call_id = await s.talk(tenant_id, agent_id, lead_id, number)
    await s.asks_for(
        tenant_id, agent_id, lead_id, number, call_id, datetime.now(UTC) + timedelta(days=1)
    )
    card = await _propose(tenant_id, "follow_up_call_now", lead_id)
    monkeypatch.setattr("apps.api.follow_ups.plan.within_window", lambda _at: False)
    done = await _done(tenant_id, card)
    assert not done.applied and "Calls can be made from" in done.detail
    assert len(await s.waiting_calls(tenant_id, number)) == 1


async def test_call_now_rings_somebody_nothing_is_planned_for() -> None:
    tenant_id, agent_id = await _dialable_tenant()
    lead_id, number = await s.person(tenant_id, agent_id)
    card = await _propose(tenant_id, "follow_up_call_now", lead_id)
    assert card.current is None and "takes the place" not in card.reversal
    assert (await _done(tenant_id, card)).applied
    assert await s.waiting_calls(tenant_id, number) == []


@pytest.mark.parametrize("name", ["follow_up_stop_person", "follow_up_call_now"])
async def test_a_view_as_session_and_somebody_who_may_not_call_are_refused(name: str) -> None:
    tenant_id, _agent_id, lead_id, _number = await _with_a_message_next()
    with pytest.raises(WriteRefusedError):
        await _propose(tenant_id, name, lead_id, impersonating=True)
    with pytest.raises(WriteRefusedError):
        await _propose(tenant_id, name, lead_id, role="viewer")
