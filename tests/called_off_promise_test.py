"""A call somebody asked for is called off, moved or ended: whatever waited for its time goes on by
the rules that are left, and never before one of them allows (D-1419)."""

from __future__ import annotations

from collections.abc import Iterator
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.core.settings import get_settings
from apps.api.crm import swipe
from apps.api.db.session import tenant_session
from apps.api.follow_ups import plan, runner, standing
from tests import people_first_support as s
from tests.campaign_dispatch_audit_test import (  # noqa: F401 - autouse fixtures
    _daytime,
    _roomy_platform_pool,
    _settle_what_this_module_started,
)
from tests.campaigns_stand_aside_test import FIRST, World, _in, _near, world  # noqa: F401
from tests.follow_ups_leave_alone_test import _message
from tests.follow_ups_runs_test import _start
from tests.follow_ups_support import publish, set_new_lead_call

pytestmark = [pytest.mark.rls]


@pytest.fixture(autouse=True)
def _by_day(monkeypatch: pytest.MonkeyPatch) -> Iterator[None]:
    s.by_day(monkeypatch)
    yield


async def _change(world: World, callback_id: UUID, at: datetime | None = None) -> None:  # noqa: F811
    """The owner's button on the Call-backs screen, which its bulk bar and Pip share."""
    async with tenant_session(world.tenant) as session:
        done = await swipe.change_callback(
            session,
            tenant_id=world.tenant,
            callback_id=callback_id,
            change="cancel" if at is None else "move",
            at=at,
        )
    assert done.status == ("cancelled" if at is None else "moved")


async def _held_by_a_campaign(world: World, at: datetime) -> tuple[UUID, UUID]:  # noqa: F811
    campaign_id = await world.campaign(1)
    booked = await world.asks(FIRST, at, direction="inbound")
    await world.tick(campaign_id)
    assert (await world.on_it(campaign_id, FIRST)).waiting_rule == "their_time_first"
    return campaign_id, booked


@pytest.mark.parametrize("tried", [0, 1])
async def test_a_campaign_goes_on_when_the_owner_calls_their_call_back_off(
    world: World,  # noqa: F811
    tried: int,
) -> None:
    """FAILS IF: the campaign waits until tomorrow for a call nobody will make any more."""
    campaign_id, booked = await _held_by_a_campaign(world, _in(hours=26))
    await world.run("UPDATE campaign_contacts SET attempts = :n", n=tried)
    await _change(world, booked)
    free = await world.on_it(campaign_id, FIRST)
    assert (free.status, free.attempts) == ("pending", tried)
    assert free.waiting_rule is None and free.waiting_reason is None
    # Somebody never tried has their turn on the list again, and no time of their own.
    assert free.next_attempt_at is None if not tried else _near(free.next_attempt_at, _in())
    assert (await world.tick(campaign_id))["dialled"] == 1


async def test_the_quiet_time_still_holds_them(world: World) -> None:  # noqa: F811
    """FAILS IF: calling the call back off rings somebody we talked with a few minutes ago."""
    campaign_id, booked = await _held_by_a_campaign(world, _in(hours=26))
    await world.talked(FIRST)
    await _change(world, booked)
    held = await world.on_it(campaign_id, FIRST)
    assert held.waiting_rule == "quiet_time" and "a short while ago" in held.waiting_reason
    assert _near(held.next_attempt_at, _in(hours=get_settings().follow_up_quiet_hours))
    assert (await world.tick(campaign_id))["dialled"] == 0


async def test_another_call_they_asked_for_still_holds_them(world: World) -> None:  # noqa: F811
    campaign_id, booked = await _held_by_a_campaign(world, _in(hours=5))
    later = _in(hours=30)
    await world.asks(FIRST, later, direction="inbound")
    await _change(world, booked)
    held = await world.on_it(campaign_id, FIRST)
    assert held.waiting_rule == "their_time_first"
    assert _near(held.next_attempt_at, later + standing.AFTER_THEIR_TIME)


@pytest.mark.parametrize("hours", [3, 50])
async def test_a_moved_call_back_takes_the_campaign_with_it(
    world: World,  # noqa: F811
    hours: int,
) -> None:
    campaign_id, booked = await _held_by_a_campaign(world, _in(hours=26))
    at = _in(hours=hours)
    await _change(world, booked, at)
    held = await world.on_it(campaign_id, FIRST)
    assert _near(held.next_attempt_at, at + standing.AFTER_THEIR_TIME)


async def test_a_wait_of_another_rule_is_left_as_it_is(world: World) -> None:  # noqa: F811
    """FAILS IF: a person waiting for the day their form is called on is brought forward."""
    campaign_id, booked = await _held_by_a_campaign(world, _in(hours=26))
    day = _in(days=2)
    await world.run(
        "UPDATE campaign_contacts SET next_attempt_at = :d, waiting_rule = 'form_day_full'", d=day
    )
    await _change(world, booked)
    kept = await world.on_it(campaign_id, FIRST)
    assert (kept.next_attempt_at, kept.waiting_rule) == (day, "form_day_full")


async def _run(world: World, steps: list[dict[str, Any]]) -> UUID:  # noqa: F811
    made = await publish(world.tenant, steps=steps)
    lead_id, _number = await s.person(world.tenant, world.agent, number=FIRST)
    run_id = await _start(world.tenant, made, lead_id)
    await world.asks(FIRST, _in(hours=26), direction="inbound", status="no_answer")
    await s.drive_all(world.tenant)
    return run_id


async def _booked_on(world: World) -> UUID:  # noqa: F811
    row = await world.one(
        "SELECT id FROM scheduled_callbacks WHERE source_call_id IS NOT NULL "
        "AND status = 'scheduled'"
    )
    return UUID(str(row[0]))


@pytest.mark.parametrize("kind", ["call", "whatsapp"])
async def test_a_follow_up_goes_on_too(
    world: World,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
    kind: str,
) -> None:
    """FAILS IF: a Follow-up's next step waits until tomorrow for a call nobody will make."""
    sent = s.sends(monkeypatch)
    held = await s.whatsapp(world.tenant, "offer")
    step = (
        {"id": "s1", "kind": "call", "agent_id": str(world.agent)}
        if kind == "call"
        else _message(held["offer"], "s1")
    )
    await _run(world, [step])
    assert sent.names == [] and len(await s.waiting_calls(world.tenant, FIRST)) == 1
    await _change(world, await _booked_on(world))
    await s.drive_all(world.tenant)
    if kind == "call":
        assert (await s.dial_due(world.tenant))["dialled"] == 1
    else:
        assert sent.names == ["offer"]


async def test_a_time_the_owner_chose_is_kept(
    world: World,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a message somebody put off by hand goes at once because a call was called off."""
    s.sends(monkeypatch)
    held = await s.whatsapp(world.tenant, "offer")
    run_id = await _run(world, [_message(held["offer"], "s1")])
    await _change(world, await _booked_on(world))
    chosen = _in(hours=40)
    lead_id = (await world.one("SELECT lead_id FROM follow_up_runs"))[0]
    async with tenant_session(world.tenant) as session:
        found = await plan.read(session, tenant_id=world.tenant, lead_id=lead_id)
        assert found.row.next is not None
        await plan.change_next(
            session,
            tenant_id=world.tenant,
            lead_id=lead_id,
            token=found.row.next.token,
            at=chosen,
            call_instead=False,
        )
    await _change(world, await world.asks(FIRST, _in(hours=5), direction="inbound"))
    row = await world.one("SELECT wake_at FROM follow_up_runs WHERE id = :i", i=run_id)
    assert row.wake_at == chosen


async def test_a_call_of_a_follow_up_that_stood_aside_goes_on(world: World) -> None:  # noqa: F811
    made = await publish(
        world.tenant, steps=[{"id": "s1", "kind": "call", "agent_id": str(world.agent)}]
    )
    lead_id, _number = await s.person(world.tenant, world.agent, number=FIRST)
    await _start(world.tenant, made, lead_id)
    await s.drive_all(world.tenant)
    booked = await world.asks(FIRST, _in(hours=26), direction="inbound", status="no_answer")
    assert (await s.dial_due(world.tenant))["dialled"] == 0
    await _change(world, booked)
    assert (await s.dial_due(world.tenant))["dialled"] == 1


async def test_a_new_enquiry_that_waited_for_their_time_is_rung(world: World) -> None:  # noqa: F811
    await set_new_lead_call(world.tenant, agent_id=world.agent)
    booked = await world.asks(
        FIRST, _in(hours=20), direction="inbound", status="no_answer", outcome="missed"
    )
    answer = await world.fills(await world.form(), FIRST)
    assert answer["blocked"] == standing.HELD_RULE
    waits = await world.one(
        "SELECT last_refusal_reason FROM scheduled_callbacks WHERE source_call_id IS NULL"
    )
    assert waits[0] == standing.HELD_REASONS["their_time"]
    await _change(world, booked)
    assert (await s.dial_due(world.tenant))["dialled"] == 1


async def test_a_call_held_for_the_quiet_time_keeps_to_the_accounts_hours(
    world: World,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a Follow-up's call that waited for the quiet time is made after the account's own
    closing time, which the dial gate does not know, or at another time than the page says."""
    made = await publish(
        world.tenant, steps=[{"id": "s1", "kind": "call", "agent_id": str(world.agent)}]
    )
    lead_id, _number = await s.person(world.tenant, world.agent, number=FIRST)
    await _start(world.tenant, made, lead_id)
    await s.drive_all(world.tenant)
    await world.talked(FIRST)
    opens = datetime.now(UTC) + timedelta(hours=15)
    monkeypatch.setattr(runner.lead_policy, "align", lambda _plan, at: max(at, opens))
    await s.dial_due(world.tenant)
    row = await world.one("SELECT status, next_attempt_at FROM scheduled_callbacks")
    assert tuple(row) == ("scheduled", opens)
