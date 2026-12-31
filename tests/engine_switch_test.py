"""Changing the voice engine at any moment (D-1097): nothing in progress breaks, either way.

An in-memory engine whose handles are named like our own loop's (`pipecat:…`) stands in for it, so
every rule about "whose handle is this" is the production one.

SHARED DATABASE DISCIPLINE: every organisation is minted here. A run walks every agent not on
the chosen engine, so each test's walk is started after this account's own place in the order.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Iterator
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import apps.api.engine as engine_module
import pytest
import pytest_asyncio
from apps.api.agents import service as agents_service
from apps.api.campaigns import engine_agent
from apps.api.compliance.tenant_erasure import request_tenant_erasure
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine.fake import FakeEngine
from apps.api.inbound import lines
from apps.api.inbound.publish import put_line_live
from apps.api.ops import engine_switch
from apps.api.tenancy import closure
from apps.workers import engine_switch as walk
from apps.workers import moved_engine_agents as jobs
from apps.workers import pipeline
from apps.workers.retention import execute_tenant_erasure
from sqlalchemy import text
from tests.agent_lifecycle_test import _move, _tenant, _write_script
from whyb_shared.call_script import CallScript
from whyb_shared.engine import AgentConfig, EngineAgentRef, ProvisionedNumber

SCRIPT = CallScript(opening_line="Namaste. How can I help you today?")


class NamedEngine(FakeEngine):
    """An engine whose handles say whose they are, and which can be made to fail."""

    def __init__(self, name: str) -> None:
        super().__init__(name=name)
        self.down = False
        self.created: list[str] = []
        self.deleted: list[str] = []
        self.ended: list[str] = []

    def _mine(self, ref: str) -> None:
        assert ref.startswith(f"{self.name}:"), f"{self.name} was handed {ref}"

    def _answer(self) -> None:
        if self.down:
            raise ProblemError(
                kind="dependency",
                code="engine_unreachable",
                title="No answer",
                detail="The voice platform did not answer.",
            )

    async def create_agent(self, cfg: AgentConfig) -> EngineAgentRef:
        self._answer()
        raw = await super().create_agent(cfg)
        self.created.append(raw)
        return raw

    def _stable_id(self, prefix: str, *parts: str) -> str:  # type: ignore[override]
        return f"{self.name}:{FakeEngine._stable_id(prefix, *parts)}"

    async def update_agent(self, ref: EngineAgentRef, cfg: AgentConfig) -> None:
        self._mine(ref)
        self._answer()
        await super().update_agent(ref, cfg)

    async def get_agent(self, ref: EngineAgentRef) -> Any:
        self._mine(ref)
        return await super().get_agent(ref)

    async def delete_agent(self, ref: EngineAgentRef) -> None:
        self._mine(ref)
        self._answer()
        self.deleted.append(ref)
        await super().delete_agent(ref)

    async def start_outbound_call(self, ref: EngineAgentRef, to: str, ctx: Any) -> str:
        self._mine(ref)
        return await super().start_outbound_call(ref, to, ctx)

    async def get_execution(self, call_id: str) -> Any:
        self._mine(call_id)
        return await super().get_execution(call_id)

    async def end_call(self, call_id: str) -> Any:
        self._mine(call_id)
        self.ended.append(call_id)
        return await super().end_call(call_id)

    async def bind_inbound_number(self, ref: EngineAgentRef, number: ProvisionedNumber) -> None:
        self._mine(ref)
        await super().bind_inbound_number(ref, number)


@pytest.fixture
def engines(monkeypatch: pytest.MonkeyPatch) -> Iterator[dict[str, NamedEngine]]:
    """Our own loop in memory and in reach, and selected; nothing else is."""
    held = {name: NamedEngine(name) for name in ("pipecat",)}
    previous = dict(engine_module._instances)
    engine_module._instances.update(held)
    monkeypatch.setattr(
        engine_module,
        "engines_holding_credentials",
        lambda: [held[get_settings().engine], *(e for n, e in held.items() if n != _selected())],
    )

    async def nothing(*_a: Any, **_kw: Any) -> None:
        return None

    async def none_connected(**_kw: Any) -> bool:
        return False

    async def no_actions(**_kw: Any) -> int:
        return 0

    # The vendors' in-call actions and prices: other modules' subject, and each would reach a
    # network or an attested price this test has none of.
    for name in ("ensure_agent_actions", "refuse_unpriced_engine"):
        monkeypatch.setattr(agents_service, name, nothing)
    monkeypatch.setattr(jobs, "call_connected_on", none_connected)
    monkeypatch.setattr(jobs, "retire_in_call_actions", no_actions)
    monkeypatch.setattr(walk, "read_what_was_saved", nothing)
    _select(monkeypatch, "pipecat")
    yield held
    engine_module._instances.clear()
    engine_module._instances.update(previous)


def _selected() -> str:
    return get_settings().engine


def _select(monkeypatch: pytest.MonkeyPatch, name: str) -> None:
    monkeypatch.setattr(get_settings(), "engine", name)


class Account:
    def __init__(self, tenant_id: UUID, agent_id: UUID, line_id: UUID, campaign_id: UUID) -> None:
        self.tenant_id = tenant_id
        self.agent_id = agent_id
        self.line_id = line_id
        self.campaign_id = campaign_id

    async def refs(self) -> dict[str, str]:
        async with tenant_session(self.tenant_id) as session:
            row = (
                await session.execute(
                    text(
                        "SELECT a.engine_agent_ref, l.engine_agent_ref, c.engine_agent_ref "
                        "FROM agents a, inbound_lines l, campaigns c "
                        "WHERE a.id = :a AND l.id = :l AND c.id = :c"
                    ),
                    {"a": self.agent_id, "l": self.line_id, "c": self.campaign_id},
                )
            ).one()
        return {"agent": str(row[0]), "line": str(row[1]), "campaign": str(row[2])}

    async def move(self, to: str) -> None:
        assert await engine_switch.move_one(
            tenant_id=self.tenant_id,
            agent_id=self.agent_id,
            to=to,  # type: ignore[arg-type]
        )

    async def dial(self, *, through_campaign: bool = True) -> str:
        via = (
            await engine_agent.dial_for(tenant_id=self.tenant_id, campaign_id=self.campaign_id)
            if through_campaign
            else None
        )
        async with tenant_session(self.tenant_id) as session:
            return await agents_service.dispatch_call(
                session,
                tenant_id=self.tenant_id,
                agent_id=self.agent_id,
                lead_id=None,
                phone_e164=f"+9190{uuid.uuid4().int % 10**8:08d}",
                campaign=via,
            )


async def _number_on(account: Account, engine: str, *, line: bool, attached: bool = True) -> str:
    ref = f"{engine}:num{uuid.uuid4().hex[:10]}"
    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO phone_numbers (id, tenant_id, agent_id, inbound_line_id, e164, "
                "series, dlt_status, provider, direction, engine_number_ref, created_at, "
                "updated_at) VALUES (:id, :t, :a, :l, :e, 'standard', 'registered', :p, 'both', "
                ":r, now(), now())"
            ),
            {
                "id": uuid7(),
                "t": account.tenant_id,
                "a": account.agent_id if attached else None,
                "l": account.line_id if line else None,
                "e": f"+9180{uuid.uuid4().int % 10**8:08d}",
                "p": engine,
                "r": ref,
            },
        )
    return ref


@pytest_asyncio.fixture
async def account(engines: dict[str, NamedEngine]) -> AsyncIterator[Account]:
    """An agent live on our own loop, with a live line and a running campaign of its own."""
    tenant_id, agent_id, token = await _tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET direction = 'both' WHERE id = :a"), {"a": agent_id}
        )
        # More calls at once than any test here places: the account's own cap is not its subject.
        await session.execute(
            text("UPDATE organizations SET call_lines = 20 WHERE id = :t"), {"t": tenant_id}
        )
    # An engine of ours speaks an opening line on every call it places.
    await _write_script(tenant_id, agent_id, opening=SCRIPT.opening_line)
    code, body = await _move(token, agent_id, "activate")
    assert code == 200, body
    campaign_id = uuid7()
    async with tenant_session(tenant_id) as session:
        line_id = await lines.create_line(
            session, tenant_id=tenant_id, agent_id=agent_id, name="Front desk", created_by=None
        )
        await lines.save_script(session, line_id, SCRIPT, author="owner")
        await session.execute(
            text(
                "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, script, "
                "status) VALUES (:id, :t, :a, 'Renewals', 'service', CAST(:s AS jsonb), 'running')"
            ),
            {"id": campaign_id, "t": tenant_id, "a": agent_id, "s": SCRIPT.model_dump_json()},
        )
    made = Account(tenant_id, agent_id, line_id, campaign_id)
    # A call from an engine whose one account holds every client's numbers must name one.
    for name in engines:
        await _number_on(made, name, line=False, attached=False)
    await put_line_live(tenant_id=tenant_id, line_id=line_id)
    async with tenant_session(tenant_id) as session:
        await agents_service.publish_campaign_agent(
            session, tenant_id=tenant_id, campaign_id=campaign_id
        )
    yield made
    async with tenant_session(tenant_id) as session:
        # The walk and the line count read every client's routes; this account's are done.
        await session.execute(
            text("UPDATE engine_agent_routes SET active = false WHERE tenant_id = :t"),
            {"t": tenant_id},
        )
        await session.execute(text("UPDATE calls SET status = 'completed'"))


async def _retire(account: Account, ref: str, *, after_grace: bool = True) -> str:
    """The owed deletion of what was left behind, as the outbox would run it."""
    if after_grace:
        async with tenant_session(account.tenant_id) as session:
            await session.execute(
                text(
                    "UPDATE engine_agent_routes SET left_at = now() - interval '10 minutes' "
                    "WHERE engine_agent_ref = :r AND left_at IS NOT NULL"
                ),
                {"r": ref},
            )
    payload = {
        "tenant_id": str(account.tenant_id),
        "agent_id": str(account.agent_id),
        "old_ref": ref,
        "left": True,
    }
    return await jobs.retire_moved_engine_agent({"job_try": 3}, payload)


def _all_on(refs: dict[str, str], engine: str) -> bool:
    return all(ref.startswith(f"{engine}:") for ref in refs.values())


async def test_an_erased_accounts_engine_agents_are_deleted_and_a_closed_ones_are_kept(
    account: Account, engines: dict[str, NamedEngine], monkeypatch: pytest.MonkeyPatch
) -> None:
    """A closing can be undone, and its numbers go back on the same engine agents. An erasure
    cannot: our rows still name the agents, its calls have no copy here, and both must go."""
    handle = await account.dial(through_campaign=False)
    before = await account.refs()

    async def owed() -> list[dict[str, Any]]:
        async with untenanted_session() as session:
            rows = await session.execute(
                text(
                    "SELECT payload FROM outbox_messages WHERE job = 'retire_moved_engine_agent' "
                    "AND payload->>'tenant_id' = :t ORDER BY created_at, id"
                ),
                {"t": str(account.tenant_id)},
            )
            return list(rows.scalars())

    async with tenant_session(account.tenant_id) as session:
        await session.execute(
            text(
                "UPDATE calls SET status = 'completed', ended_at = now() WHERE engine_call_id = :h"
            ),
            {"h": handle},
        )
        await closure.close_account(
            session, tenant_id=account.tenant_id, reason="Left us", closed_by=None, grace_days=0
        )
    assert await owed() == []
    async with tenant_session(account.tenant_id) as session:
        filed = await request_tenant_erasure(session, tenant_id=account.tenant_id, reason="Left us")
    done = await execute_tenant_erasure(
        {}, {"tenant_id": str(account.tenant_id), "request_id": str(filed.id)}
    )
    assert done.startswith("tenant erased")

    payloads = await owed()
    assert {p["old_ref"] for p in payloads} == set(before.values())
    for payload in payloads:
        assert await jobs.retire_moved_engine_agent({"job_try": 3}, payload) == "retired"
    assert set(before.values()) <= set(engines["pipecat"].deleted)


def test_a_number_our_own_loop_holds_is_its_own_whatever_carrier_it_is_on() -> None:
    ref = "pipecat:plivo:+914012345678"
    assert agents_service.number_holder("plivo", ref) == "pipecat"
    assert agents_service.number_holder(None, ref) == "pipecat"


async def test_a_number_on_the_new_engine_is_answered_there_once_moved(
    account: Account, engines: dict[str, NamedEngine], monkeypatch: pytest.MonkeyPatch
) -> None:
    ref = await _number_on(account, "pipecat", line=True)
    _select(monkeypatch, "pipecat")
    await account.move("pipecat")
    assert engines["pipecat"].inbound_agent_for(ref) == (await account.refs())["line"]


async def test_a_background_job_republishes_an_agent_where_it_is(
    account: Account, engines: dict[str, NamedEngine], monkeypatch: pytest.MonkeyPatch
) -> None:
    """Between selecting an engine and moving this agent, a saved setting must reach its calls
    and must not move it: a paused switch stays paused."""
    from apps.api.agents.live_apply import converge_agent

    before = await account.refs()
    _select(monkeypatch, "pipecat")
    assert (await converge_agent(tenant_id=account.tenant_id, agent_id=account.agent_id))[0] == (
        "applied"
    )
    assert await account.refs() == before


async def test_the_hourly_pass_reaches_every_left_engine_agent_past_its_budget(
    account: Account, engines: dict[str, NamedEngine], monkeypatch: pytest.MonkeyPatch
) -> None:
    """An engine agent kept because it still answers a number stays active, so a pass that
    always asked about the oldest few would never reach the ones behind them."""
    mine = sorted(f"pipecat:{uuid.uuid4()}" for _ in range(3))
    async with tenant_session(account.tenant_id) as session:
        for ref in mine:
            await session.execute(
                text(
                    "INSERT INTO engine_agent_routes (engine, engine_agent_ref, tenant_id, "
                    "agent_id, active, left_at, created_at, updated_at) VALUES ('pipecat', :r, "
                    ":t, :a, true, now() - interval '2 hours', now(), now())"
                ),
                {"r": ref, "t": account.tenant_id, "a": account.agent_id},
            )
    async with untenanted_session() as session:
        waiting = (
            await session.execute(
                text(
                    "SELECT count(*) FROM engine_agent_routes "
                    "WHERE active AND left_at < now() - interval '1 hour'"
                )
            )
        ).scalar_one()
    queued: set[str] = set()

    async def enqueue(_job: str, payload: dict[str, Any], **_kw: Any) -> None:
        queued.add(str(payload["old_ref"]))

    monkeypatch.setattr(walk, "enqueue", enqueue)
    monkeypatch.setattr(walk, "LEFT_SWEEP_BUDGET", 2)
    for _ in range(waiting // 2 + 1):
        await walk.settle_left_engine_agents({})
    assert set(mine) <= queued


# --- the walk ------------------------------------------------------------------------------


async def _only_this_account(monkeypatch: pytest.MonkeyPatch, account: Account) -> None:
    monkeypatch.setattr(
        walk,
        "_NEXT",
        text(
            "SELECT DISTINCT tenant_id, agent_id FROM engine_agent_routes "
            f"WHERE {engine_switch.AGENT_ON_ENGINE_SQL} AND engine <> :to "
            f"AND tenant_id = '{account.tenant_id}' "
            "AND (CAST(:ct AS uuid) IS NULL OR (tenant_id, agent_id) > "
            "(CAST(:ct AS uuid), CAST(:ca AS uuid))) ORDER BY tenant_id, agent_id LIMIT :n"
        ),
    )


async def _run(run_id: UUID) -> engine_switch.Run:
    async with untenanted_session() as session:
        row = (
            await session.execute(
                text(f"SELECT {engine_switch._RUN_COLUMNS} FROM engine_switch_runs WHERE id = :i"),
                {"i": run_id},
            )
        ).one()
    return engine_switch._run(row)


async def test_each_recording_is_fetched_as_its_engine_says(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The agent's leg is fetched as the engine says, and the one a person took from the call's
    own link."""

    def described(_snapshot: Any) -> Any:
        return SimpleNamespace(url="https://engine.example/call")

    fetched: list[tuple[str, str | None, bool]] = []

    async def copied(
        _tenant: UUID,
        _call: UUID,
        *,
        source_url: str | None,
        leg: str,
        column: str,
        engine_source: Any = None,
    ) -> str:
        fetched.append((leg, source_url, engine_source is not None))
        return "copied"

    snapshot: Any = SimpleNamespace(
        recording_url="https://link.example/call",
        handoff=SimpleNamespace(recording_url="https://link.example/transfer"),
    )
    monkeypatch.setattr(pipeline, "_copy_recording_once", copied)
    engine = SimpleNamespace(recording_source=described)
    monkeypatch.setattr(pipeline, "get_engine", lambda: engine)
    await pipeline._copy_recordings(uuid7(), uuid7(), snapshot)
    assert fetched == [
        ("call", "https://engine.example/call", True),
        ("transfer", "https://link.example/transfer", False),
    ]
