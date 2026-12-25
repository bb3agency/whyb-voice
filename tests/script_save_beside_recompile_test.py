"""A script saved while the platform rewrites the same agent's facts survives whole.

Reading an agent beside the prompt version it points at, under a lock on the agent, answers
with no version at all when the wait was for a save that moved the pointer: Postgres re-reads
the locked row and not the one joined to it. The recompile then took the agent for one with no
script and wrote a new one holding the business's name alone."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Awaitable, Callable

import pytest
from apps.api.agents import prompts, script_builder
from apps.api.agents.service import _load_agent
from apps.api.agents.t0 import recompile_t0
from apps.api.db.session import tenant_session
from apps.api.teach.pinned import recompile_agent
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.conftest import create_org_with_receptionist
from whyb_shared.call_script import SCRIPT_SCHEMA_VERSION, CallScript

pytestmark = [pytest.mark.rls]

SAVED = "Take the order, then read it back."
Rewrite = Callable[[AsyncSession, uuid.UUID, uuid.UUID], Awaitable[object]]


async def _agent() -> tuple[uuid.UUID, uuid.UUID]:
    created = await create_org_with_receptionist(
        name="Raghava Organics",
        slug=f"sb-{uuid.uuid4().hex[:8]}",
        vertical_template="retail",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id, agent_id = created["id"], created["agent_id"]
    async with tenant_session(tenant_id) as session:
        await _save(session, tenant_id, agent_id, "Take the order.")
    return tenant_id, agent_id


async def _save(
    session: AsyncSession, tenant_id: uuid.UUID, agent_id: uuid.UUID, goal: str
) -> None:
    await script_builder.save_agent_script(
        session,
        tenant_id=tenant_id,
        agent_id=agent_id,
        script=CallScript(schema_version=SCRIPT_SCHEMA_VERSION, opening_line="Hello.", goal=goal),
        notes=None,
        created_by=None,
    )


async def _facts(session: AsyncSession, tenant_id: uuid.UUID, agent_id: uuid.UUID) -> object:
    return await recompile_t0(session, tenant_id=tenant_id, agent_id=agent_id)


async def _pinned(session: AsyncSession, tenant_id: uuid.UUID, agent_id: uuid.UUID) -> object:
    return await recompile_agent(session, tenant_id=tenant_id, agent_id=agent_id)


async def _opening(session: AsyncSession, tenant_id: uuid.UUID, agent_id: uuid.UUID) -> object:
    return await script_builder.replace_opening_line(
        session,
        tenant_id=tenant_id,
        agent_id=agent_id,
        opening_line="Namaskaram.",
        created_by=None,
    )


async def _publish_read(session: AsyncSession, tenant_id: uuid.UUID, agent_id: uuid.UUID) -> object:
    agent = await _load_agent(session, tenant_id, agent_id, for_update=True)
    assert SAVED in str(agent["prompt"])
    return agent


@pytest.mark.parametrize("rewrite", [_facts, _pinned, _opening, _publish_read])
async def test_a_script_saved_meanwhile_is_kept_whole(rewrite: Rewrite) -> None:
    tenant_id, agent_id = await _agent()

    async def beside() -> None:
        async with tenant_session(tenant_id) as session:
            await rewrite(session, tenant_id, agent_id)

    async with tenant_session(tenant_id) as session:
        await _save(session, tenant_id, agent_id, SAVED)
        waiting = asyncio.create_task(beside())
        await asyncio.sleep(0.5)
        assert not waiting.done()
    await waiting

    async with tenant_session(tenant_id) as session:
        body = (
            await session.execute(
                text(
                    "SELECT pv.body FROM agents a JOIN prompt_versions pv "
                    "ON pv.id = a.system_prompt_id WHERE a.id = :a"
                ),
                {"a": agent_id},
            )
        ).scalar_one()
        assert SAVED in body
        loaded = await script_builder.load_agent_script(session, agent_id)
        assert loaded.script.goal == SAVED


async def test_the_admin_save_is_refused_only_for_a_real_change() -> None:
    """Two saves at once each become a version; neither is told the agent does not exist."""
    tenant_id, agent_id = await _agent()

    async def second() -> int:
        async with tenant_session(tenant_id) as session:
            return await prompts.write_prompt_version(
                session,
                tenant_id=tenant_id,
                agent_id=agent_id,
                body="You answer calls for the shop.",
                notes=None,
                created_by=None,
            )

    async with tenant_session(tenant_id) as session:
        await _save(session, tenant_id, agent_id, SAVED)
        waiting = asyncio.create_task(second())
        await asyncio.sleep(0.5)
    assert await waiting == 3
