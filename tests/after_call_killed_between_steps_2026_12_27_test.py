"""A finished call's pipeline killed after any one of its steps, then run again, or run twice at
once, leaves what one clean run leaves: nothing missing and nothing twice."""

from __future__ import annotations

import asyncio
from typing import Any
from uuid import UUID

import pytest
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers import pipeline
from sqlalchemy import text
from tests.pipeline_audit_test import _completed_call, _run_pipeline, _stub_storage
from tests.postcall_crm_events_test import (
    BROWSING,
    READY,
    give_agent_outcomes,
    on_a_line,
    reads_as,
    subscribe,
)

_stub_storage = _stub_storage

STEPS = (
    "_persist_transcript",
    "_maybe_record_opt_out",
    "_meter",
    "_record_disclosure",
    "_extract_stage",
    "_record_reading",
    "_record_outcome",
    "_record_business_outcome",
    "_upsert_lead",
    "_owner_insights_stage",
    "_maybe_notify_hot_lead",
)

_LEFT_BEHIND = {
    "turns": "SELECT count(*) FROM transcript_turns WHERE call_id = :c",
    "charged": "SELECT count(*) FROM usage_events WHERE call_id = :c",
    "readings": "SELECT count(*) FROM call_extractions WHERE call_id = :c",
    "mistakes": "SELECT count(*) FROM call_mistakes WHERE call_id = :c",
    "questions": "SELECT count(*) FROM knowledge_gap_occurrences WHERE call_id = :c",
    "told": "SELECT string_agg(event_type, ',' ORDER BY event_type) FROM integration_events "
    "WHERE call_id = :c",
    "result": "SELECT concat_ws('|', outcome_tag, business_outcome, summary, summary_state) "
    "FROM calls WHERE id = :c",
    "lead": "SELECT concat_ws('|', l.status, l.call_count, l.is_repeat_caller, l.name, "
    "(SELECT string_agg(e.type, ',' ORDER BY e.type) FROM lead_events e WHERE e.lead_id = l.id)) "
    "FROM calls c JOIN leads l ON l.id = c.lead_id WHERE c.id = :c",
}


async def _ready(label: str, monkeypatch: pytest.MonkeyPatch) -> tuple[UUID, str, UUID]:
    tenant_id, execution_id, call_id = await _completed_call(label)
    await on_a_line(tenant_id, call_id)
    await give_agent_outcomes(tenant_id, [READY, BROWSING])
    await subscribe(tenant_id, ["call.completed", "call.updated", "lead.created", "lead.updated"])
    reads_as(monkeypatch, "ready_to_buy")
    return tenant_id, execution_id, call_id


async def _left(tenant_id: UUID, call_id: UUID) -> dict[str, Any]:
    async with tenant_session(tenant_id) as session:
        found = {
            name: await session.scalar(text(sql), {"c": call_id})
            for name, sql in _LEFT_BEHIND.items()
        }
    async with untenanted_session() as session:
        jobs = await session.execute(
            text(
                "SELECT job, count(*) FROM outbox_messages WHERE payload ->> 'tenant_id' = :t "
                "GROUP BY job ORDER BY job"
            ),
            {"t": str(tenant_id)},
        )
        found["queued"] = {str(job): int(n) for job, n in jobs}
    return found


async def test_a_run_killed_after_any_step_and_run_again_does_everything_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, execution_id, call_id = await _ready("clean", monkeypatch)
    await _run_pipeline(tenant_id, call_id, execution_id)
    clean = await _left(tenant_id, call_id)
    assert clean["lead"].startswith("hot|1|") and clean["queued"]["notify_hot_lead"] == 1, clean

    wrong: dict[str, Any] = {}
    for step in STEPS:
        tenant_id, execution_id, call_id = await _ready(f"killed{step}", monkeypatch)
        real = getattr(pipeline, step)

        async def killed(*args: Any, _real: Any = real, **kwargs: Any) -> Any:
            await _real(*args, **kwargs)
            raise asyncio.CancelledError

        with monkeypatch.context() as during:
            during.setattr(pipeline, step, killed)
            with pytest.raises(asyncio.CancelledError):
                await _run_pipeline(tenant_id, call_id, execution_id)
        await _run_pipeline(tenant_id, call_id, execution_id)
        left = await _left(tenant_id, call_id)
        if left != clean:
            wrong[step] = {k: (clean[k], left[k]) for k in clean if clean[k] != left[k]}
    assert wrong == {}


async def test_two_runs_of_one_call_at_once_do_everything_once(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, execution_id, call_id = await _ready("alone", monkeypatch)
    await _run_pipeline(tenant_id, call_id, execution_id)
    clean = await _left(tenant_id, call_id)

    tenant_id, execution_id, call_id = await _ready("together", monkeypatch)
    await asyncio.gather(*(_run_pipeline(tenant_id, call_id, execution_id) for _ in range(3)))
    assert await _left(tenant_id, call_id) == clean
