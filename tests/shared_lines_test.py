"""What is measured, kept and said of the shared lines (D-1210): the lines our busiest hours need, a
campaign's speed and finish on its page, the operator's view, and the two tables behind them."""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.campaigns import finish
from apps.api.campaigns.service import campaign_progress
from apps.api.core.redis import get_redis
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import line_capacity, line_events, line_pool
from apps.api.engine.line_capacity import Capacity
from apps.workers import campaign_dispatch, campaign_finish, line_refill, line_reserve
from sqlalchemy import text
from tests import engine_dial_hold_test as hold
from tests.callback_dispatch_test import _book, _dialable_tenant
from tests.engine_dial_hold_test import _daytime  # noqa: F401 - autouse
from tests.numbers_support import admin_headers, client_headers, http
from tests.shared_lines_support import only_these_clients

NOW = datetime(2026, 12, 26, 6, 0, tzinfo=UTC)


async def _set_capacity(**values: Any) -> None:
    names = ", ".join(f"{name} = :{name}" for name in values)
    async with untenanted_session() as session:
        await session.execute(text(f"UPDATE call_capacity SET {names} WHERE id = 1"), values)


# --- what was measured ----------------------------------------------------------------------


def test_the_lower_limit_is_worked_to_until_it_lapses() -> None:
    lowered = Capacity(carrier_working=8, carrier_working_until=NOW + timedelta(minutes=5))
    assert lowered.carrier_lines(50, NOW) == 8
    assert lowered.carrier_lines(5, NOW) == 5, "a setting below it is still the limit"
    assert lowered.carrier_lines(50, NOW + timedelta(minutes=6)) == 50


def test_busy_hours_keep_more_lines_never_fewer_and_never_more_than_half() -> None:
    busy = Capacity(inbound_lines=9, inbound_at=NOW)
    assert busy.kept_for_callers(50, 3, NOW) == 9
    assert busy.kept_for_callers(10, 3, NOW) == 5
    assert busy.kept_for_callers(10, 7, NOW) == 7, "an operator may keep more than half"
    assert busy.kept_for_callers(50, 3, NOW + timedelta(days=3)) == 3, "and an old answer is none"


def test_only_a_recent_comparison_takes_lines_away() -> None:
    found = Capacity(carrier_listed=9, carrier_counted=6, carrier_compared_at=NOW)
    assert found.unexplained(NOW) == 3
    assert found.unexplained(NOW + timedelta(hours=1)) == 0
    fewer = Capacity(carrier_listed=2, carrier_counted=6, carrier_compared_at=NOW)
    assert fewer.unexplained(NOW) == 0


async def test_refusals_in_one_burst_are_one_finding(monkeypatch: pytest.MonkeyPatch) -> None:
    await _set_capacity(
        carrier_working=None,
        carrier_refused_at=None,
        carrier_refusals=0,
        carrier_refusals_since=None,
    )
    told: list[str] = []
    monkeypatch.setattr(line_capacity, "alert", lambda _stage, code, **_: told.append(code))
    for _ in range(4):
        await line_capacity.note_lines_refused(counted=7)
    async with untenanted_session() as session:
        assert (await line_capacity.read_capacity(session)).carrier_working is None
    assert told == []
    await _set_capacity(carrier_refused_at=datetime.now(UTC) - timedelta(seconds=30))
    await line_capacity.note_lines_refused(counted=50, about_account=False)
    assert told == [], "a series of numbers with lines of its own says nothing about the account"
    await _set_capacity(carrier_refused_at=datetime.now(UTC) - timedelta(seconds=30))
    await line_capacity.note_lines_refused(counted=7)
    async with untenanted_session() as session:
        assert (await line_capacity.read_capacity(session)).carrier_working == 7
    assert told == [line_capacity.ALERT_LIMIT]
    await _set_capacity(carrier_working=None, carrier_refused_at=None, carrier_refusals=0)


async def test_the_reserve_is_worked_out_from_the_busiest_hour() -> None:
    """Thirty calls of twenty minutes begun in one hour of last week: ten on at once on average,
    which one caller in a hundred refused needs eighteen lines for."""
    tenant, _campaign = await hold._campaign(("9840000001",))
    hour = (datetime.now(UTC) - timedelta(days=7)).replace(minute=0, second=0, microsecond=0)
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "started_at, ended_at, created_at) SELECT gen_random_uuid(), a.tenant_id, a.id, "
                "'busy-' || gen_random_uuid(), 'inbound', 'completed', s.at, "
                "s.at + interval '20 minutes', s.at FROM (SELECT * FROM agents LIMIT 1) a, "
                "(SELECT CAST(:hour AS timestamptz) + n * interval '80 seconds' AS at "
                " FROM generate_series(0, 29) n) s"
            ),
            {"hour": hour},
        )
    said = await line_reserve.work_out_line_reserve({})
    async with untenanted_session() as session:
        capacity = await line_capacity.read_capacity(session)
    assert capacity.inbound_lines is not None and capacity.inbound_lines >= 17, said
    async with tenant_session(tenant) as session:
        await session.execute(text("DELETE FROM calls WHERE engine_call_id LIKE 'busy-%'"))
    await _set_capacity(inbound_lines=None, inbound_at=None)


# --- one pass at a time ----------------------------------------------------------------------


async def test_a_line_freed_during_a_pass_is_filled_by_one_more(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await get_redis().delete(campaign_dispatch._TICK_LEASE_KEY, campaign_dispatch._ANOTHER_PASS_KEY)
    asked: list[str | None] = []

    async def enqueue(job: str, *_: Any, job_id: str | None = None, **__: Any) -> str:
        asked.append(job_id)
        return job

    passes: list[str] = []

    async def pass_() -> str:
        passes.append("began")
        if len(passes) == 1:
            assert await line_refill.refill_call_lines({}) == "another_pass_will"
        return "done"

    monkeypatch.setattr(line_events, "enqueue", enqueue)
    monkeypatch.setattr(campaign_dispatch, "_run_tick", pass_)
    assert await campaign_dispatch.dispatch_campaign_tick({}) == "done"
    assert len(passes) == 1, "never two at once"
    assert len(asked) == 1, "and one more is asked for once the first is over"
    assert await line_refill.refill_call_lines({}) == "done"
    assert len(asked) == 1, "nothing freed meanwhile, so nothing more is asked"


async def test_a_tick_that_meets_a_refill_leaves_it_the_work_and_alarms_nobody(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    told: list[str] = []
    monkeypatch.setattr(campaign_dispatch, "alert", lambda _s, code, **_: told.append(code))
    async with campaign_dispatch._tick_lease(kind="refill") as held:
        assert held
        assert await campaign_dispatch.dispatch_campaign_tick({}) == "handed_to_a_running_refill"
        assert await campaign_dispatch.another_pass_wanted()
    assert told == []
    await get_redis().delete(campaign_dispatch._ANOTHER_PASS_KEY)


async def test_every_line_freed_within_a_second_is_one_job(monkeypatch: pytest.MonkeyPatch) -> None:
    jobs: list[tuple[str | None, datetime]] = []

    async def enqueue(
        _job: str, *_: Any, job_id: str | None = None, _defer_until: datetime, **__: Any
    ) -> None:
        jobs.append((job_id, _defer_until))

    monkeypatch.setattr(line_events, "enqueue", enqueue)
    before = datetime.now(UTC)
    for _ in range(5):
        await line_events.ask_for_refill()
    assert len({job for job, _at in jobs}) <= 2
    for _job, at in jobs:
        assert timedelta(0) < at - before <= timedelta(seconds=1.5)


# --- a campaign's page -------------------------------------------------------------------------


async def _calls_like_these(tenant: UUID, campaign: UUID, *, calls: int) -> None:
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, campaign_id, engine_call_id, "
                "direction, status, to_e164, created_at, started_at, ended_at) "
                "SELECT gen_random_uuid(), c.tenant_id, c.agent_id, c.id, "
                "'was-' || gen_random_uuid(), 'outbound', "
                "CASE WHEN n % 2 = 0 THEN 'completed' ELSE 'no_answer' END, NULL, s.at, s.at, "
                "s.at + make_interval(secs => CASE WHEN n % 2 = 0 THEN 70 ELSE 30 END) "
                "FROM campaigns c, generate_series(1, :n) n, LATERAL (SELECT now() "
                "- interval '3 days' + n * interval '1 minute' AS at) s WHERE c.id = :c"
            ),
            {"n": calls, "c": campaign},
        )


async def _page(tenant: UUID, campaign: UUID) -> dict[str, Any]:
    async with tenant_session(tenant) as session:
        return await campaign_progress(session, campaign)


async def test_a_campaigns_page_says_its_speed_and_when_it_ends(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, campaign = await hold._campaign(tuple(f"98400001{n:02d}" for n in range(12)))
    only_these_clients(monkeypatch, {tenant: 0})
    monkeypatch.setattr("apps.api.campaigns.speed.outbound_line_pool", lambda: 7)
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE campaigns SET concurrency = 5"))
        await session.execute(text("UPDATE organizations SET call_lines = NULL"))
    page = await _page(tenant, campaign)
    assert page["speed"] == {"now": 0, "up_to": 5, "floor": 2, "limited_by": "campaign_setting"}
    assert page["finish"]["state"] == "learning", "nothing is made up"

    assert await campaign_finish.estimate_one(tenant, campaign) in ("learning", "ready")
    await _calls_like_these(tenant, campaign, calls=80)
    assert await campaign_finish.estimate_one(tenant, campaign) == "ready"
    end = (await _page(tenant, campaign))["finish"]
    assert (end["state"], end["based_on"], end["calls_used"]) == ("ready", "campaign", 80)
    assert end["from"] <= end["at"] <= end["to"]
    async with tenant_session(tenant) as session:
        rows = (await session.execute(text("SELECT count(*) FROM campaign_finishes"))).scalar()
    assert rows == 1, "worked out again in place within the half hour"

    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE campaigns SET status = 'paused'"))
        counted = (await session.execute(text("SELECT counted FROM campaign_finishes"))).scalar()
    assert counted is False, "a campaign that was paused is no test of the estimate"
    page = await _page(tenant, campaign)
    assert page["finish"]["state"] == "paused" and page["finish"]["at"] is None
    assert page["speed"]["limited_by"] == "not_calling"


async def test_what_holds_a_campaign_is_named(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant, campaign = await hold._campaign(tuple(f"98400002{n:02d}" for n in range(9)))
    rival, _theirs = await hold._campaign(tuple(f"98400003{n:02d}" for n in range(9)))
    only_these_clients(monkeypatch, {tenant: 0, rival: 0})
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE campaigns SET concurrency = 8"))
        await session.execute(text("UPDATE organizations SET call_lines = NULL"))
    async with tenant_session(rival) as session:
        await session.execute(text("UPDATE campaigns SET concurrency = 8"))

    async def limited(lines: int) -> tuple[int, str]:
        monkeypatch.setattr("apps.api.campaigns.speed.outbound_line_pool", lambda: lines)
        speed = (await _page(tenant, campaign))["speed"]
        return speed["up_to"], speed["limited_by"]

    assert await limited(8) == (4, "lines_shared"), "eight lines and two campaigns wanting eight"
    assert await limited(40) == (8, "campaign_setting")
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE organizations SET call_lines = 3"))
    assert await limited(40) == (3, "client_limit")
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE organizations SET call_lines = NULL"))
        await session.execute(
            text(
                "UPDATE campaign_contacts SET status = 'connected' WHERE id NOT IN "
                "(SELECT id FROM campaign_contacts LIMIT 1)"
            )
        )
    assert (await limited(40))[1] == "people_left"


async def test_a_finished_campaign_scores_its_first_estimate(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant, campaign = await hold._campaign(("9840000401",))
    only_these_clients(monkeypatch, {tenant: 0})
    await _calls_like_these(tenant, campaign, calls=40)
    await campaign_finish.estimate_one(tenant, campaign)
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE campaigns SET status = 'completed'"))
    page = await _page(tenant, campaign)
    assert page["finish"]["state"] == "done" and page["finish"]["at"] is not None
    async with untenanted_session() as session:
        scores = (
            await session.execute(
                text("SELECT inside, off FROM campaign_finish_scores(now() - interval '1 minute')")
            )
        ).all()
    assert len(scores) >= 1
    assert "scored=" in await campaign_finish.learn_how_calls_go({})
    async with untenanted_session() as session:
        shapes = (await session.execute(text("SELECT call_shapes FROM call_capacity"))).scalar()
    assert sum(row[3] for row in shapes["*"]) >= 40
    assert all(set(map(type, row)) <= {int, bool} for rows in shapes.values() for row in rows), (
        "counts and nothing else leave a client"
    )


async def test_a_draft_may_ask_and_a_stranger_may_not(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant, campaign = await hold._campaign(("9840000501",))
    other, _theirs = await hold._campaign(("9840000502",))
    asked: list[Any] = []

    async def enqueue(job: str, payload: Any, **_: Any) -> str:
        asked.append((job, payload))
        return job

    monkeypatch.setattr(finish, "enqueue", enqueue)
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE campaigns SET status = 'draft'"))
    async with http() as client:
        path = f"/v1/campaigns/{campaign}/finish-estimate"
        refused = await client.post(path, headers=await client_headers(other))
        answer = await client.post(path, headers=await client_headers(tenant))
        page = await client.get(f"/v1/campaigns/{campaign}", headers=await client_headers(tenant))
    assert refused.status_code == 404
    assert answer.status_code == 202, answer.text
    assert answer.json() == {
        "state": "learning",
        "at": None,
        "from": None,
        "to": None,
        "based_on": None,
        "calls_used": 0,
    }
    assert asked == [
        (finish.ESTIMATE_JOB, {"tenant_id": str(tenant), "campaign_id": str(campaign)})
    ]
    assert page.status_code == 200, page.text
    assert set(page.json()["speed"]) == {"now", "up_to", "floor", "limited_by"}


# --- the operator's view and the tables ---------------------------------------------------------


async def test_the_console_shows_the_pool_and_only_to_an_operator() -> None:
    async with http() as client:
        headers = await admin_headers()
        answer = await client.get("/v1/ops/call-capacity", headers=headers)
        tenant, _campaign = await hold._campaign(("9840000601",))
        stranger = await client.get("/v1/ops/call-capacity", headers=await client_headers(tenant))
    assert answer.status_code == 200, answer.text
    body = answer.json()
    assert (body["guaranteed_per_client"], body["most_per_client"]) == (2, 10)
    assert body["lines"] >= body["kept_for_callers"] >= 1
    assert body["carrier"] is None, "the fake engine's calls go over no Plivo account"
    assert stranger.status_code in (401, 403)


@pytest.mark.rls
@pytest.mark.parametrize("table", ["relayed_calls", "campaign_finishes"])
async def test_neither_table_shows_another_clients_rows(table: str) -> None:
    owner, campaign = await hold._campaign(("9840000701",))
    other, _theirs = await hold._campaign(("9840000702",))
    insert = {
        "relayed_calls": "INSERT INTO relayed_calls (id, tenant_id, carrier, "
        "carrier_call_id, legs) VALUES (:id, :t, 'plivo', :key, 2)",
        "campaign_finishes": "INSERT INTO campaign_finishes (id, tenant_id, campaign_id, "
        "state) VALUES (:id, :t, :c, 'learning')",
    }[table]
    values = {"id": uuid7(), "t": owner, "key": uuid.uuid4().hex, "c": campaign}
    async with tenant_session(owner) as session:
        await session.execute(text(insert), values)
    for reader in (other, None):
        opened = untenanted_session() if reader is None else tenant_session(reader)
        async with opened as session:
            assert await session.scalar(text(f"SELECT count(*) FROM {table}")) == 0
            for change in (f"UPDATE {table} SET updated_at = now()", f"DELETE FROM {table}"):
                done = await session.execute(text(change))
                assert done.rowcount == 0  # type: ignore[attr-defined]
    async with tenant_session(owner) as session:
        assert await session.scalar(text(f"SELECT count(*) FROM {table}")) == 1
    with pytest.raises(Exception, match="row-level security"):
        async with tenant_session(other) as session:
            await session.execute(text(insert), {**values, "id": uuid7(), "key": "x"})


async def test_a_campaign_that_could_call_nobody_gives_its_lines_up_for_a_minute(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stuck, _campaign = await hold._campaign(("9840000801",))
    ready, _theirs = await hold._campaign(("9840000802",))
    only_these_clients(monkeypatch, {stuck: 0, ready: 0})
    monkeypatch.setattr(campaign_dispatch, "_outbound_pool", lambda: 1)
    real = campaign_dispatch._dispatch_for_campaign

    async def nobody(tenant: UUID, *args: Any) -> dict[str, int]:
        if tenant == stuck:
            return {"dialled": 0, "blocked": 0, "exhausted": 0}
        return await real(tenant, *args)

    monkeypatch.setattr(campaign_dispatch, "_dispatch_for_campaign", nobody)
    for _ in range(2):
        await campaign_dispatch._run_tick()
    assert len(await hold._calls(ready)) == 1, "one line, and the stuck campaign had it first"
    async with untenanted_session() as session:
        pool = await line_pool.read_pool(session, outbound=1)
    assert pool.clients[stuck].wants == 0


async def test_a_client_another_test_left_takes_no_line_here(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Its call-back, due now, rang on the one line of the test above once in many runs."""
    stranger, agent = await _dialable_tenant()
    await _book(stranger, agent)
    ready, _campaign = await hold._campaign(("9840000803",))
    only_these_clients(monkeypatch, {ready: 0})
    monkeypatch.setattr(campaign_dispatch, "_outbound_pool", lambda: 1)
    await campaign_dispatch._run_tick()
    assert (len(await hold._calls(ready)), len(await hold._calls(stranger))) == (1, 0)


async def test_a_client_whose_call_backs_fail_costs_the_others_only_its_own_lines(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The visit fails on every tick, a row nobody can read say. It was charged five lines, all
    there are, though it had been given one; the others called nobody for as long as it did."""
    broken, agent = await _dialable_tenant()
    await _book(broken, agent)
    ready, _campaign = await hold._campaign(("9840000804", "9840000805"))
    only_these_clients(monkeypatch, {broken: 0, ready: 0})
    monkeypatch.setattr(campaign_dispatch, "_outbound_pool", lambda: 3)

    async def fails(tenant: UUID, slots: int) -> dict[str, int]:
        assert (tenant, slots) == (broken, 1)
        raise ValueError("a row nobody can read")

    monkeypatch.setattr(campaign_dispatch, "dispatch_due_callbacks", fails)
    await campaign_dispatch._run_tick()
    assert len(await hold._calls(ready)) == 2


async def test_a_person_rung_into_a_room_takes_a_turn_like_every_other_dial(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The warm hand-over starts a call too, and Plivo's calls a second are the whole account's."""
    from apps.api.engine import plivo_mpc

    seen: list[str] = []

    class Line:
        name = "plivo"

        async def stop_streams(self, _call: str) -> None: ...

        async def request(self, _method: str, _path: str, **_: Any) -> dict[str, Any]:
            seen.append("rung")
            return {}

    async def turn(name: str, _rate: int) -> float:
        seen.append(f"turn:{name}")
        return 0.0

    async def deadline(*_: Any) -> None: ...

    monkeypatch.setattr(plivo_mpc, "take_dial_slot", turn)
    monkeypatch.setattr(plivo_mpc, "_ends_by_itself", deadline)
    monkeypatch.setattr(
        plivo_mpc.warm,
        "addresses",
        lambda *_: dict.fromkeys(
            ("whisper", "hold", "room", "person"), "https://hooks.example.test"
        ),
    )
    await plivo_mpc.ring_person(
        Line(),  # type: ignore[arg-type]
        "call",
        ref="pipecat:a:b",
        call_id=uuid7(),
        to="+919800000001",
        caller_id="+918040000001",
        number=1,
    )
    assert seen == ["turn:plivo", "rung"]
