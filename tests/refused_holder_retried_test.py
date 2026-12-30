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
from apps.api.agents import lifecycle, prompts, publishing, script_builder
from apps.api.agents import service as agents_service
from apps.api.agents.live_apply import held_back
from apps.api.agents.t0 import recompile_t0
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine import get_engine
from apps.api.teach import pinned
from apps.workers import live_apply as worker
from sqlalchemy import text
from tests.agent_lifecycle_test import _fresh_engine
from tests.call_handling_test import _runs
from tests.call_notices_holders_test import _line
from tests.inbound_lines_test import _call, _live_agent
from tests.live_apply_support import drain_live_apply
from tests.live_apply_test import _published, _tenant
from tests.numbers_support import admin_headers, http
from tests.refused_script_stays_off_calls_test import CORRECTED, SOUND, _save
from whyb_shared.call_script import CallScript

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


async def _switch_on(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> bool:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET status = 'paused' WHERE id = :a"), {"a": agent_id}
        )
    async with tenant_session(tenant_id) as session:
        done = await lifecycle.activate_agent(session, tenant_id=tenant_id, agent_id=agent_id)
    return done.engine_synced


async def _opening(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> bool:
    async with tenant_session(tenant_id) as session:
        await script_builder.save_agent_script(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            script=CallScript(schema_version=2, opening_line="Hello, the shop here."),
            notes=None,
            created_by=None,
        )
        await session.execute(
            text("UPDATE agents SET live_prompt_id = system_prompt_id WHERE id = :a"),
            {"a": agent_id},
        )
        done = await script_builder.replace_opening_line(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            opening_line="Hello, this is the shop. How can I help?",
            created_by=None,
        )
    return done.engine_synced


async def _pinned(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await pinned.add_pinned(
            session,
            tenant_id=tenant_id,
            question="Do you deliver?",
            answer="Yes, within five kilometres.",
            origin="quick_fact",
            created_by=None,
        )
        assert await pinned.recompile_agent(session, tenant_id=tenant_id, agent_id=agent_id)


async def _profile(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET name = 'The Corner Shop' WHERE id = :t"),
            {"t": tenant_id},
        )
        await recompile_t0(session, tenant_id=tenant_id, agent_id=agent_id, facts_changed=True)


async def _console_publish(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> bool:
    async with http() as client:
        published = await client.post(
            f"/v1/admin/tenants/{tenant_id}/agents/{agent_id}/publish",
            headers=await admin_headers(),
        )
    assert published.status_code == 200, published.text
    return bool(published.json()["engine_synced"])


async def _silenced(tenant_id: uuid.UUID, agent_id: uuid.UUID, reason: str) -> None:
    async with tenant_session(tenant_id) as session:
        await agents_service._stamp_inbound_silence(session, agent_id=agent_id, reason=reason)


async def _topped_up(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> None:
    await _silenced(tenant_id, agent_id, agents_service.INBOUND_SILENCE_CREDITS)
    async with tenant_session(tenant_id) as session:
        done = await agents_service.reconcile_inbound_answering(
            session, get_engine(), tenant_id=tenant_id, exhausted=False
        )
    assert done.restored == 1


async def _line_given_back(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> None:
    await _silenced(tenant_id, agent_id, agents_service.INBOUND_SILENCE_HEALER)
    async with tenant_session(tenant_id) as session:
        assert await agents_service.lift_healer_silence(
            session, tenant_id=tenant_id, agent_id=agent_id
        )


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


@pytest.mark.parametrize(
    "save",
    [
        _cap,
        _screen,
        _memory,
        _apply,
        _rename,
        _rollback,
        _switch_on,
        _opening,
        _pinned,
        _profile,
        _console_publish,
        _topped_up,
        _line_given_back,
    ],
)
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


@pytest.mark.parametrize("put_right_by", ["the line", "its agent"])
async def test_a_line_that_refused_is_still_told_after_another_line_goes_live(
    monkeypatch: pytest.MonkeyPatch, put_right_by: str
) -> None:
    """The other line's own save says nothing about the callers of the one that refused."""
    _fresh_engine()
    tenant_id, agent_id, token = await _live_agent()
    versions: dict[uuid.UUID, int] = {}
    for _ in range(2):
        code, made = await _call(token, "POST", "", json={"agent_id": str(agent_id)})
        assert code == 201, made
        code, line = await _save(token, uuid.UUID(made["id"]), SOUND, made["version"])
        assert (code, line["live"]) == (200, True), line
        versions[uuid.UUID(made["id"])] = line["version"]
    refusing, other = versions
    publish = agents_service.publish_line
    refused = {refusing}

    async def publish_line(session: Any, *, tenant_id: uuid.UUID, line_id: uuid.UUID) -> str:
        if line_id in refused:
            raise ProblemError.business_rule("engine_opening_required", "No opening line.")
        return await publish(session, tenant_id=tenant_id, line_id=line_id)

    async def told() -> bool:
        async with http() as client:
            page = await client.get(
                f"/v1/agents/{agent_id}/pending", headers={"authorization": f"Bearer {token}"}
            )
        assert page.status_code == 200, page.text
        return page.json()["held_back"] is not None

    monkeypatch.setattr(agents_service, "publish_line", publish_line)
    monkeypatch.setattr(agents_service, "alert", lambda *_a, **_kw: None)
    monkeypatch.setattr(worker, "alert", lambda *_a, **_kw: None)
    assert await _cap(tenant_id, agent_id) is False
    await drain_live_apply(tenant_id)
    assert await told()

    code, saved = await _save(token, other, CORRECTED, versions[other])
    assert (code, saved["awaits_put_live"]) == (200, False), saved
    assert await told()

    refused.clear()
    if put_right_by == "the line":
        code, saved = await _save(token, refusing, CORRECTED, versions[refusing])
        assert (code, saved["awaits_put_live"]) == (200, False), saved
    else:
        assert await _cap(tenant_id, agent_id) is True
    assert not await told()
