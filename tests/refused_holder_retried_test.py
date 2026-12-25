"""A change to an agent that one of its inbound lines did not take is not called done.

The platform refusing one line does not fail the agent's save, so its callers go on hearing
the previous settings. The save says so (`engine_synced`) and queues that agent's live apply,
whose retries put the change on or leave it as held back where the owner reads it.
"""

from __future__ import annotations

import uuid
from collections.abc import Awaitable, Callable
from typing import Any

import pytest
from apps.api.agents import lifecycle, prompts, publishing
from apps.api.agents import service as agents_service
from apps.api.agents.live_apply import held_back
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session, untenanted_session
from apps.workers import live_apply as worker
from sqlalchemy import text
from tests.call_handling_test import _runs
from tests.call_notices_holders_test import _line
from tests.live_apply_support import drain_live_apply
from tests.live_apply_test import _published, _tenant

pytestmark = pytest.mark.anyio

Save = Callable[[uuid.UUID, uuid.UUID], Awaitable[bool | None]]


async def _cap(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> bool:
    saved = await publishing.set_call_cap(
        tenant_id=tenant_id, agent_id=agent_id, max_call_duration_s=300
    )
    return saved.engine_synced


async def _screen(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> bool:
    saved = await publishing.set_caller_has_screen(
        tenant_id=tenant_id, agent_id=agent_id, enabled=True
    )
    return saved.engine_synced


async def _memory(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> bool:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET caller_memory_enabled = true WHERE id = :a"), {"a": agent_id}
        )
    saved = await publishing.set_caller_memory(
        tenant_id=tenant_id, agent_id=agent_id, enabled=False, attested_by=None
    )
    return saved.engine_synced


async def _apply(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> bool:
    async with tenant_session(tenant_id) as session:
        await prompts.write_prompt_version(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            body="You answer calls for the shop and help each caller.",
            notes=None,
            created_by=None,
        )
    return (await publishing.apply_to_live(tenant_id=tenant_id, agent_id=agent_id)).engine_synced


async def _rename(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await lifecycle.update_agent(session, tenant_id=tenant_id, agent_id=agent_id, name="Asha")


async def _rollback(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await prompts.rollback_prompt(session, tenant_id=tenant_id, agent_id=agent_id, version=1)


async def _switch_on(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET status = 'paused' WHERE id = :a"), {"a": agent_id}
        )
    async with tenant_session(tenant_id) as session:
        await lifecycle.activate_agent(session, tenant_id=tenant_id, agent_id=agent_id)


async def _agent_with_line(monkeypatch: pytest.MonkeyPatch, *, refuse: bool) -> Any:
    tenant_id, agent_id, _bearer = await _tenant()
    await _published(tenant_id, agent_id)
    line_id = await _line(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE inbound_lines SET engine_agent_ref = 'ref-' || id::text, "
                "published_at = now() WHERE id = :l"
            ),
            {"l": line_id},
        )

    async def publish_line(_session: Any, *, tenant_id: uuid.UUID, line_id: uuid.UUID) -> str:
        if refuse:
            raise ProblemError.business_rule("engine_opening_required", "No opening line.")
        return f"ref-{line_id}"

    monkeypatch.setattr(agents_service, "publish_line", publish_line)
    monkeypatch.setattr(agents_service, "alert", lambda *_a, **_kw: None)
    monkeypatch.setattr(worker, "alert", lambda *_a, **_kw: None)
    return tenant_id, agent_id


@pytest.mark.parametrize("save", [_cap, _screen, _memory, _apply, _rename, _rollback, _switch_on])
async def test_a_change_one_line_refused_is_owed_to_it_and_never_reported_as_on_calls(
    monkeypatch: pytest.MonkeyPatch, save: Save
) -> None:
    tenant_id, agent_id = await _agent_with_line(monkeypatch, refuse=True)
    synced = await save(tenant_id, agent_id)
    assert synced in (None, False)
    owed = [run for run in await _runs(tenant_id) if "holder_refused" in run[2]]
    assert [(scope, agent) for scope, agent, _reasons in owed] == [("agent", agent_id)]

    # Still refused when it is tried again: the owner's page says the update is held back.
    await drain_live_apply(tenant_id)
    async with untenanted_session() as session:
        held = await held_back(session, agent_id=agent_id, since=None)
    assert held is not None and held.code == "engine_opening_required"


async def test_a_change_every_line_took_owes_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, agent_id = await _agent_with_line(monkeypatch, refuse=False)
    assert await _cap(tenant_id, agent_id) is True
    assert [run for run in await _runs(tenant_id) if "holder_refused" in run[2]] == []
