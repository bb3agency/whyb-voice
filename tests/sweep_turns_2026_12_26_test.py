"""A sweep that takes so many a pass gives every row its turn, however many there are and
however often the first ones fail. Each test sets the bound to one and has two waiting."""

from __future__ import annotations

import uuid
from collections import Counter
from collections.abc import AsyncIterator, Awaitable, Callable, Iterator
from contextlib import asynccontextmanager
from datetime import UTC, datetime, timedelta
from types import SimpleNamespace
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import engine_retirement
from apps.api.compliance import deletion
from apps.api.copilot import routines
from apps.api.core.redis import get_redis
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers import (
    call_translation,
    caller_embeddings,
    carrier_complaints,
    carrier_reconcile,
    copilot_memory,
    copilot_plans,
    copilot_routines,
    healer,
    kb_aggregation,
    kb_embeddings,
    kb_gloss,
    kb_ingest,
    line_truth,
    live_apply,
    maintenance,
    razorpay_jobs,
    recording_hearings,
)
from apps.workers.fleet_walk import WalkBudget
from apps.workers.set_aside import set_aside_ids
from sqlalchemy import text
from tests.api_security_test import _make_tenant


def _returning(value: Any) -> Callable[..., Awaitable[Any]]:
    async def answer(*_a: object, **_kw: object) -> Any:
        return value

    return answer


def _two() -> tuple[UUID, UUID]:
    first, second = sorted((uuid.uuid4(), uuid.uuid4()), key=str)
    return first, second


async def _forget(*keys: str) -> None:
    await get_redis().delete(*keys)


class _Rows:
    def __init__(self, rows: list[Any]) -> None:
        self.rows = rows

    def scalars(self) -> _Rows:
        return self

    def all(self) -> list[Any]:
        return self.rows

    def __iter__(self) -> Iterator[Any]:
        return iter(self.rows)


class _OneEach(WalkBudget):
    """Time for one account a pass."""

    def __init__(self, *_a: object) -> None:
        super().__init__()
        self.asked = 0

    def spent(self) -> bool:
        self.asked += 1
        self.exhausted = self.asked > 1
        return self.exhausted


# --- the earliest due are read first ------------------------------------------------------


async def test_a_routine_that_cannot_be_fired_lets_the_next_one_run(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget(f"whyb:set-aside:{copilot_routines.JOB_NAME}")
    stuck, waiting = uuid7(), uuid7()
    tenant_id, _, _ = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        user_id = await session.scalar(text("SELECT user_id FROM memberships LIMIT 1"))
        for routine_id, years in ((stuck, 30), (waiting, 29)):
            await session.execute(
                text(
                    "INSERT INTO copilot_routines (id, tenant_id, user_id, name, instruction, "
                    "days, at_minute, enabled, next_run_at) VALUES (:id, :t, :u, 'Morning', "
                    "'Tell me about yesterday', 127, 540, true, "
                    "now() - make_interval(years => :y))"
                ),
                {"id": routine_id, "t": tenant_id, "u": user_id, "y": years},
            )
    fire, fired = routines.fire_due, []

    async def fires(session: Any, *, routine_id: UUID, now: datetime) -> str:
        if routine_id == stuck:
            raise TimeoutError
        fired.append(routine_id)
        return await fire(session, routine_id=routine_id, now=now)

    monkeypatch.setattr(copilot_routines, "MAX_FIRES_PER_TICK", 1)
    monkeypatch.setattr(routines, "fire_due", fires)
    try:
        for _tick in range(2):
            await copilot_routines.fire_due_routines({"job_try": 1})
        assert fired == [waiting]
    finally:
        async with tenant_session(tenant_id) as session:
            await session.execute(text("DELETE FROM copilot_routines"))


async def test_a_plan_that_cannot_be_resumed_lets_the_next_one_go_on(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget(f"whyb:set-aside:{copilot_plans.RESUME_JOB_NAME}")
    stuck, waiting = uuid7(), uuid7()
    tenant_id, _, _ = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        user_id = await session.scalar(text("SELECT user_id FROM memberships LIMIT 1"))
        for plan_id, years in ((stuck, 30), (waiting, 29)):
            await session.execute(
                text(
                    "INSERT INTO copilot_plans (id, tenant_id, user_id, origin, tool, target_type, "
                    "args, title, why, lens_text, target_count, excluded_count, exclusions, "
                    "estimate_note, plan_hash, status, expires_at, approved_at, "
                    "updated_at) VALUES (:id, :t, "
                    ":u, 'pip', 'x', 'lead', '{}', 'Change leads', '', '', 1, 0, '[]', '', "
                    "'h', 'running', now(), now(), now() - make_interval(years => :y))"
                ),
                {"id": plan_id, "t": tenant_id, "u": user_id, "y": years},
            )
    resumed: list[UUID] = []

    async def resume(_tenant_id: UUID, plan_id: UUID) -> None:
        if plan_id == stuck:
            raise TimeoutError
        resumed.append(plan_id)

    monkeypatch.setattr(copilot_plans, "MAX_RESUMES_PER_TICK", 1)
    monkeypatch.setattr(copilot_plans, "_resume", resume)
    try:
        for _tick in range(2):
            await copilot_plans.resume_copilot_plans({})
        assert resumed == [waiting]
    finally:
        async with tenant_session(tenant_id) as session:
            await session.execute(text("DELETE FROM copilot_plans"))


async def test_every_stalled_erasure_is_queued_again_though_the_first_never_finishes(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await _make_tenant()
    waiting = [uuid7(), uuid7()]
    async with tenant_session(tenant_id) as session:
        for request_id, days in zip(waiting, (3, 2), strict=True):
            await session.execute(
                text(
                    "INSERT INTO deletion_requests (id, tenant_id, subject_ref, phone_e164, "
                    "requested_at) VALUES (:id, :t, 'ref', :p, now() - make_interval(days => :d))"
                ),
                {
                    "id": request_id,
                    "t": tenant_id,
                    "p": f"+9198{uuid.uuid4().int % 10**8:08d}",
                    "d": days,
                },
            )
    asked: set[UUID] = set()

    async def redrive(_session: object, *, request_id: UUID, **_kw: object) -> bool:
        asked.add(UUID(str(request_id)))
        return True

    monkeypatch.setattr(deletion, "MAX_REDRIVES_PER_WALK", 1)

    monkeypatch.setattr(deletion, "redrive_stalled_erasure", redrive)
    async with tenant_session(tenant_id) as session:
        for _hour in range(60):
            await deletion.redrive_stalled_erasures(session, tenant_id=tenant_id)
    assert asked == set(waiting)


async def test_a_live_apply_whose_walk_keeps_dying_lets_the_next_one_be_resumed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    resumed: list[UUID] = []

    async def dies(run_id: UUID, *, tick: int) -> None:
        """Claimed, as `_CLAIM` does, and then gone without a word."""
        resumed.append(run_id)
        async with untenanted_session() as session:
            await session.execute(
                text(
                    "UPDATE live_apply_runs SET status = 'running', lease_until = now() - "
                    "interval '1 second', updated_at = now() - interval '1 hour' WHERE id = :id"
                ),
                {"id": run_id},
            )

    monkeypatch.setattr(live_apply, "MAX_RESUMES_PER_TICK", 1)
    monkeypatch.setattr(live_apply, "resume_walk", dies)
    runs = [uuid7(), uuid7()]
    accounts = [(await _make_tenant())[0] for _ in runs]
    async with untenanted_session() as session:
        for run_id, tenant_id, years in zip(runs, accounts, (30, 29), strict=True):
            await session.execute(
                text(
                    "INSERT INTO live_apply_runs (id, scope, tenant_id, status, "
                    "reasons, created_at, updated_at) VALUES (:id, 'tenant', :t, 'pending', "
                    "CAST('[\"test\"]' AS jsonb), now() - make_interval(years => :y), "
                    "now() - make_interval(years => :y))"
                ),
                {"id": run_id, "t": tenant_id, "y": years},
            )
    try:
        for _tick in runs:
            await live_apply.resume_live_apply({})
        assert set(resumed) == set(runs)
    finally:
        async with untenanted_session() as session:
            await session.execute(
                text("DELETE FROM live_apply_runs WHERE id = ANY(:ids)"), {"ids": runs}
            )


async def test_an_agent_held_on_its_engine_lets_the_next_one_be_looked_at(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        have = await session.scalar(text("SELECT id FROM agents LIMIT 1"))
        cols = (
            "tenant_id, name, direction, disclosure_line, ai_disclosure_line, "
            "recording_notice_line, caller_memory_notice_line"
        )
        await session.execute(
            text(
                f"INSERT INTO agents (id, {cols}) SELECT :id, {cols} FROM agents WHERE id = :have"
            ),
            {"id": uuid7(), "have": have},
        )
        await session.execute(text("UPDATE agents SET engine_agent_ref = 'agent_' || id::text"))
        agents = set((await session.execute(text("SELECT id FROM agents"))).scalars())
    looked: set[UUID] = set()

    async def held(*, tenant_id: UUID, agent_id: UUID, ref: str, dry_run: bool) -> Any:
        looked.add(agent_id)
        async with tenant_session(tenant_id) as session:
            await engine_retirement._record(
                session,
                tenant_id=tenant_id,
                agent_id=agent_id,
                ref=ref,
                outcome="held",
                holder_id=None,
                reason="several_uses",
            )
        return SimpleNamespace(outcome="held")

    monkeypatch.setattr(engine_retirement, "MAX_AGENTS_PER_RUN", 1)
    monkeypatch.setattr(engine_retirement, "retire_agent", held)
    monkeypatch.setattr(engine_retirement, "agents_still_get_their_own", lambda: False)
    monkeypatch.setattr(engine_retirement, "alert", lambda *_a, **_kw: None)
    for _run in range(2):
        await engine_retirement.retire_for_tenant(tenant_id=tenant_id, dry_run=False)
    assert looked == agents and len(agents) == 2


# --- a bound the first accounts can spend ---------------------------------------------------


async def test_an_account_that_always_has_text_to_translate_does_not_have_every_tick(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget(f"whyb:fleet-walk:{kb_gloss.WALK}")
    busy, behind = _two()
    asked: list[UUID] = []
    rekeyed: list[UUID] = []

    async def gloss(tenant_id: UUID, *, limit: int, **_kw: object) -> kb_gloss.Glossed:
        asked.append(tenant_id)
        return kb_gloss.Glossed(limit, limit, 0)

    async def rekey(tenant_id: UUID) -> int:
        rekeyed.append(tenant_id)
        return 0

    monkeypatch.setattr(kb_gloss, "MAX_CHUNKS_PER_TICK", 1)
    monkeypatch.setattr(kb_gloss, "background_leg", lambda *_a, **_kw: object())
    monkeypatch.setattr(kb_gloss, "tenants_holding_knowledge", _returning([busy, behind]))
    monkeypatch.setattr(kb_gloss, "platform_brake_tripped", _returning(False))
    monkeypatch.setattr(kb_gloss, "set_aside_ids", _returning([]))
    monkeypatch.setattr(kb_gloss, "gloss_tenant", gloss)
    monkeypatch.setattr(kb_gloss, "rekey_tenant", rekey)
    for _tick in range(2):
        await kb_gloss.write_knowledge_glosses({"job_try": 1})
    assert asked == [busy, behind]
    assert Counter(rekeyed) == {busy: 2, behind: 2}, "the free half reaches everybody each time"


async def test_a_busy_accounts_calls_do_not_take_every_tick_from_a_quiet_ones(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget("whyb:fleet-walk:call_translations_queued")
    busy, quiet = _two()
    now = datetime.now(UTC)
    old = uuid.uuid4()
    queued: list[str] = []

    async def candidates(tenant_id: UUID, _budget: object, *, notes: bool = False) -> list[Any]:
        if notes:
            return []
        if tenant_id == quiet:
            return [(now - timedelta(days=29), old)]
        return [(now, uuid.uuid4()), (now, uuid.uuid4())]

    async def enqueue(_job: str, payload: dict[str, Any], *, job_id: str) -> str:
        queued.append(payload["call_id"])
        return job_id

    @asynccontextmanager
    async def directory() -> AsyncIterator[Any]:
        yield SimpleNamespace(execute=_returning(_Rows([busy, quiet])))

    monkeypatch.setattr(call_translation, "BACKFILL_BATCH", 1)
    monkeypatch.setattr(call_translation, "admin_session", directory)
    monkeypatch.setattr(call_translation, "_settle_interrupted", _returning(0))
    monkeypatch.setattr(call_translation, "_untried_candidates", candidates)
    monkeypatch.setattr(call_translation, "enqueue", enqueue)
    for _tick in range(2):
        await call_translation.backfill_call_translations({})
    assert queued[1] == str(old) != queued[0]


async def test_every_agent_gets_its_weekly_digest_however_many_there_are(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget("whyb:fleet-walk:kb_digest")
    first, second = _two()
    digested: list[UUID] = []

    async def digest(target: Any, **_kw: object) -> str:
        digested.append(target.agent_id)
        return "sent"

    @asynccontextmanager
    async def directory() -> AsyncIterator[Any]:
        async def execute(_sql: object, values: dict[str, int] | None = None) -> _Rows:
            rows = [(uuid.uuid4(), first), (uuid.uuid4(), second)]
            return _Rows(rows[: values["limit"]] if values else rows)

        yield SimpleNamespace(execute=execute)

    monkeypatch.setattr(kb_aggregation, "KB_DIGEST_MAX_AGENTS", 1, raising=False)
    monkeypatch.setattr(kb_aggregation, "untenanted_session", directory)
    monkeypatch.setattr(kb_aggregation, "_digest_one", digest)
    for _day in range(2):
        await kb_aggregation._sweep(datetime.now(UTC))
    assert set(digested) == {first, second}


async def test_calls_behind_the_one_a_pass_has_time_for_are_read_by_the_next(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    calls = sorted(uuid.uuid4().hex for _ in range(2))
    looked: list[str] = []

    class _Account:
        async def hang_up(self, _call_id: str) -> bool:
            return True

    class _Judge:
        def __init__(self, *_a: object) -> None:
            pass

        async def judge(self, call_id: str, *_a: object) -> None:
            looked.append(call_id)

    async def queued(_account: object, call_id: str, _judge: object) -> tuple[None, str]:
        looked.append(call_id)
        return None, "other_engine"

    monkeypatch.setattr(carrier_reconcile, "_plivo", lambda: object())
    monkeypatch.setattr(
        carrier_reconcile, "_listed", _returning((dict.fromkeys(calls, _Account()), 0))
    )
    monkeypatch.setattr(carrier_reconcile, "_LiveJudge", _Judge)
    monkeypatch.setattr(carrier_reconcile, "_queued_row", queued)
    monkeypatch.setattr(carrier_reconcile, "WalkBudget", _OneEach)
    monkeypatch.setattr(carrier_reconcile, "alert", lambda *_a, **_kw: None)
    await _forget("whyb:fleet-walk:plivo_live", "whyb:fleet-walk:plivo_queued")
    for sweep in (
        carrier_reconcile.sweep_plivo_live_calls,
        carrier_reconcile.sweep_plivo_queued_calls,
    ):
        looked.clear()
        for _pass in range(2):
            await sweep({})
        assert looked == calls, sweep.__name__


async def test_open_calls_behind_the_one_a_pass_has_time_for_are_asked_about_by_the_next(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget("whyb:fleet-walk:plivo_lines")
    began = datetime.now(UTC)
    rows = [
        SimpleNamespace(
            id=call_id,
            tenant_id=uuid.uuid4(),
            carrier="plivo",
            carrier_call_id=str(call_id),
            carrier_over_at=None,
            created_at=began - timedelta(hours=1),
            facts=lambda: SimpleNamespace(ours="+918000000000"),
        )
        for call_id in _two()
    ]
    asked: list[str] = []

    async def call(carrier_call_id: str) -> None:
        asked.append(carrier_call_id)

    monkeypatch.setattr(line_truth.records, "scan_calls", _returning([]))
    monkeypatch.setattr(line_truth, "_by_tenant", _returning(rows))
    monkeypatch.setattr(line_truth, "line_of_number", _returning(SimpleNamespace(call=call)))
    monkeypatch.setattr(line_truth, "_end_relayed", _returning(0))
    monkeypatch.setattr(line_truth, "WalkBudget", _OneEach)
    for _pass in range(2):
        await line_truth._end_what_plivo_has_not(SimpleNamespace(), set(), began)  # type: ignore[arg-type]
    assert asked == [str(row.id) for row in rows]


# --- one that raises -----------------------------------------------------------------------


async def test_an_account_whose_findings_cannot_be_acted_on_does_not_stop_the_health_walk(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget("whyb:fleet-walk:agent_health")
    broken, behind = _two()
    acted: list[UUID] = []

    async def act(tenant_id: UUID, *_a: object) -> None:
        acted.append(tenant_id)
        if tenant_id == broken:
            raise TimeoutError

    scored = SimpleNamespace(
        verdicts=[],
        broken_engines={},
        failing_in_domain_window={},
        failing_in_page_window={},
        objective=healer.healer_watch.ObjectiveCounts(),
        drops=[],
        silent=[],
        ring_backs={},
    )

    @asynccontextmanager
    async def directory() -> AsyncIterator[Any]:
        async def execute(*_a: object) -> _Rows:
            return _Rows([(broken, None, None), (behind, None, None)])

        yield SimpleNamespace(execute=execute)

    monkeypatch.setattr(healer, "admin_session", directory)
    monkeypatch.setattr(healer, "untenanted_session", directory)
    monkeypatch.setattr(healer, "_score_tenant", _returning(scored))
    monkeypatch.setattr(healer, "_act_on_calls", act)
    monkeypatch.setattr(healer, "_detect_outage", _returning(None))
    monkeypatch.setattr(healer, "_judge_objective", lambda *_a: None)
    await healer.score_agent_health({"job_try": 1})
    assert acted == [broken, behind]


async def test_a_person_whose_conversations_crash_lets_their_colleague_be_read(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget("whyb:fleet-walk:copilot_distil", f"whyb:set-aside:{'copilot_distil'}")
    tenant_id, _, _ = await _make_tenant()
    crashes, colleague = uuid.uuid4(), uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        for user_id, days in ((crashes, 30), (colleague, 20)):
            await session.execute(
                text("INSERT INTO users (id, email) VALUES (:u, :e)"),
                {"u": user_id, "e": f"{user_id}@example.com"},
            )
            for _ in range(copilot_memory.MIN_EPISODES):
                await session.execute(
                    text(
                        "INSERT INTO copilot_memories (id, tenant_id, user_id, kind, content, "
                        "meta, created_at, updated_at) VALUES (:id, :t, :u, 'episodic', 'said', "
                        "'{}', now() - make_interval(days => :d), now())"
                    ),
                    {"id": uuid7(), "t": tenant_id, "u": user_id, "d": days},
                )
    read: list[UUID] = []

    async def distil(_session: object, *, user_id: UUID, **_kw: object) -> int:
        if user_id == crashes:
            raise ValueError("a row that always crashes")
        read.append(user_id)
        return 1

    @asynccontextmanager
    async def worklist() -> AsyncIterator[Any]:
        yield SimpleNamespace(execute=_returning(_Rows([tenant_id])))

    monkeypatch.setattr(copilot_memory, "MAX_PEOPLE_PER_TENANT", 1)
    monkeypatch.setattr(copilot_memory, "background_leg", lambda *_a, **_kw: object())
    monkeypatch.setattr(copilot_memory, "untenanted_session", worklist)
    monkeypatch.setattr(copilot_memory, "platform_brake_tripped", _returning(False))
    monkeypatch.setattr(copilot_memory, "account_content_may_reach_models", _returning(True))
    monkeypatch.setattr(copilot_memory, "_distil_person", distil)
    for _night in range(2):
        await copilot_memory.distil_copilot_memories({})
    assert read == [colleague]


async def test_a_typed_source_whose_publish_crashes_goes_behind_the_others(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _, _ = await _make_tenant()
    crashes, waiting = uuid7(), uuid7()
    async with tenant_session(tenant_id) as session:
        for source_id, days in ((crashes, 3), (waiting, 2)):
            await session.execute(
                text(
                    "INSERT INTO kb_sources (id, tenant_id, kind, name, version, status, "
                    "is_active, created_at, updated_at) VALUES (:id, :t, 'text', :n, 1, "
                    "'approved', false, now(), now() - make_interval(days => :d))"
                ),
                {"id": source_id, "t": tenant_id, "n": f"note-{source_id}", "d": days},
            )
    published: list[str] = []

    async def publish(_ctx: object, payload: dict[str, Any]) -> str:
        if payload["source_id"] == str(crashes):
            raise OSError("storage")
        published.append(payload["source_id"])
        return "published:v1"

    @asynccontextmanager
    async def nothing_else_due() -> AsyncIterator[Any]:
        yield SimpleNamespace(execute=_returning(_Rows([])))

    await _forget("whyb:fleet-walk:kb_unpublished_typed")
    monkeypatch.setattr(kb_ingest, "MAX_RETRIES_PER_TICK", 1)
    monkeypatch.setattr(kb_ingest, "_closed_tenants", _returning(frozenset()))
    monkeypatch.setattr(kb_ingest, "untenanted_session", nothing_else_due)
    monkeypatch.setattr(kb_ingest, "_open_tenants_holding_knowledge", _returning([tenant_id]))
    monkeypatch.setattr(kb_ingest, "_stale_parses", _returning([]))
    monkeypatch.setattr(kb_ingest, "_catch_up_agents", _returning(0))
    monkeypatch.setattr(kb_ingest, "publish_kb_source", publish)
    monkeypatch.setattr(kb_ingest, "alert", lambda *_a, **_kw: None)
    with pytest.raises(kb_ingest.KbSweepIncompleteError):
        await kb_ingest.sweep_kb_uploads({})
    await kb_ingest.sweep_kb_uploads({})
    assert published == [str(waiting)]


async def test_an_account_a_window_cannot_restore_does_not_keep_the_others_closed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """Its campaigns stay paused and its agents say "we are closed" until it is reached, and so
    would everybody's behind it."""
    broken, behind = _two()
    window: Any = SimpleNamespace(id=uuid.uuid4(), state="completed")
    told: list[str] = []
    fails = {"campaigns", "scripts"}
    resumed: list[UUID] = []
    restored: list[UUID] = []

    @asynccontextmanager
    async def directory() -> AsyncIterator[Any]:
        yield SimpleNamespace(execute=_returning(_Rows([broken, behind])))

    @asynccontextmanager
    async def tenant(tenant_id: UUID) -> AsyncIterator[Any]:
        yield SimpleNamespace(tenant=tenant_id, execute=_returning(_Rows([])))

    async def resume(session: Any, *, window_id: UUID) -> list[UUID]:
        if session.tenant == broken and "campaigns" in fails:
            raise TimeoutError
        resumed.append(session.tenant)
        return []

    async def is_open(session: Any, _tenant_id: UUID) -> bool:
        if session.tenant == broken and "scripts" in fails:
            raise TimeoutError
        restored.append(session.tenant)
        return True

    monkeypatch.setattr(maintenance, "untenanted_session", directory)
    monkeypatch.setattr(maintenance, "tenant_session", tenant)
    monkeypatch.setattr(maintenance, "resume_campaigns_after_maintenance", resume)
    monkeypatch.setattr(maintenance, "account_is_open", is_open)
    monkeypatch.setattr(
        maintenance,
        "alert",
        lambda _stage, code, **_kw: told.append(code),
    )
    await get_redis().set(maintenance.COMPLETION_OWED_KEY, str(window.id))
    try:
        said = await maintenance._restore_fleet(window, budget=WalkBudget(), verb="restoring")
        assert resumed == [behind] and restored == [behind]
        assert said.endswith("finished=False") and told == ["maintenance_walk_truncated"] * 2

        fails.clear()
        said = await maintenance._restore_fleet(window, budget=WalkBudget(), verb="restoring")
        assert resumed == [behind, broken] and restored == [behind, broken]
        assert said.endswith("finished=True")
        assert await get_redis().keys(f"whyb:maintenance:restore:{window.id}:*") == []
    finally:
        await get_redis().delete(maintenance.COMPLETION_OWED_KEY)


async def test_an_account_a_window_cannot_pause_does_not_stop_it_opening(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    broken, behind = _two()
    window: Any = SimpleNamespace(id=uuid.uuid4())
    paused: list[UUID] = []
    told: list[str] = []

    @asynccontextmanager
    async def directory() -> AsyncIterator[Any]:
        rows = _Rows([broken, behind])
        rows.scalar = lambda: 0  # type: ignore[attr-defined]
        yield SimpleNamespace(execute=_returning(rows))

    @asynccontextmanager
    async def tenant(tenant_id: UUID) -> AsyncIterator[Any]:
        if tenant_id == broken:
            raise TimeoutError
        yield SimpleNamespace(
            tenant=tenant_id, execute=_returning(SimpleNamespace(scalar=lambda: 1))
        )

    async def pause(session: Any, *, window_id: UUID) -> list[UUID]:
        paused.append(session.tenant)
        return []

    monkeypatch.setattr(maintenance, "untenanted_session", directory)
    monkeypatch.setattr(maintenance, "tenant_session", tenant)
    monkeypatch.setattr(maintenance, "pause_campaigns_for_maintenance", pause)
    monkeypatch.setattr(maintenance, "alert", lambda _stage, code, **_kw: told.append(code))
    await maintenance._pause_campaigns(window, WalkBudget())
    assert paused == [behind] and told == ["maintenance_walk_truncated"]

    counted = await maintenance.probe_in_flight()
    assert (counted.calls, counted.tenants_unreached, counted.complete) == (1, 1, False)


@asynccontextmanager
async def _waiting(rows: dict[str, tuple[Any, ...]]) -> AsyncIterator[Any]:
    """A session whose claim answers the first of `rows` not set aside."""

    async def execute(_sql: object, values: dict[str, Any]) -> Any:
        left = [row for key, row in rows.items() if key not in values["set_aside"]][:1]
        return SimpleNamespace(all=lambda: left, first=lambda: left[0] if left else None)

    yield SimpleNamespace(execute=execute)


async def test_a_piece_of_knowledge_that_crashes_is_not_translated_first_every_time(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget(f"whyb:set-aside:{kb_gloss.SET_ASIDE_SWEEP}")
    crashes, waiting = _two()
    rows = {str(crashes): (crashes, "said"), str(waiting): (waiting, "said")}
    done: list[UUID] = []

    async def gloss(_session: object, *, chunk_id: UUID, **_kw: object) -> str:
        if chunk_id == crashes:
            raise ValueError("a row that always crashes")
        done.append(chunk_id)
        return "ready"

    monkeypatch.setattr(kb_gloss, "tenant_session", lambda _tenant: _waiting(rows))
    monkeypatch.setattr(kb_gloss, "account_content_may_reach_models", _returning(True))
    monkeypatch.setattr(kb_gloss, "_gloss_one", gloss)
    chosen: Any = object()
    try:
        with pytest.raises(ValueError, match="crashes"):
            await kb_gloss.gloss_tenant(uuid.uuid4(), chosen=chosen, limit=1, set_aside_chunks=[])
        left_out = await set_aside_ids(kb_gloss.SET_ASIDE_SWEEP)
        await kb_gloss.gloss_tenant(uuid.uuid4(), chosen=chosen, limit=1, set_aside_chunks=left_out)
        assert done == [waiting]
    finally:
        await _forget(f"whyb:set-aside:{kb_gloss.SET_ASIDE_SWEEP}")


async def test_a_piece_of_knowledge_that_crashes_is_not_embedded_first_every_time(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    await _forget(f"whyb:set-aside:{kb_embeddings.SET_ASIDE_SWEEP}")
    crashes, waiting = _two()
    rows = {str(i): (i, "said", "note", None) for i in (crashes, waiting)}
    done: list[UUID] = []

    async def embed(_session: object, *, claimed: list[Any], **_kw: object) -> int:
        if claimed[0].id == crashes:
            raise ValueError("a row that always crashes")
        done.append(claimed[0].id)
        return 1

    monkeypatch.setattr(kb_embeddings, "tenant_session", lambda _tenant: _waiting(rows))
    monkeypatch.setattr(kb_embeddings, "account_content_may_reach_models", _returning(True))
    monkeypatch.setattr(kb_embeddings, "_embed_batch", embed)
    leg: Any = object()
    try:
        with pytest.raises(ValueError, match="crashes"):
            await kb_embeddings.embed_tenant(uuid.uuid4(), leg=leg, limit=1, excluded=[])
        left_out = await set_aside_ids(kb_embeddings.SET_ASIDE_SWEEP)
        await kb_embeddings.embed_tenant(uuid.uuid4(), leg=leg, limit=1, excluded=left_out)
        assert done == [waiting]
    finally:
        await _forget(f"whyb:set-aside:{kb_embeddings.SET_ASIDE_SWEEP}")


async def test_what_a_caller_said_that_crashes_is_not_embedded_first_every_time(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    sweep = caller_embeddings._SET_ASIDE_SWEEP
    await _forget(f"whyb:set-aside:{sweep}")
    crashes, waiting = _two()
    rows = {caller_embeddings._set_aside_key("lead", (i, 0)): (i, 0) for i in (crashes, waiting)}
    done: list[UUID] = []

    async def embed(_session: object, *, keys: list[Any], **_kw: object) -> int:
        if keys[0][0] == crashes:
            raise ValueError("a row that always crashes")
        done.append(keys[0][0])
        return 1

    scope = SimpleNamespace(subject_kind="lead")
    monkeypatch.setattr(caller_embeddings, "registered_projections", lambda: (scope,))
    monkeypatch.setattr(caller_embeddings, "tenant_session", lambda _tenant: _waiting(rows))
    monkeypatch.setattr(caller_embeddings, "account_content_may_reach_models", _returning(True))
    monkeypatch.setattr(caller_embeddings, "_discover", _returning(0))
    monkeypatch.setattr(caller_embeddings, "_embed_claimed", embed)
    leg: Any = object()

    async def tick(excluded: list[str]) -> None:
        await caller_embeddings._sweep_tenant(
            caller_embeddings._Tally(),
            tenant_id=uuid.uuid4(),
            leg=leg,
            budget=1,
            excluded=excluded,
        )

    try:
        with pytest.raises(ValueError, match="crashes"):
            await tick([])
        await tick(await set_aside_ids(sweep))
        assert done == [waiting]
    finally:
        await _forget(f"whyb:set-aside:{sweep}")


async def test_a_slow_bank_never_keeps_the_last_wallet_from_being_topped_up(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """The sweep's four steps each have their own time, and each goes on where it stopped."""
    steps = ("expire", "refresh", "withdraw", "start")
    await _forget(*(f"whyb:fleet-walk:auto_recharge_{step}" for step in steps))
    first, second = _two()
    asked: dict[str, list[UUID]] = {step: [] for step in steps}

    def noting(step: str) -> Callable[..., Awaitable[Any]]:
        async def ask(tenant_id: UUID, *_a: object) -> bool:
            asked[step].append(tenant_id)
            return False

        return ask

    @asynccontextmanager
    async def pending() -> AsyncIterator[Any]:
        yield SimpleNamespace(execute=_returning(_Rows([(first,), (second,)])))

    monkeypatch.setattr(
        razorpay_jobs, "payment_capability", lambda: SimpleNamespace(creates_orders=True)
    )
    monkeypatch.setattr(razorpay_jobs, "untenanted_session", pending)
    monkeypatch.setattr(razorpay_jobs, "WalkBudget", _OneEach)
    mandates = [(first, "c", "t"), (second, "c", "t")]
    monkeypatch.setattr(razorpay_jobs, "pending_mandates", _returning(mandates))
    monkeypatch.setattr(razorpay_jobs, "standing_mandates", _returning([first, second]))
    monkeypatch.setattr(razorpay_jobs, "due_tenants", _returning([first, second]))
    monkeypatch.setattr(razorpay_jobs, "expire_unanswered", noting("expire"))
    monkeypatch.setattr(razorpay_jobs, "refresh_pending_mandate", noting("refresh"))
    monkeypatch.setattr(razorpay_jobs, "withdraw_orphaned_mandate", noting("withdraw"))
    monkeypatch.setattr(razorpay_jobs, "maybe_start_recharge", noting("start"))
    for _sweep in range(2):
        await razorpay_jobs.sweep_auto_recharge({})
    assert asked == {step: [first, second] for step in steps}


async def test_a_hearing_that_cannot_be_closed_lets_the_next_one_close(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stuck, waiting = _two()
    closed: list[UUID] = []

    @asynccontextmanager
    async def directory() -> AsyncIterator[Any]:
        rows = [(uuid.uuid4(), stuck), (uuid.uuid4(), waiting)]
        yield SimpleNamespace(execute=_returning(_Rows(rows)))

    @asynccontextmanager
    async def tenant(_tenant_id: UUID) -> AsyncIterator[Any]:
        yield SimpleNamespace(scalar=_returning(True))

    async def fail(_session: object, *, hearing_id: UUID, failure: str) -> bool:
        if hearing_id == stuck:
            raise TimeoutError
        closed.append(hearing_id)
        return True

    monkeypatch.setattr(recording_hearings, "admin_session", directory)
    monkeypatch.setattr(recording_hearings, "tenant_session", tenant)
    monkeypatch.setattr(recording_hearings.call_hearing, "fail", fail)
    with pytest.raises(RuntimeError, match="1 of 2"):
        await recording_hearings.close_unanswered_hearings({})
    assert closed == [waiting]


async def test_a_business_that_cannot_be_told_does_not_hide_the_next_complaints_deadline(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    stuck, waiting = _two()
    soon = datetime.now(UTC) + timedelta(hours=1)
    complaints = [
        SimpleNamespace(
            status=sorted(carrier_complaints.AWAITING_PROOF)[0],
            proof_due_at=soon,
            reference_id=str(tenant_id),
            tenant_id=tenant_id,
        )
        for tenant_id in (stuck, waiting)
    ]
    paged: list[str] = []

    @asynccontextmanager
    async def tenant(tenant_id: UUID) -> AsyncIterator[Any]:
        if tenant_id == stuck:
            raise TimeoutError
        yield SimpleNamespace()

    monkeypatch.setattr(carrier_complaints, "every_complaint", _returning(complaints))
    monkeypatch.setattr(carrier_complaints, "tenant_session", tenant)
    monkeypatch.setattr(carrier_complaints, "post_bell", _returning(None))
    monkeypatch.setattr(
        carrier_complaints, "alert", lambda _stage, _code, **kw: paged.append(kw["tenant_id"])
    )
    with pytest.raises(RuntimeError, match="1 business"):
        await carrier_complaints.check_complaint_deadlines({})
    assert paged == [str(stuck), str(waiting)]
