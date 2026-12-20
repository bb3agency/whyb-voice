"""A caller's question is not filed, renamed or reworded once that caller's erasure has begun to
commit (audit of 20 Dec 2026): written then, it outlived the erasure until the nightly sweep."""

from __future__ import annotations

import asyncio
import uuid
from typing import Any

import pytest
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.insights import service as gap_service
from apps.api.teach import questions
from apps.workers import gap_topics
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.gap_topics_test import _call_with_gaps, _model, _tenant, _Turn

MARK = "[erased]"
ERASE = "UPDATE calls SET erased_subject_ref = 'ref' WHERE id = :c"
TURNS = [_Turn("caller", "Can my soil sample be checked?"), _Turn("agent", "I don't know that.")]


async def _waits_on_a_lock(job: asyncio.Task[Any]) -> None:
    """Until the job is blocked, or has ended without waiting for anybody."""
    for _ in range(100):
        await asyncio.sleep(0.05)
        async with tenant_session(uuid7()) as session:
            blocked = await session.execute(
                text(
                    "SELECT count(*) FROM pg_stat_activity WHERE datname = current_database() "
                    "AND cardinality(pg_blocking_pids(pid)) > 0"
                )
            )
        if job.done() or blocked.scalar_one():
            return


async def _quotes(tenant_id: uuid.UUID, call_id: uuid.UUID) -> set[str]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            text("SELECT question_redacted FROM knowledge_gap_occurrences WHERE call_id = :c"),
            {"c": call_id},
        )
        return set(rows.scalars())


async def _erase(session: AsyncSession, call_id: uuid.UUID) -> None:
    await session.execute(text(ERASE), {"c": call_id})
    await gap_service.scrub_quotes_for_calls(session, call_ids=[call_id], mark=MARK)


@pytest.mark.rls
async def test_a_question_filed_while_the_erasure_commits_is_not_kept() -> None:
    tenant_id, agent_id = await _tenant()
    call_id = await _call_with_gaps(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        await _erase(session, call_id)
        job = asyncio.create_task(
            gap_service.record_call_gaps(
                tenant_id=tenant_id, agent_id=agent_id, call_id=call_id, turns=TURNS
            )
        )
        await _waits_on_a_lock(job)
    assert await job == 0
    assert await _quotes(tenant_id, call_id) == {MARK}


@pytest.mark.rls
async def test_a_guessed_question_and_a_renaming_stop_at_an_erased_call() -> None:
    tenant_id, agent_id = await _tenant()
    call_id = await _call_with_gaps(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        await _erase(session, call_id)
    assert not await gap_service._add_call_gap(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=call_id,
        question="Do you deliver on Sundays?",
        turn=frozenset({"Do you deliver on Sundays?"}),
        answer="Yes.",
    )
    held = await gap_service.call_gaps(tenant_id=tenant_id, call_id=call_id)
    assert not await gap_service.rename_call_topics(
        tenant_id=tenant_id,
        agent_id=agent_id,
        call_id=call_id,
        named=[(gap.topic_key, ("t_soil_testing", "Soil testing")) for gap in held],
    )
    assert await _quotes(tenant_id, call_id) == {MARK}


@pytest.mark.rls
async def test_a_renaming_and_an_erasure_never_wait_for_each_other() -> None:
    """The renaming waits for the call before it holds a quote the erasure is about to need."""
    tenant_id, agent_id = await _tenant()
    call_id = await _call_with_gaps(tenant_id, agent_id)
    held = await gap_service.call_gaps(tenant_id=tenant_id, call_id=call_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(text(ERASE), {"c": call_id})
        job = asyncio.create_task(
            gap_service.rename_call_topics(
                tenant_id=tenant_id,
                agent_id=agent_id,
                call_id=call_id,
                named=[(gap.topic_key, ("t_soil_testing", "Soil testing")) for gap in held],
            )
        )
        await _waits_on_a_lock(job)
        assert not job.done()
        await gap_service.scrub_quotes_for_calls(session, call_ids=[call_id], mark=MARK)
    assert await job is False
    assert await _quotes(tenant_id, call_id) == {MARK}


def _named(monkeypatch: pytest.MonkeyPatch) -> None:
    topic = {"key": None, "name": "Soil testing", "question": "Do you test soil samples?"}
    _model(monkeypatch, {"topics": [{"n": 1, **topic}, {"n": 2, **topic}]})


async def _name(tenant_id: uuid.UUID, agent_id: uuid.UUID, call_id: uuid.UUID) -> str:
    return await gap_topics.name_gap_topics(
        {}, {"tenant_id": str(tenant_id), "agent_id": str(agent_id), "call_id": str(call_id)}
    )


async def _wordings(tenant_id: uuid.UUID) -> list[str | None]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(text("SELECT question FROM teach_questions"))
        return list(rows.scalars())


@pytest.mark.rls
async def test_no_rewording_is_stored_once_the_caller_is_erased(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _tenant()
    call_id = await _call_with_gaps(tenant_id, agent_id)
    _named(monkeypatch)
    rename = gap_service.rename_call_topics

    async def erased_just_after(**kwargs: Any) -> bool:
        renamed = await rename(**kwargs)
        async with tenant_session(tenant_id) as session:
            await _erase(session, call_id)
        return renamed

    monkeypatch.setattr(gap_service, "rename_call_topics", erased_just_after)
    assert await _name(tenant_id, agent_id, call_id) == "erased"
    assert await _wordings(tenant_id) == []


@pytest.mark.rls
async def test_a_callers_rewording_never_replaces_a_scripts_likely_question(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _tenant()
    likely = questions.Likely("t_soil_testing", "Soil testing", "Can you check my soil?")
    async with tenant_session(tenant_id) as session:
        await questions.store_likely(
            session, tenant_id=tenant_id, holder_id=uuid7(), found=[likely]
        )
    _named(monkeypatch)
    assert await _name(tenant_id, agent_id, await _call_with_gaps(tenant_id, agent_id)) == "named"
    assert await _wordings(tenant_id) == ["Can you check my soil?"]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE teach_questions SET likely_rank = NULL, likely_for = NULL")
        )
    assert await _name(tenant_id, agent_id, await _call_with_gaps(tenant_id, agent_id)) == "named"
    assert await _wordings(tenant_id) == ["Do you test soil samples?"]
