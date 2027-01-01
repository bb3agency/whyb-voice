"""Run the live-apply worker in a test, the way the outbox dispatcher would (D-720).

Tests do not run the dispatcher, so a save that queues a live apply leaves its run pending.
`drain_live_apply` walks every open run in the scope to the end by calling the worker's own
job, so a test asserts what the engine holds after the seam has done its work.
"""

from __future__ import annotations

import uuid
from uuid import UUID

from apps.api.agents import lifecycle, prompts
from apps.api.agents.service import publish_agent
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers.live_apply import apply_live_settings
from sqlalchemy import text
from tests.conftest import accept_agreements, create_org_with_receptionist


async def drain_live_apply(tenant_id: UUID | None = None, *, max_jobs: int = 50) -> list[str]:
    """Walk the open runs for `tenant_id` (or the platform's when None). Returns outcomes."""
    outcomes: list[str] = []
    if tenant_id is not None:
        # A platform run another test left pending absorbs this client's save. Walked as this
        # client's own, not as every account in the test database.
        async with untenanted_session() as session:
            await session.execute(
                text(
                    "UPDATE live_apply_runs SET scope = 'tenant', tenant_id = :tid "
                    "WHERE scope = 'platform' AND status = 'pending'"
                ),
                {"tid": tenant_id},
            )
    for _ in range(max_jobs):
        async with untenanted_session() as session:
            run_id = (
                await session.execute(
                    text(
                        "SELECT id FROM live_apply_runs WHERE status IN ('pending', 'running') "
                        "AND walked_at IS NULL AND (lease_until IS NULL OR lease_until < now()) "
                        "AND ((CAST(:tid AS uuid) IS NULL AND scope = 'platform') "
                        "OR tenant_id = CAST(:tid AS uuid)) ORDER BY created_at LIMIT 1"
                    ),
                    {"tid": tenant_id},
                )
            ).scalar()
        if run_id is None:
            break
        outcomes.append(await apply_live_settings({}, {"run_id": str(run_id)}))
    return outcomes


__all__ = ["drain_live_apply"]


async def client_with_owner() -> tuple[uuid.UUID, uuid.UUID, str]:
    """(tenant_id, seeded receptionist id, client owner bearer) for a fresh account."""
    created = await create_org_with_receptionist(
        name="Live Apply Clinic",
        slug=f"mp-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    # Every publish gate refuses an account that has not accepted them.
    await accept_agreements(uuid.UUID(str(created["id"])))
    tenant_id = uuid.UUID(str(created["id"]))
    agent_id = uuid.UUID(str(created["agent_id"]))
    user_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO users (id, email, created_at, updated_at) "
                "VALUES (:id, :email, now(), now())"
            ),
            {"id": user_id, "email": f"{user_id}@example.com"},
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role, created_at, updated_at) "
                "VALUES (:id, :tid, :uid, 'owner', now(), now())"
            ),
            {"id": uuid.uuid4(), "tid": tenant_id, "uid": user_id},
        )
    return tenant_id, agent_id, f"dev:client:{user_id}"


async def published_agent(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> str:
    """A genuinely LIVE agent: a script, then a real publish through the engine adapter.

    What the ENGINE holds is under test, so an agent only marked live would prove nothing.
    """
    async with tenant_session(tenant_id) as session:
        await prompts.write_prompt_version(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            body="Greet the caller in Telugu and take their appointment details.",
            notes=None,
            created_by=None,
        )
        return await publish_agent(session, tenant_id=tenant_id, agent_id=agent_id)


async def second_agent(tenant_id: uuid.UUID) -> uuid.UUID:
    """A draft agent beside the seeded one."""
    async with tenant_session(tenant_id) as session:
        return await lifecycle.create_agent(
            session,
            tenant_id=tenant_id,
            name="Overflow desk",
            direction="inbound",
            language_primary="te-IN",
            max_call_duration_s=None,
        )
