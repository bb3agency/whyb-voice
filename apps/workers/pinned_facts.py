"""Re-splices the business's pinned facts into every agent (`apps/api/teach/pinned.py`).

Under the tenant's knowledge lock, the order every publish path keeps (knowledge lock, then
agent rows). One transaction per agent, so one agent the engine refuses does not hold back
the others; that agent keeps what it had and an operator is told.
"""

from __future__ import annotations

from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from whyb_shared.backoff import jittered_delay_s, ladder_delay_s

from apps.api.agents.live_apply import MAINTENANCE_CODE, failure_code, is_permanent
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.db.session import tenant_session
from apps.api.kb.service import lock_tenant_knowledge
from apps.api.reliability.service import enqueue_outbox
from apps.api.teach.pinned import recompile_agent

log = get_logger(__name__)

#: `teach.pinned.RECOMPILE_JOB`, as a literal: `scripts.check_job_wiring` reads the name here.
JOB_NAME: Final = "recompile_pinned_facts"
#: Seconds before each retry for the agents that could not take the facts.
RETRY_AFTER_S: Final = (30.0, 180.0)
#: A maintenance window refuses every publish until it closes.
MAINTENANCE_DEFER_S: Final = 600.0


async def recompile_pinned_facts(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Every agent is tried, whatever happened to the ones before it. A refusal that may pass (the
    platform not answering, a maintenance window, a lock) is tried again: an agent that missed
    them would otherwise go without until the facts change again. One that has them is left
    alone."""
    attempt = job_try(ctx)
    tenant_id = UUID(str(payload["tenant_id"]))
    async with tenant_session(tenant_id) as session:
        agent_ids = [
            UUID(str(r[0]))
            for r in (
                await session.execute(
                    text(
                        "SELECT id FROM agents WHERE deleted_at IS NULL "
                        "AND (system_prompt_id IS NOT NULL OR status <> 'archived') "
                        "ORDER BY created_at"
                    )
                )
            ).all()
        ]
    changed = 0
    refused: list[tuple[UUID, str]] = []
    passing: list[str] = []
    for agent_id in agent_ids:
        try:
            async with tenant_session(tenant_id) as session:
                await lock_tenant_knowledge(session, tenant_id=tenant_id)
                if await recompile_agent(session, tenant_id=tenant_id, agent_id=agent_id):
                    changed += 1
        except Exception as exc:
            code = failure_code(exc)
            log.warning(
                "pinned_facts_recompile_refused",
                extra={"agent_id": str(agent_id), "reason": code, "attempt": attempt},
            )
            if not is_permanent(exc):
                passing.append(code)
            if code != MAINTENANCE_CODE:
                refused.append((agent_id, code))
    log.info(
        "pinned_facts_recompile_done",
        extra={"tenant_id": str(tenant_id), "changed": changed, "refused": len(refused)},
    )
    if passing and attempt < WORKER_MAX_TRIES:
        raise Retry(
            defer=jittered_delay_s(MAINTENANCE_DEFER_S, floor_s=MAINTENANCE_DEFER_S)
            if MAINTENANCE_CODE in passing
            else ladder_delay_s(RETRY_AFTER_S, attempt)
        )
    for agent_id, code in refused:
        alert(
            "CORE_LOGIC",
            "pinned_facts_not_delivered",
            detail=(
                "An agent could not take the business's pinned facts and keeps the "
                "previous ones. The reason code says why (often the instructions are "
                "over the engine's limit)."
            ),
            tenant_id=str(tenant_id),
            agent_id=str(agent_id),
            reason=code,
        )
    if MAINTENANCE_CODE in passing:
        # A window may outlast the ladder: a fresh one, rather than old facts for good.
        async with tenant_session(tenant_id) as session:
            await enqueue_outbox(session, job=JOB_NAME, payload={"tenant_id": str(tenant_id)})
        return "maintenance"
    return "done" if not refused else "partial"


__all__ = ["JOB_NAME", "recompile_pinned_facts"]
