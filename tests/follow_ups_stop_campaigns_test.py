"""Stop everything reaches the campaigns somebody is on as well (D-1418)."""

from __future__ import annotations

from uuid import UUID

import pytest
from apps.api.campaigns import controls
from apps.api.db.session import tenant_session
from apps.api.follow_ups import plan
from apps.workers import campaign_dispatch
from sqlalchemy import text
from tests import people_first_support as s
from tests.calling_out_2026_12_27_test import _start as _launch
from tests.campaign_controls_test import _campaign
from tests.campaign_journey_2026_12_25_test import (
    _daytime,  # noqa: F401
    _leave_the_platform_quiet,  # noqa: F401
    _ready,
)
from tests.follow_ups_runs_test import _start
from tests.follow_ups_support import publish

pytestmark = [pytest.mark.rls]

STOPPED, OTHER = "+919876500000", "+919876500001"


async def _stop(tenant_id: UUID, lead_id: UUID) -> plan.Stopped:
    async with tenant_session(tenant_id) as session:
        return await plan.stop_all(session, tenant_id=tenant_id, lead_id=lead_id, user_id=None)


async def _rung(tenant_id: UUID) -> set[str]:
    async with tenant_session(tenant_id) as session:
        found = await session.execute(text("SELECT to_e164 FROM calls"))
        return {str(one) for one in found.scalars()}


async def _tick(tenant_id: UUID) -> None:
    """Everything that is due for this account: Follow-ups, waiting calls and campaigns. A campaign
    that called nobody on a pass is left alone for some seconds, which have gone by here: without
    that, nobody would be called whatever Stop did."""
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE campaigns SET dial_held_until = NULL"))
    await s.drive_all(tenant_id)
    await s.dial_due(tenant_id)
    await campaign_dispatch.dispatch_campaign_tick({})


async def test_stop_reaches_two_campaigns_and_two_follow_ups_at_once() -> None:
    """FAILS IF: any of the four still rings them, or a second press does something again."""
    account = await _ready()
    tenant_id = account.tenant_id
    first, second = [await _campaign(account, contacts=2) for _ in range(2)]
    over = await _campaign(account, contacts=2, status="cancelled")
    lead_id, _ = await s.person(tenant_id, account.agent_id, number=STOPPED)
    for campaign_id in (first, second):
        await _launch(account, campaign_id)
    for name in ("One", "Two"):
        made = await publish(
            tenant_id,
            steps=[{"id": "s1", "kind": "call", "agent_id": str(account.agent_id)}],
            name=name,
        )
        await _start(tenant_id, made, lead_id)

    done = await _stop(tenant_id, lead_id)
    assert done == plan.Stopped(follow_ups=2, calls=0, bookings=0, campaigns=2)
    row = await s.seen(tenant_id, STOPPED)
    assert row is None or (row.next, row.things, row.waits) == (None, [], None)
    for _ in range(2):
        await _tick(tenant_id)
        await s.passes(tenant_id, hours=1)
    # The other person of the same campaigns is rung, so the tick did call out.
    assert await _rung(tenant_id) == {OTHER}

    standing = (
        "SELECT campaign_id, included, left_out, status, updated_at FROM campaign_contacts "
        "WHERE phone_e164 = :p ORDER BY campaign_id"
    )
    async with tenant_session(tenant_id) as session:
        before = (await session.execute(text(standing), {"p": STOPPED})).all()
    assert {(one.campaign_id, one.left_out) for one in before} == {
        (first, "listed"),
        (second, "listed"),
        (over, None),
    }
    assert await _stop(tenant_id, lead_id) == plan.Stopped(0, 0, 0, 0)
    async with tenant_session(tenant_id) as session:
        assert (await session.execute(text(standing), {"p": STOPPED})).all() == before

    # The owner changes their mind on one campaign's own page.
    async with tenant_session(tenant_id) as session:
        people, _total = await controls.left_out_people(session, campaign_id=first)
        ids = [UUID(str(one["id"])) for one in people]
        assert await controls.put_back(session, campaign_id=first, contact_ids=ids) == 1
        # The line the other person's call was on is free again.
        await session.execute(text("UPDATE calls SET status = 'completed', ended_at = now()"))
    await _tick(tenant_id)
    assert STOPPED in await _rung(tenant_id)


async def test_stop_while_a_campaign_rings_them_takes_the_next_try_away() -> None:
    """FAILS IF: somebody stopped while their phone rings is tried again when nobody picks up."""
    account = await _ready()
    tenant_id = account.tenant_id
    campaign_id = await _campaign(account, contacts=2)
    lead_id, _ = await s.person(tenant_id, account.agent_id, number=STOPPED)
    await _launch(account, campaign_id)
    await _tick(tenant_id)
    assert await _rung(tenant_id) == {STOPPED, OTHER}
    assert (await _stop(tenant_id, lead_id)).campaigns == 1
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE calls SET status = 'no_answer', ended_at = now()"))
        await session.execute(
            text("UPDATE campaign_contacts SET status = 'pending', next_attempt_at = now()")
        )
    await s.passes(tenant_id, hours=5)
    await _tick(tenant_id)
    async with tenant_session(tenant_id) as session:
        tries = await session.execute(text("SELECT to_e164, count(*) FROM calls GROUP BY to_e164"))
        assert {str(one[0]): one[1] for one in tries} == {STOPPED: 1, OTHER: 2}
