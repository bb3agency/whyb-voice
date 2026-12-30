"""One business calls people for a week, with the clock moved day by day through the real tick.

Two campaigns share some of their people: one follows the business's hours (10 to 6, closed on
Sunday, one holiday), the other has mornings of its own, every day, and starts itself three times a
week. Who was rung when is kept by the test and judged by its own arithmetic, not by ours; what the
pages say on the way has to agree with it.
"""

from __future__ import annotations

import random
from collections import Counter
from collections.abc import AsyncIterator
from datetime import datetime, time, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.campaigns.not_cold_calling import STATEMENT_VERSION
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.workers import campaign_dispatch
from apps.workers.campaign_dispatch import resolve_campaign_contact
from httpx import AsyncClient
from sqlalchemy import text
from tests.campaign_controls_test import Account, _client
from tests.campaign_journey_2026_12_25_test import _leave_the_platform_quiet, _ready
from tests.moved_clock import (
    MovedClock,
    a_monday,
    forget_moved_days,
    make_moved_clock,
    moved_clock,
)
from tests.shared_lines_support import only_these_clients
from whyb_shared.calling_window import IST

__all__ = ["_leave_the_platform_quiet"]

pytestmark = [pytest.mark.rls]

MONDAY = a_monday(at=time(8, 55), tz=IST)
HOLIDAY = MONDAY.date() + timedelta(days=3)
#: How long after the tick a call is over, and so how late a start inside the hours may read.
A_CALL: timedelta = timedelta(minutes=2)
Placed = tuple[datetime, str, str]


@pytest.fixture
async def clock(monkeypatch: pytest.MonkeyPatch) -> AsyncIterator[MovedClock]:
    monkeypatch.setattr(campaign_dispatch, "_outbound_pool", lambda: 10_000)
    monkeypatch.setattr(get_settings(), "agents_hold_engine_agent", False)
    await make_moved_clock()
    with moved_clock() as moved:
        yield moved
    await forget_moved_days()


async def _hours(account: Account) -> None:
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO lead_call_policies (id, tenant_id, hours_start, hours_end, days, "
                "holidays, created_at, updated_at) VALUES (gen_random_uuid(), :t, '10:00', "
                "'18:00', ARRAY['mon','tue','wed','thu','fri','sat'], CAST(:h AS date[]), "
                "now(), now())"
            ),
            {"t": account.tenant_id, "h": [HOLIDAY.isoformat()]},
        )


async def _make(client: AsyncClient, account: Account, people: range, **settings: Any) -> str:
    made = await client.post(
        "/v1/campaigns",
        json={
            "agent_id": str(account.agent_id),
            "name": f"List of {len(people)}",
            "classification": "service",
            "concurrency": 10,
            **settings,
        },
    )
    assert made.status_code == 201, made.text
    campaign = str(made.json()["id"])
    added = await client.post(
        f"/v1/campaigns/{campaign}/contacts",
        json={"contacts": [{"phone": f"98765{n:05d}", "name": f"P{n}"} for n in people]},
    )
    assert added.json()["added"] == len(people), added.text
    ticked = await client.post(
        f"/v1/campaigns/{campaign}/not-cold-calling",
        json={"confirmed": True, "statement_version": STATEMENT_VERSION},
    )
    assert ticked.status_code == 204, ticked.text
    return campaign


async def _tick(account: Account, clock: MovedClock, luck: random.Random) -> list[Placed]:
    """One tick, and every call it placed: over two minutes later, one in three answered."""
    # Leases and holds are kept in real seconds; hours have gone by here.
    redis = get_redis()
    await redis.delete(campaign_dispatch.TICK_LEASE_KEY, campaign_dispatch._ANOTHER_PASS_KEY)
    await campaign_dispatch.dispatch_campaign_tick({})
    async with tenant_session(account.tenant_id) as session:
        rung = (
            await session.execute(
                text("SELECT id, to_e164, campaign_id FROM calls WHERE status = 'queued'")
            )
        ).all()
    at = clock.now(IST)
    clock.on(minutes=A_CALL.total_seconds() / 60)
    for call, _to, _campaign in rung:
        status = "completed" if luck.random() < 0.35 else "no_answer"
        async with tenant_session(account.tenant_id) as session:
            await session.execute(
                text(
                    "UPDATE calls SET status = :s, started_at = now(), ended_at = now(), "
                    "duration_s = :d WHERE id = :c"
                ),
                {"s": status, "d": 60 if status == "completed" else 0, "c": call},
            )
            await resolve_campaign_contact(
                session, tenant_id=account.tenant_id, call_id=call, call_status=status
            )
    return [(at, str(to), str(campaign)) for _call, to, campaign in rung]


async def test_a_week_of_two_campaigns(monkeypatch: pytest.MonkeyPatch, clock: MovedClock) -> None:
    luck = random.Random(7)
    clock.at(MONDAY)
    account = await _ready()
    only_these_clients(monkeypatch, {account.tenant_id: 0})
    await _hours(account)
    placed: list[Placed] = []
    async with _client() as client:
        client.headers.update(account.headers)
        shop = await _make(
            client, account, range(60), retry_policy={"max_attempts": 3, "gaps_minutes": [30, 120]}
        )
        assert (await client.post(f"/v1/campaigns/{shop}/launch")).status_code == 200
        mornings = await _make(
            client,
            account,
            range(50, 80),
            retry_policy={"max_attempts": 2, "gaps_minutes": [1440]},
            calling_hours={"start": "09:00", "end": "12:00"},
            calling_days=["mon", "tue", "wed", "thu", "fri", "sat", "sun"],
        )
        weekly = await client.post(
            f"/v1/campaigns/{mornings}/recurrence", json={"days": [2, 4, 7], "at": "09:00"}
        )
        assert weekly.status_code == 200, weekly.text

        now = MONDAY
        while now < MONDAY + timedelta(days=13):
            clock.at(now)
            placed += await _tick(account, clock, luck)
            for campaign in (shop, mornings):
                page = (await client.get(f"/v1/campaigns/{campaign}")).json()
                assert sum(page["contacts"].values()) == page["total"]
                if repeat := page["recurrence"]:
                    said = datetime.fromisoformat(repeat["next_occurrence_at"])
                    assert said > clock.now(IST) - timedelta(hours=1), "a day that has gone by"
            # Five to every hour from nine to seven, so just before each opening and closing, and
            # once at night.
            hours = 1 if time(8) < now.time() < time(18) else 5 if now.time() < time(19) else 9
            now += timedelta(hours=hours)
        results = {
            campaign: (await client.get(f"/v1/campaigns/{campaign}/results")).json()
            for campaign in (shop, mornings)
        }
        ends = {
            campaign: (await client.get(f"/v1/campaigns/{campaign}")).json()["status"]
            for campaign in (shop, mornings)
        }

    for at, _to, campaign in placed:
        assert at.date() != HOLIDAY, "the holiday list closes every campaign"
        opens, closes = (time(10), time(18)) if campaign == shop else (time(9), time(12))
        assert opens <= at.time() < closes, at
        assert campaign == mornings or at.weekday() != 6, at
    assert {at.weekday() for at, _to, campaign in placed if campaign == mornings} - {0}, "it ran"
    # Nobody of the second list is rung before its first start, on Tuesday at nine.
    assert min(at for at, _to, c in placed if c == mornings) >= datetime.combine(
        MONDAY.date() + timedelta(days=1), time(9), IST
    )
    tries: Counter[tuple[str, str]] = Counter((to, c) for _at, to, c in placed)
    assert max(n for (_to, c), n in tries.items() if c == shop) <= 3
    assert max(n for (_to, c), n in tries.items() if c == mornings) <= 2
    assert max(Counter((to, at.date()) for at, to, _c in placed).values()) <= 3
    last: dict[tuple[str, str], datetime] = {}
    for at, to, campaign in placed:
        gap = timedelta(minutes=30) if campaign == shop else timedelta(days=1)
        before = last.get((to, campaign))
        assert before is None or at - before >= gap - A_CALL, (before, at)
        last[(to, campaign)] = at
    for campaign, said in results.items():
        assert said["calls"] == sum(1 for _at, _to, c in placed if c == campaign)
        assert said["tried"] == len({to for _at, to, c in placed if c == campaign})
        assert said["outcomes"]["not_called"] == 0, said["outcomes"]
    # Everybody was reached or tried as often as asked: one is over, the other waits for new people.
    assert ends == {shop: "completed", mornings: "scheduled"}
    assert UUID(shop) != UUID(mornings)
