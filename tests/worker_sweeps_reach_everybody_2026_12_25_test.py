"""One client, address or item that fails, or that takes the whole budget, never keeps a
sweep from the ones behind it: not in this pass, and not in every pass after it."""

from __future__ import annotations

import uuid
from collections import Counter
from collections.abc import AsyncIterator, Awaitable, Callable
from contextlib import asynccontextmanager, nullcontext
from datetime import timedelta
from types import SimpleNamespace
from typing import Any

import pytest
from apps.api.core.redis import get_redis
from apps.api.healer import incidents
from apps.workers import (
    call_line_requests,
    caller_embeddings,
    carrier_accounts,
    copilot_memory,
    healer,
    hot_facts,
    kb_embeddings,
    kb_ingest,
    koyal_upkeep,
)
from apps.workers.chat import ChatLeg
from apps.workers.fleet_walk import WalkBudget, WalkCursor
from arq import Retry

_LEG = ChatLeg(url="https://example.invalid/e", api_key="k", wire_model="d", dialect="openai")


def _ids(count: int) -> list[uuid.UUID]:
    return sorted((uuid.uuid4() for _ in range(count)), key=str)


@asynccontextmanager
async def _session(*_a: object) -> AsyncIterator[Any]:
    yield SimpleNamespace()


async def _true(*_a: object, **_kw: object) -> bool:
    return True


async def _false(*_a: object, **_kw: object) -> bool:
    return False


async def _nothing(_sweep: str) -> list[str]:
    return []


async def _forget(*walks: str) -> None:
    for walk in walks:
        await get_redis().delete(f"whyb:fleet-walk:{walk}")


def _returning(value: Any) -> Callable[..., Awaitable[Any]]:
    async def answer(*_a: object, **_kw: object) -> Any:
        return value

    return answer


# --- A budget the first accounts can spend ---------------------------------------------


async def test_knowledge_embedding_takes_up_where_the_last_pass_stopped(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget("kb_embed")
    tenants = _ids(5)
    seen: list[uuid.UUID] = []

    async def busy(tenant_id: uuid.UUID, *, limit: int, **_kw: object) -> int:
        seen.append(tenant_id)
        return limit

    monkeypatch.setattr(kb_embeddings, "ready_leg", _returning(_LEG))
    monkeypatch.setattr(kb_embeddings, "tenants_holding_knowledge", _returning(tenants))
    monkeypatch.setattr(kb_embeddings, "set_aside_ids", _nothing)
    monkeypatch.setattr(kb_embeddings, "embed_tenant", busy)
    await kb_embeddings.embed_knowledge_chunks({})
    assert len(seen) < len(tenants), "three busy accounts take one tick's whole budget"
    await kb_embeddings.embed_knowledge_chunks({})
    assert set(seen) == set(tenants), "the accounts behind them are next"


async def test_caller_embedding_takes_up_where_the_last_pass_stopped_and_keeps_to_its_time(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget("caller_embed")
    tenants = _ids(5)
    seen: list[uuid.UUID] = []

    async def busy(tally: Any, *, tenant_id: uuid.UUID, **_kw: object) -> None:
        seen.append(tenant_id)
        tally.embedded = caller_embeddings.MAX_CHUNKS_PER_TENANT

    monkeypatch.setattr(caller_embeddings, "registered_projections", lambda: ("scope",))
    monkeypatch.setattr(caller_embeddings, "embedding_price_is_billable", lambda: True)
    monkeypatch.setattr(caller_embeddings, "embedding_leg", lambda: _LEG)
    monkeypatch.setattr(caller_embeddings, "_column_can_hold_our_vectors", _true)
    monkeypatch.setattr(caller_embeddings, "tenants_with_caller_data", _returning(tenants))
    monkeypatch.setattr(caller_embeddings, "untenanted_session", _session)
    monkeypatch.setattr(
        caller_embeddings, "read_platform_ai_spend", _returning(SimpleNamespace(tripped=False))
    )
    monkeypatch.setattr(caller_embeddings, "set_aside_ids", _nothing)
    monkeypatch.setattr(caller_embeddings, "_sweep_tenant", busy)
    await caller_embeddings.embed_caller_chunks({})
    assert len(seen) == 3
    await caller_embeddings.embed_caller_chunks({})
    assert set(seen) == set(tenants)

    seen.clear()
    monkeypatch.setattr(caller_embeddings, "WalkBudget", lambda: WalkBudget(timedelta(0)))
    await caller_embeddings.embed_caller_chunks({})
    assert seen == [], "a spent clock starts no account, so arq never kills the pass"


async def test_pip_memory_takes_up_where_the_last_run_stopped(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget("copilot_distil")
    tenants = _ids(3)
    read: list[uuid.UUID] = []

    class _Rows:
        def __init__(self, rows: list[Any]) -> None:
            self.rows = rows

        def scalars(self) -> _Rows:
            return self

        def all(self) -> list[Any]:
            return self.rows

    class _Reads:
        def __init__(self, rows: list[Any]) -> None:
            self.rows = rows

        async def execute(self, *_a: object, **_kw: object) -> _Rows:
            return _Rows(self.rows)

    @asynccontextmanager
    async def worklist() -> AsyncIterator[_Reads]:
        yield _Reads(list(tenants))

    @asynccontextmanager
    async def people(_tenant_id: uuid.UUID) -> AsyncIterator[_Reads]:
        yield _Reads([(uuid.uuid4(), 2)])

    async def distil(_session: object, *, tenant_id: uuid.UUID, **_kw: object) -> int:
        read.append(tenant_id)
        return 1

    monkeypatch.setattr(copilot_memory, "MAX_PEOPLE_PER_RUN", 1)
    monkeypatch.setattr(copilot_memory, "background_leg", lambda *_a, **_kw: object())
    monkeypatch.setattr(copilot_memory, "untenanted_session", worklist)
    monkeypatch.setattr(copilot_memory, "tenant_session", people)
    monkeypatch.setattr(copilot_memory, "platform_brake_tripped", _false)
    monkeypatch.setattr(copilot_memory, "account_content_may_reach_models", _true)
    monkeypatch.setattr(copilot_memory, "set_aside_ids", _nothing)
    monkeypatch.setattr(copilot_memory, "_distil_person", distil)
    for _ in tenants:
        await copilot_memory.distil_copilot_memories({})
    assert sorted(read, key=str) == tenants


# --- One that raises --------------------------------------------------------------------


async def test_one_client_whose_sub_account_check_crashes_does_not_end_the_walk(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget("carrier_accounts")
    tenants = _ids(3)
    checked: list[uuid.UUID] = []

    class _Directory:
        async def execute(self, *_a: object) -> Any:
            rows = [SimpleNamespace(id=t, finished=False) for t in tenants]
            return SimpleNamespace(all=lambda: rows)

    @asynccontextmanager
    async def directory() -> AsyncIterator[_Directory]:
        yield _Directory()

    async def check(tenant_id: uuid.UUID) -> str:
        checked.append(tenant_id)
        if tenant_id == tenants[0]:
            raise KeyError("a shape nobody expected")
        return "fine"

    monkeypatch.setattr(
        carrier_accounts, "carrier", lambda _name: SimpleNamespace(ready=lambda: True)
    )
    monkeypatch.setattr(carrier_accounts, "admin_session", directory)
    monkeypatch.setattr(carrier_accounts, "check_carrier_account", check)
    with pytest.raises(RuntimeError, match="1 client"):
        await carrier_accounts.check_carrier_accounts({})
    assert checked == tenants
    assert await WalkCursor("carrier_accounts").last() == str(tenants[-1])


async def test_one_client_whose_names_cannot_be_read_does_not_end_the_koyal_walk(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget("koyal_upkeep")
    tenants = _ids(3)
    looked: list[uuid.UUID] = []

    class _Directory:
        async def execute(self, *_a: object) -> Any:
            return SimpleNamespace(scalars=lambda: list(tenants))

    @asynccontextmanager
    async def directory() -> AsyncIterator[_Directory]:
        yield _Directory()

    async def behind(tenant_id: uuid.UUID, _ours: object) -> bool:
        looked.append(tenant_id)
        if tenant_id == tenants[0]:
            raise ValueError("unreadable")
        return False

    monkeypatch.setattr(koyal_upkeep, "KOYAL", SimpleNamespace(key_saved=lambda: True))
    monkeypatch.setattr(koyal_upkeep, "_check_the_model", _returning(None))
    monkeypatch.setattr(koyal_upkeep.dictionaries, "at_plivo", _returning(([], None)))
    monkeypatch.setattr(koyal_upkeep.dictionaries, "behind", behind)
    monkeypatch.setattr(koyal_upkeep, "admin_session", directory)
    with pytest.raises(RuntimeError, match="1 client"):
        await koyal_upkeep.koyal_upkeep({})
    assert looked == tenants


async def test_one_agent_that_crashes_does_not_keep_the_others_facts_from_them(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    agents = _ids(3)
    reached: list[uuid.UUID] = []

    class _Agents:
        async def execute(self, *_a: object) -> Any:
            return SimpleNamespace(all=lambda: [(a,) for a in agents])

    @asynccontextmanager
    async def session(_tenant_id: uuid.UUID) -> AsyncIterator[_Agents]:
        yield _Agents()

    async def refresh(_session: object, *, agent_id: uuid.UUID, **_kw: object) -> Any:
        reached.append(agent_id)
        if agent_id == agents[0]:
            raise TypeError("a stored fact with no shape")
        return SimpleNamespace(outcome="changed")

    monkeypatch.setattr(hot_facts, "tenant_session", session)
    monkeypatch.setattr(hot_facts, "lock_tenant_knowledge", _returning(None))
    monkeypatch.setattr(hot_facts, "acting_where_it_works", _returning(nullcontext()))
    monkeypatch.setattr(hot_facts, "refresh_agent", refresh)
    with pytest.raises(RuntimeError, match="1 agent"):
        await hot_facts.recompute_hot_facts({}, {"tenant_id": str(uuid.uuid4())})
    assert reached == agents


async def test_one_client_that_cannot_be_woken_does_not_hold_the_healers_cursor(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget(healer.WAKE_WALK)
    tenants = _ids(3)
    woken: list[uuid.UUID] = []

    class _Platform:
        async def execute(self, *_a: object) -> Any:
            return SimpleNamespace(rowcount=0)

    @asynccontextmanager
    async def platform() -> AsyncIterator[_Platform]:
        yield _Platform()

    async def page(_walk: str, _fetch: object, *, limit: int) -> list[uuid.UUID]:
        return tenants

    @asynccontextmanager
    async def tenant(tenant_id: uuid.UUID) -> AsyncIterator[Any]:
        woken.append(tenant_id)
        if tenant_id == tenants[0]:
            raise OSError("one client's read")

        async def execute(*_a: object) -> Any:
            return SimpleNamespace(rowcount=1, first=lambda: None)

        yield SimpleNamespace(execute=execute)

    monkeypatch.setattr(healer, "untenanted_session", platform)
    monkeypatch.setattr(healer, "rotating_page", page)
    monkeypatch.setattr(healer, "tenant_session", tenant)
    tally: Counter[str] = Counter()
    with pytest.raises(OSError, match="one client"):
        await healer._wake_changed(tally)
    assert woken == tenants and tally["woken"] == 2
    assert await WalkCursor(healer.WAKE_WALK).last() == str(tenants[-1])


def _outage() -> Any:
    return SimpleNamespace(
        id=uuid.uuid4(), state="open", last_outcome=None, playbook="engine_outage", attempts=0
    )


async def test_an_outage_protects_and_gives_back_the_clients_after_one_it_cannot_read(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenants = _ids(3)
    agent = uuid.uuid4()
    held: list[uuid.UUID] = []
    given_back: list[uuid.UUID] = []

    @asynccontextmanager
    async def tenant(tenant_id: uuid.UUID) -> AsyncIterator[Any]:
        if tenant_id == tenants[0]:
            raise OSError("one client's read")
        yield SimpleNamespace(
            execute=_returning(SimpleNamespace(all=lambda: [(agent,)])), tenant=tenant_id
        )

    async def protect(_session: object, *, tenant_id: uuid.UUID, **_kw: object) -> None:
        held.append(tenant_id)

    async def give_back(tenant_id: uuid.UUID, *_a: object, **_kw: object) -> None:
        given_back.append(tenant_id)

    monkeypatch.setattr(healer, "untenanted_session", _session)
    monkeypatch.setattr(incidents, "outage_engine", _returning("pipecat"))
    monkeypatch.setattr(healer, "_platform_tenants", _returning(tenants))
    monkeypatch.setattr(healer, "tenant_session", tenant)
    monkeypatch.setattr(healer.ledger, "given_back_by_a_person", _returning(set()))
    monkeypatch.setattr(healer, "account_is_open", _true)
    monkeypatch.setattr(healer.protection, "live_answering_agents", _returning([agent]))
    monkeypatch.setattr(healer.protection, "healer_holds_line", _false)
    monkeypatch.setattr(healer.protection, "protect_agent", protect)
    monkeypatch.setattr(healer, "_give_back", give_back)
    monkeypatch.setattr(healer, "_record", _returning(None))
    monkeypatch.setattr(healer, "_advance", _returning(True))
    await healer._engine_outage(_outage())
    assert held == tenants[1:]
    failed = await healer._restore_platform(_outage(), actor_type="healer", actor_id=None)
    assert given_back == tenants[1:]
    assert failed == 1, "counted, so the incident stays open until that client is read"


# --- The knowledge sweep ----------------------------------------------------------------


class _Due:
    """`sweep_kb_uploads`' two untenanted reads, in order: the stalled, then the links."""

    def __init__(self, stalled: list[Any], links: list[Any]) -> None:
        self.answers = [stalled, links]

    async def execute(self, *_a: object) -> Any:
        rows = self.answers.pop(0)
        return SimpleNamespace(all=lambda: rows)


async def _knowledge_sweep(
    monkeypatch: pytest.MonkeyPatch, *, stalled: list[Any], links: list[Any]
) -> None:
    due = _Due(stalled, links)

    @asynccontextmanager
    async def reads() -> AsyncIterator[_Due]:
        yield due

    monkeypatch.setattr(kb_ingest, "_closed_tenants", _returning(frozenset()))
    monkeypatch.setattr(kb_ingest, "untenanted_session", reads)
    monkeypatch.setattr(kb_ingest, "_unpublished_typed_sources", _returning([]))
    monkeypatch.setattr(kb_ingest, "_stale_parses", _returning([]))
    monkeypatch.setattr(kb_ingest, "_open_tenants_holding_knowledge", _returning([]))


async def test_the_knowledge_sweep_starts_nothing_once_its_time_is_spent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    clock = WalkBudget()
    started: list[str] = []

    async def slow(_ctx: object, payload: dict[str, Any]) -> str:
        started.append(payload["source_id"])
        clock._deadline = 0.0  # the first document took the whole budget
        return "published:v1"

    async def recheck(**_kw: object) -> bool:
        raise AssertionError("a link was opened after the budget was spent")

    stalled = [(uuid.uuid4(), uuid.uuid4()) for _ in range(3)]
    link = (uuid.uuid4(), uuid.uuid4(), uuid.uuid4(), "https://example.com", None)
    await _knowledge_sweep(monkeypatch, stalled=stalled, links=[link])
    monkeypatch.setattr(kb_ingest, "WalkBudget", lambda: clock)
    monkeypatch.setattr(kb_ingest, "ingest_kb_source", slow)
    monkeypatch.setattr(kb_ingest, "_due_link_sources", _returning({(link[1], link[2]): "page"}))
    monkeypatch.setattr(kb_ingest, "_recheck_link", recheck)
    summary = await kb_ingest.sweep_kb_uploads({})
    assert started == [str(stalled[0][1])]
    assert "redriven=1" in summary and "links=0" in summary


async def test_a_redrive_that_raises_goes_behind_the_other_stalled_uploads(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    written: list[tuple[str, uuid.UUID]] = []

    async def crash(_ctx: object, _payload: object) -> str:
        raise OSError("storage")

    @asynccontextmanager
    async def tenant(_tenant_id: uuid.UUID) -> AsyncIterator[Any]:
        async def execute(statement: object, values: dict[str, Any]) -> None:
            written.append((str(statement), values["sid"]))

        yield SimpleNamespace(execute=execute)

    row = (uuid.uuid4(), uuid.uuid4())
    await _knowledge_sweep(monkeypatch, stalled=[row], links=[])
    monkeypatch.setattr(kb_ingest, "ingest_kb_source", crash)
    monkeypatch.setattr(kb_ingest, "tenant_session", tenant)
    with pytest.raises(kb_ingest.KbSweepIncompleteError):
        await kb_ingest.sweep_kb_uploads({})
    [(statement, moved)] = written
    assert "updated_at = now()" in statement and moved == row[1]


# --- One address that refuses -------------------------------------------------------------


async def test_an_operator_address_that_refuses_neither_repeats_nor_hides_the_notice(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sent: list[str] = []
    refused = {"b@example.com"}

    async def send(address: str, _message: object) -> bool:
        sent.append(address)
        return address not in refused

    request = SimpleNamespace(id=uuid.uuid4(), requested_by=uuid.uuid4())

    class _Reads:
        async def execute(self, statement: object, *_a: object) -> Any:
            if "admin_users" in str(statement):
                rows = [("a@example.com",), ("b@example.com",), ("c@example.com",)]
                return SimpleNamespace(all=lambda: rows)
            return SimpleNamespace(first=lambda: ("Sri Lakshmi Traders", "sri-lakshmi"))

    @asynccontextmanager
    async def reads(*_a: object) -> AsyncIterator[_Reads]:
        yield _Reads()

    monkeypatch.setattr(call_line_requests, "tenant_session", reads)
    monkeypatch.setattr(call_line_requests, "untenanted_session", reads)
    monkeypatch.setattr(call_line_requests, "open_request_for", _returning(request))
    monkeypatch.setattr(call_line_requests, "requester_name", _returning("Ravi"))
    monkeypatch.setattr(call_line_requests, "operator_email", lambda **_kw: object())
    monkeypatch.setattr(call_line_requests, "_send", send)
    payload = {"tenant_id": str(uuid.uuid4()), "request_id": str(request.id)}
    assert await call_line_requests.notify_call_lines_request({}, payload) == "sent"
    assert sent == ["a@example.com", "b@example.com", "c@example.com"]

    refused |= {"a@example.com", "c@example.com"}
    with pytest.raises(Retry):
        await call_line_requests.notify_call_lines_request({}, payload)
