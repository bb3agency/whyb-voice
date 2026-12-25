"""Pinned facts reach an agent that could not take them at first (`workers/pinned_facts`)."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from apps.api.agents.live_apply import MAINTENANCE_CODE
from apps.api.core.errors import ProblemError
from apps.api.core.queue import WORKER_MAX_TRIES
from apps.api.db.session import tenant_session
from apps.api.teach.pinned import RECOMPILE_JOB
from apps.workers import pinned_facts as worker
from arq import Retry
from sqlalchemy import text
from tests.kb_workflow_test import _tenant_with_published_agent
from tests.t0_recompile_test import _engine_prompt, _pinned_after

FACT = "Yes, within five kilometres."


async def _run(tenant_id: UUID, attempt: int) -> str:
    return await worker.recompile_pinned_facts({"job_try": attempt}, {"tenant_id": str(tenant_id)})


def _refusing(monkeypatch: pytest.MonkeyPatch, *refusals: Exception) -> list[dict[str, Any]]:
    """The first agents tried are refused with `refusals`; the alerts raised are returned."""
    left = list(refusals)
    real = worker.recompile_agent

    async def recompile(*args: Any, **kwargs: Any) -> int | None:
        if left:
            raise left.pop(0)
        return await real(*args, **kwargs)

    alerts: list[dict[str, Any]] = []
    monkeypatch.setattr(worker, "recompile_agent", recompile)
    monkeypatch.setattr(worker, "alert", lambda *_a, **kw: alerts.append(kw))
    return alerts


def _refused(code: str, kind: Any = "dependency") -> ProblemError:
    return ProblemError(kind=kind, code=code, title="Not now", detail="Not now.")


async def test_an_agent_refused_for_now_takes_the_facts_on_the_next_try(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _tenant_with_published_agent()
    await _pinned_after(tenant_id, FACT)
    alerts = _refusing(monkeypatch, _refused("engine_unavailable"))

    with pytest.raises(Retry):
        await _run(tenant_id, 1)
    assert not alerts, "an operator is told only once the tries are used up"
    assert await _run(tenant_id, 2) == "done"
    assert FACT in (await _engine_prompt(tenant_id, agent_id) or "")


async def test_an_agent_that_never_takes_them_is_told_to_an_operator(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _tenant_with_published_agent()
    await _pinned_after(tenant_id, FACT)
    alerts = _refusing(monkeypatch, ConnectionError())
    assert await _run(tenant_id, WORKER_MAX_TRIES) == "partial"
    assert [(a["agent_id"], a["reason"]) for a in alerts] == [(str(agent_id), "ConnectionError")]


async def test_a_refusal_no_retry_can_change_is_not_tried_again(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _agent_id = await _tenant_with_published_agent()
    await _pinned_after(tenant_id, FACT)
    alerts = _refusing(monkeypatch, _refused("prompt_too_long", "business_rule"))
    assert await _run(tenant_id, 1) == "partial"
    assert len(alerts) == 1


async def test_a_maintenance_window_longer_than_the_tries_starts_them_afresh(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _agent_id = await _tenant_with_published_agent()
    await _pinned_after(tenant_id, FACT)

    async def queued() -> int:
        async with tenant_session(tenant_id) as session:
            count = await session.scalar(
                text(
                    "SELECT count(*) FROM outbox_messages WHERE job = :j "
                    "AND payload->>'tenant_id' = :t"
                ),
                {"j": worker.JOB_NAME, "t": str(tenant_id)},
            )
        return int(count or 0)

    before = await queued()
    alerts = _refusing(monkeypatch, _refused(MAINTENANCE_CODE, "conflict"))
    assert await _run(tenant_id, WORKER_MAX_TRIES) == "maintenance"
    assert await queued() == before + 1
    assert not alerts


def test_the_job_a_fact_change_queues_is_this_one() -> None:
    assert worker.JOB_NAME == RECOMPILE_JOB
