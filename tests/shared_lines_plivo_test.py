"""The shared lines from the dial to the hang-up to the next dial, through the real dispatcher, the
real adapter and the real webhook handlers (D-1210).

Plivo is a stand-in that counts lines as its pages say it does (`voice/concepts/account-limits`,
read 26 Dec 2026): every call in and out from the moment it is accepted, a person put through as a
second one, and a dial past the limit answered 403 with no call made. It remembers the most lines it
ever had on, so a test can say the limit was never passed at any moment, and signs its callbacks
as production checks them."""

from __future__ import annotations

import asyncio
import json
import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any
from urllib.parse import parse_qs, urlsplit
from uuid import UUID

import carrier_routes
import httpx
import pytest
import webhook_routes
from apps.api.agents import service as agents_service
from apps.api.core.alerting import alert_scope
from apps.api.core.redis import get_redis
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import carriers, dial_pace, line_capacity, line_events, line_pool
from apps.api.engine import voice_records as records
from apps.api.engine.carriers import PlivoCarrier
from apps.api.engine.pipecat import PipecatEngine
from apps.workers import campaign_dispatch, line_truth, voice_calls
from apps.workers.line_refill import refill_call_lines
from main import app as voice_app
from sqlalchemy import text
from tests import engine_dial_hold_test as hold
from tests.engine_dial_hold_test import _daytime  # noqa: F401 - autouse
from tests.own_call_loop_test import _route, carrier, config  # noqa: F401 - fixture
from tests.own_loop_fakes import LOOP_SETTINGS, plivo_holds_the_test_token, sign_as_plivo
from tests.shared_lines_support import only_these_clients

STAFF = "919812300045"


@dataclass
class Plivo:
    """Our Plivo account."""

    limit: int = 50
    #: Accepted into its queue instead of placed, to be met at the limit later.
    queues: bool = False
    live: dict[str, dict[str, str]] = field(default_factory=dict)
    queued: dict[str, dict[str, str]] = field(default_factory=dict)
    ended: set[str] = field(default_factory=set)
    asked_to_dial: int = 0
    refused: int = 0
    most_on: int = 0

    @property
    def on(self) -> int:
        return len(self.live)

    def _counts(self) -> None:
        self.most_on = max(self.most_on, self.on)
        assert self.on <= self.limit, "Plivo never has more on than its limit"

    def answer(self, request: httpx.Request) -> httpx.Response:
        path = request.url.path.split(f"/Account/{LOOP_SETTINGS['plivo_auth_id']}", 1)[1]
        if request.method == "POST" and path == "/Call/":
            return self._dial(json.loads(request.content))
        if path == "/Call/":
            ids = {"live": self.live, "queued": self.queued}.get(request.url.params["status"], {})
            offset = int(request.url.params["offset"])
            return httpx.Response(200, json={"calls": list(ids)[offset : offset + 20]})
        if path.startswith("/Subaccount/"):
            return httpx.Response(200, json={"objects": [], "meta": {"total_count": 0}})
        if path.startswith("/Number/"):
            return httpx.Response(200, json={"subaccount": None, "application": None})
        call_id = path.removeprefix("/Call/").rstrip("/")
        if call_id in self.ended:
            return httpx.Response(
                200,
                json={
                    "call_uuid": call_id,
                    "call_state": "NO_ANSWER",
                    "end_time": "2026-08-11 11:01:00+05:30",
                    "hangup_cause_name": "No Answer",
                    "call_duration": 0,
                },
            )
        return httpx.Response(404, json={"error": "not found"})

    def _dial(self, body: dict[str, Any]) -> httpx.Response:
        self.asked_to_dial += 1
        call_id = str(uuid.uuid4())
        if self.queues:
            self.queued[call_id] = body
        elif self.on >= self.limit:
            self.refused += 1
            return httpx.Response(
                403, json={"api_id": str(uuid.uuid4()), "error": "Concurrency Limit Breached"}
            )
        else:
            self.live[call_id] = body
            self._counts()
        return httpx.Response(201, json={"message": "call fired", "request_uuid": call_id})

    def rings_in(self) -> str:
        call_id = f"in-{uuid.uuid4()}"
        self.live[call_id] = {}
        self._counts()
        return call_id

    def drop_queued(self, call_id: str) -> dict[str, str]:
        return self.queued.pop(call_id)


@dataclass
class World:
    plivo: Plivo
    hooks: httpx.AsyncClient
    #: What the handlers and the workers put on the queue, run by hand.
    jobs: list[tuple[str, Any]]

    async def tick(self) -> str:
        return await campaign_dispatch.dispatch_campaign_tick({})

    async def run_jobs(self) -> int:
        """Everything queued, a refill once however often it was asked for within the second."""
        refills = 0
        while self.jobs:
            job, payload = self.jobs.pop(0)
            if job == "settle_carrier_event":
                await voice_calls.settle_carrier_event({}, payload)
            elif job == line_events.REFILL_JOB:
                self.jobs[:] = [j for j in self.jobs if j[0] != line_events.REFILL_JOB]
                refills += 1
                await refill_call_lines({})
        return refills

    async def hang_up(
        self,
        call_id: str,
        *,
        cause: str = "No Answer",
        code: str = "3000",
        body: dict[str, str] | None = None,
    ) -> httpx.Response:
        """Plivo's hang-up callback, to the address the dial gave."""
        dialled = body or self.plivo.live.pop(call_id, None) or {}
        return await self.tell(
            dialled["hangup_url"],
            {
                "CallUUID": call_id,
                "RequestUUID": call_id,
                "From": dialled["from"],
                "To": dialled["to"],
                "Direction": "outbound",
                "Event": "Hangup",
                "CallStatus": "no-answer",
                "Duration": "0",
                "HangupCauseName": cause,
                "HangupCauseCode": code,
                "HangupSource": "Plivo",
            },
        )

    async def tell(self, url: str, fields: dict[str, str]) -> httpx.Response:
        at = urlsplit(url)
        answer = await self.hooks.post(f"{at.path}?{at.query}", data=fields)
        assert answer.status_code < 300, answer.text
        return answer


@pytest.fixture
async def world(
    monkeypatch: pytest.MonkeyPatch,
    carrier: Any,  # noqa: F811 - its settings and its loop that takes calls
) -> AsyncIterator[World]:
    # Ten seconds pass between two steps of a test on a busy machine; `_pause_passes` ends it.
    monkeypatch.setattr(line_capacity, "PAUSE", timedelta(minutes=2))
    plivo = Plivo()
    client = httpx.AsyncClient(
        base_url="https://api.plivo.com", transport=httpx.MockTransport(plivo.answer)
    )
    carriers.install_carrier(PlivoCarrier(client))
    jobs: list[tuple[str, Any]] = []

    async def queued(job: str, *args: Any, job_id: str | None = None, **_: Any) -> str:
        jobs.append((job, args[0] if args else None))
        return job_id or job

    monkeypatch.setattr(webhook_routes, "enqueue", queued)
    monkeypatch.setattr(line_events, "enqueue", queued)
    monkeypatch.setattr(carrier_routes, "plivo_tokens", plivo_holds_the_test_token)
    cfg = get_settings()
    monkeypatch.setattr(cfg, "pipecat_max_concurrent_calls", 50)
    monkeypatch.setattr(cfg, "plivo_max_concurrent_calls", 50)
    monkeypatch.setattr(cfg, "own_loop_places_per_business_pct", 100)
    monkeypatch.setattr(cfg, "inbound_reserved_lines", 1)
    # Its own figure is `plivo_limits_test`'s subject.
    monkeypatch.setattr(cfg, "plivo_calls_per_second", 100)
    await get_redis().delete(dial_pace.pace_key("plivo"), campaign_dispatch._ANOTHER_PASS_KEY)
    await _forget_what_was_measured()
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=voice_app),
        base_url="http://hooks",
        event_hooks={"request": [sign_as_plivo]},
    ) as hooks:
        yield World(plivo, hooks, jobs)
    await client.aclose()
    await _forget_what_was_measured()


async def _forget_what_was_measured() -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(
                "UPDATE call_capacity SET carrier_working = NULL, carrier_working_until = NULL, "
                "carrier_refused_at = NULL, carrier_refusals = 0, carrier_refusals_since = NULL, "
                "carrier_listed = NULL, carrier_counted = NULL, carrier_compared_at = NULL, "
                "inbound_lines = NULL, inbound_at = NULL WHERE id = 1"
            )
        )


_people = iter(range(10_000))


async def _business(monkeypatch: pytest.MonkeyPatch, *, people: int, at_once: int = 20) -> UUID:
    """A client whose running campaign dials through our own loop from its own Plivo number."""
    monkeypatch.setattr(get_settings(), "engine", "fake")
    phones = tuple(f"98{next(_people) + 40_000_000:08d}" for _ in range(people))
    tenant, campaign = await hold._campaign(phones)
    async with tenant_session(tenant) as session:
        agent = UUID(str((await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar()))
        await session.execute(text("UPDATE organizations SET call_lines = NULL"))
    monkeypatch.setattr(get_settings(), "engine", "pipecat")
    ref = await PipecatEngine().create_agent(config(tenant, agent, direction="outbound"))
    async with tenant_session(tenant) as session:
        await session.execute(text("DELETE FROM engine_agent_routes"))
        await _route(session, tenant, agent, ref)
        await session.execute(text("UPDATE agents SET engine_agent_ref = :r"), {"r": ref})
        await session.execute(
            text(
                "UPDATE phone_numbers SET provider = 'pipecat', direction = 'both', "
                "engine_number_ref = 'plivo:' || id"
            )
        )
        await session.execute(
            text(
                "UPDATE campaigns SET engine_agent_ref = :r, engine_agent_at = now(), "
                "concurrency = :n WHERE id = :c"
            ),
            {"r": ref, "n": at_once, "c": campaign},
        )
    return tenant


async def _people_of(tenant: UUID) -> list[tuple[str, int]]:
    async with tenant_session(tenant) as session:
        rows = await session.execute(
            text("SELECT status, attempts FROM campaign_contacts ORDER BY created_at, id")
        )
        return [(str(r[0]), int(r[1])) for r in rows]


async def _lines() -> int:
    async with untenanted_session() as session:
        return await line_pool.phone_lines_on(session)


async def test_a_hang_up_places_the_next_call_and_the_limit_is_never_passed(
    monkeypatch: pytest.MonkeyPatch, world: World
) -> None:
    monkeypatch.setattr(get_settings(), "plivo_max_concurrent_calls", 5)
    world.plivo.limit = 5
    tenant = await _business(monkeypatch, people=7)
    only_these_clients(monkeypatch, {tenant: 0})

    await world.tick()
    assert (world.plivo.on, world.plivo.asked_to_dial) == (4, 4), "one of five kept for a caller"

    for expected in (5, 6, 7):
        first = next(iter(world.plivo.live))
        await world.hang_up(first)
        assert world.plivo.asked_to_dial == expected - 1, "the handler itself dials nobody"
        await world.run_jobs()
        assert world.plivo.asked_to_dial == expected, "one freed, one placed, without the tick"
    assert world.plivo.refused == 0
    assert world.plivo.most_on == 4


async def test_a_hang_up_told_twice_or_late_frees_and_refills_once(
    monkeypatch: pytest.MonkeyPatch, world: World
) -> None:
    monkeypatch.setattr(get_settings(), "plivo_max_concurrent_calls", 3)
    world.plivo.limit = 3
    tenant = await _business(monkeypatch, people=6)
    only_these_clients(monkeypatch, {tenant: 0})
    await world.tick()
    assert world.plivo.on == 2
    first = next(iter(world.plivo.live))
    body = world.plivo.live[first]
    await world.hang_up(first)
    assert await world.run_jobs() == 1
    assert (world.plivo.on, world.plivo.asked_to_dial) == (2, 3)

    for late in ({"cause": "No Answer"}, {"cause": "Busy Line", "code": "3010"}):
        await world.hang_up(first, body=body, **late)
        await world.run_jobs()
    assert (world.plivo.on, world.plivo.asked_to_dial) == (2, 3), "nothing freed twice"
    assert await _lines() == 2


async def test_a_403_gives_the_try_back_pauses_and_a_second_lowers_the_limit(
    monkeypatch: pytest.MonkeyPatch, world: World
) -> None:
    """Our setting says 50 and Plivo's real limit is 3."""
    world.plivo.limit = 3
    tenant = await _business(monkeypatch, people=6)
    only_these_clients(monkeypatch, {tenant: 0})

    with alert_scope() as raised:
        await world.tick()
    assert (world.plivo.on, world.plivo.asked_to_dial, world.plivo.refused) == (3, 4, 1), (
        "the rest of the batch waits instead of each being refused"
    )
    assert sorted(await _people_of(tenant)) == [("dialing", 1)] * 3 + [("pending", 0)] * 3
    assert await _lines() == 3, "the refused dial holds nothing"
    assert line_capacity.ALERT_LIMIT not in raised, "one refusal can be a race"

    await _everybody_due(tenant)
    await world.run_jobs()
    await world.tick()
    assert world.plivo.asked_to_dial == 4, "no dial goes out inside the pause"

    await _pause_passes()
    with alert_scope() as raised:
        await world.tick()
    assert (world.plivo.asked_to_dial, world.plivo.refused) == (5, 2)
    assert line_capacity.ALERT_LIMIT in raised

    await _pause_passes()
    await _everybody_due(tenant)
    await world.tick()
    assert world.plivo.asked_to_dial == 5, "it works with three now, and three are on"
    await world.hang_up(next(iter(world.plivo.live)))
    await world.hang_up(next(iter(world.plivo.live)))
    await world.run_jobs()
    assert (world.plivo.asked_to_dial, world.plivo.refused) == (6, 2), (
        "two of the three for calls out, one for a caller, and no more refusals"
    )


async def test_a_queued_dial_dropped_for_the_limit_is_the_same_refusal(
    monkeypatch: pytest.MonkeyPatch, world: World
) -> None:
    world.plivo.queues = True
    tenant = await _business(monkeypatch, people=1)
    only_these_clients(monkeypatch, {tenant: 0})
    await world.tick()
    [queued] = list(world.plivo.queued)
    assert await _lines() == 1, "a dial in Plivo's queue holds a line"
    await world.hang_up(
        queued,
        cause="Concurrency Limit Breached",
        code="5030",
        body=world.plivo.drop_queued(queued),
    )
    await world.run_jobs()
    assert await _lines() == 0
    async with untenanted_session() as session:
        capacity = await line_capacity.read_capacity(session)
    assert capacity.paused(datetime.now(UTC))
    async with tenant_session(tenant) as session:
        call = (await session.execute(text("SELECT id FROM calls"))).scalar_one()
        status = await campaign_dispatch.resolve_campaign_contact(
            session,
            tenant_id=tenant,
            call_id=UUID(str(call)),
            call_status="failed",
            not_placed="lines_full",
        )
    assert status == "pending"
    assert await _people_of(tenant) == [("pending", 0)], "nobody was rung, so no try is spent"


async def test_a_hang_up_that_never_comes_is_found_in_plivos_lists(
    monkeypatch: pytest.MonkeyPatch, world: World
) -> None:
    monkeypatch.setattr(get_settings(), "plivo_max_concurrent_calls", 3)
    world.plivo.limit = 3
    tenant = await _business(monkeypatch, people=4)
    only_these_clients(monkeypatch, {tenant: 0})
    await world.tick()
    lost = next(iter(world.plivo.live))
    del world.plivo.live[lost]
    world.plivo.ended.add(lost)
    assert await line_truth.compare_plivo_lines({}) == "listed=1 counted=2 ended=0 unread=0", (
        "a dial this young may not be listed yet"
    )
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE voice_calls SET created_at = created_at - interval '3 minutes'")
        )

    # The database holds other tests' open calls, which this Plivo has never heard of.
    async def ours(*_: Any, **__: Any) -> list[tuple[UUID, UUID]]:
        async with tenant_session(tenant) as session:
            rows = await session.execute(
                text("SELECT tenant_id, id FROM voice_calls WHERE settled_at IS NULL")
            )
            return [(UUID(str(r[0])), UUID(str(r[1]))) for r in rows]

    monkeypatch.setattr(line_truth.records, "scan_calls", ours)
    assert await line_truth.compare_plivo_lines({}) == "listed=1 counted=1 ended=1 unread=0"
    await world.run_jobs()
    assert (world.plivo.on, world.plivo.asked_to_dial) == (2, 3)
    async with untenanted_session() as session:
        capacity = await line_capacity.read_capacity(session)
    assert (capacity.carrier_listed, capacity.carrier_counted) == (1, 1)


async def test_lines_only_plivo_knows_of_are_left_alone(
    monkeypatch: pytest.MonkeyPatch, world: World
) -> None:
    monkeypatch.setattr(get_settings(), "plivo_max_concurrent_calls", 5)
    world.plivo.limit = 5
    tenant = await _business(monkeypatch, people=6)
    only_these_clients(monkeypatch, {tenant: 0})
    world.plivo.rings_in()
    world.plivo.rings_in()
    await line_truth.compare_plivo_lines({})
    await world.tick()
    assert (world.plivo.on, world.plivo.refused) == (4, 0), "two of its own, two dials, one kept"


async def test_a_caller_put_through_to_a_person_holds_two_lines_until_each_leg_ends(
    monkeypatch: pytest.MonkeyPatch, world: World
) -> None:
    tenant = await _business(monkeypatch, people=1)
    only_these_clients(monkeypatch, {tenant: 0})
    await world.tick()
    [(call_id, body)] = world.plivo.live.items()
    ref = parse_qs(urlsplit(body["hangup_url"]).query)["ref"][0]
    _tenant, row = records.parse_call_ref(ref)
    async with tenant_session(tenant) as session:
        await session.execute(
            text(
                "UPDATE voice_calls SET status = 'in_progress', opened_at = now(), "
                "answered_at = now(), carrier_call_id = :c, handed_over_at = now(), "
                "reported_at = now() WHERE id = :id"
            ),
            {"id": row, "c": call_id},
        )
    assert await _lines() == 2
    async with untenanted_session() as session:
        pool = await line_pool.read_pool(session, outbound=49)
    assert (pool.calls_on, pool.phone_lines) == (0, 2), "off the loop, and still two lines"
    assert pool.clients[tenant].on == 1, "one call of the client's all the same"

    after = body["hangup_url"].replace("/hangup?", "/hand-over-after?") + "&transfer=1"
    await world.tell(
        after,
        {
            "DialALegUUID": call_id,
            "DialBLegUUID": str(uuid.uuid4()),
            "DialStatus": "completed",
            "DialBLegDuration": "42",
            "DialBLegTo": STAFF,
        },
    )
    await world.run_jobs()
    assert await _lines() == 1, "the person hung up; the caller is still on"
    await world.hang_up(call_id, cause="Normal Hangup", code="4000")
    await world.run_jobs()
    assert await _lines() == 0


async def test_a_caller_the_businesss_own_phone_takes_holds_two_lines(
    monkeypatch: pytest.MonkeyPatch, world: World
) -> None:
    """Our loop could not take the caller: no call of ours is on it, and Plivo counts both."""
    from apps.api.reliability.call_claims import callback_address

    tenant = await _business(monkeypatch, people=1)
    only_these_clients(monkeypatch, {tenant: 0})
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE campaigns SET status = 'cancelled'"))
        number = str((await session.execute(text("SELECT e164 FROM phone_numbers"))).scalar())
        await session.execute(
            text(
                "INSERT INTO heal_fallback_phones (id, tenant_id, phone_e164, created_at, "
                "updated_at) VALUES (gen_random_uuid(), :t, :p, now(), now())"
            ),
            {"t": tenant, "p": f"+{STAFF}"},
        )
    base = get_settings().webhook_base_url
    call_id = world.plivo.rings_in()
    said = {
        "CallUUID": call_id,
        "From": "919900000001",
        "To": number[1:],
        "Direction": "inbound",
        "CallStatus": "ringing",
    }
    await world.tell(callback_address(base, "plivo", "answer-fallback"), said)
    await world.run_jobs()
    assert await _lines() == 2
    over = {**said, "CallStatus": "completed", "Duration": "30", "HangupCauseName": "Normal Hangup"}
    for _ in range(2):
        await world.tell(callback_address(base, "plivo", "hangup"), over)
        await world.run_jobs()
    assert await _lines() == 0


async def test_two_dials_racing_for_the_last_line_place_one(
    monkeypatch: pytest.MonkeyPatch, world: World
) -> None:
    monkeypatch.setattr(get_settings(), "plivo_max_concurrent_calls", 2)
    world.plivo.limit = 2
    first = await _business(monkeypatch, people=1)
    second = await _business(monkeypatch, people=1)
    only_these_clients(monkeypatch, {first: 0, second: 0})

    async def dial(tenant: UUID, phone: str) -> str:
        async with tenant_session(tenant) as session:
            agent = (await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar()
            try:
                await agents_service.dispatch_call(
                    session,
                    tenant_id=tenant,
                    agent_id=UUID(str(agent)),
                    lead_id=None,
                    phone_e164=phone,
                )
            except Exception as exc:
                return getattr(exc, "code", type(exc).__name__)
        return "placed"

    async with tenant_session(first) as session:
        await session.execute(text("UPDATE campaigns SET status = 'cancelled'"))
    async with tenant_session(second) as session:
        await session.execute(text("UPDATE campaigns SET status = 'cancelled'"))
    answers = await asyncio.gather(
        *(dial(t, f"+9197{n}{uuid.uuid4().int % 10**7:07d}") for n, t in enumerate((first, second)))
    )
    assert sorted(answers) == ["carrier_lines_busy", "placed"]
    assert (world.plivo.asked_to_dial, world.plivo.refused, world.plivo.on) == (1, 0, 1)


async def test_a_switch_in_the_middle_strands_no_line_and_counts_none_twice(
    monkeypatch: pytest.MonkeyPatch, world: World
) -> None:
    """Two calls are on our own loop when Bolna is selected. Its own lines are all free, the phone
    lines stay counted, and a hang-up from the engine left still frees them."""
    tenant = await _business(monkeypatch, people=2)
    only_these_clients(monkeypatch, {tenant: 0})
    await world.tick()
    assert world.plivo.on == 2
    monkeypatch.setattr(get_settings(), "engine", "bolna")
    monkeypatch.setattr(get_settings(), "bolna_max_concurrent_calls", 10)
    async with untenanted_session() as session:
        pool = await line_pool.read_pool(session, outbound=9)
    assert (pool.calls_on, pool.phone_lines, pool.free) == (0, 2, 9)
    assert pool.clients[tenant].on == 2, "what it has on counts towards its most on either"
    for call_id in list(world.plivo.live):
        await world.hang_up(call_id)
        await world.run_jobs()
    async with untenanted_session() as session:
        pool = await line_pool.read_pool(session, outbound=9)
    assert (pool.calls_on, pool.phone_lines) == (0, 0)


async def _everybody_due(tenant: UUID) -> None:
    async with tenant_session(tenant) as session:
        await session.execute(
            text("UPDATE campaign_contacts SET next_attempt_at = NULL WHERE status = 'pending'")
        )


async def _pause_passes() -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(
                "UPDATE call_capacity SET carrier_refused_at = carrier_refused_at "
                "- make_interval(secs => :s) WHERE id = 1"
            ),
            {"s": (line_capacity.PAUSE + timedelta(seconds=1)).total_seconds()},
        )
