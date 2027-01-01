"""An agent's own script follows the compiler (D-1165). A line's and a campaign's are compiled at
every publish; the agent's own was sent as it was compiled when it was saved."""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from apps.api.agents import live_apply, script_builder
from apps.api.agents.service import publish_agent
from apps.api.db.session import tenant_session
from apps.api.engine import get_engine
from sqlalchemy import text
from tests.live_apply_support import client_with_owner
from whyb_shared.call_script import (
    CallScript,
    ConversationStage,
    FaqEntry,
    StepOutcome,
    compile_call_script,
)

OLD = "Go on only when: The caller says what they need."
NEW = "Settled when: The caller says what they need."


def _script(**more: Any) -> CallScript:
    return CallScript(
        schema_version=2,
        goal="They are helped.",
        stages=[
            ConversationStage(id="ask", name="Ask", instruction="Ask what they need.", step=1),
            ConversationStage(id="close", name="Close", instruction="Thank them.", step=2),
        ],
        step_outcomes=[StepOutcome(step=1, outcome="The caller says what they need.")],
        **more,
    )


async def _live_on_the_old_wording(monkeypatch: pytest.MonkeyPatch) -> tuple[uuid.UUID, uuid.UUID]:
    """An agent saved and published by the release before this one."""
    tenant_id, agent_id, _bearer = await client_with_owner()

    def older(script: CallScript, **kwargs: Any) -> str:
        return compile_call_script(script, **kwargs).replace(NEW, OLD)

    with monkeypatch.context() as before:
        before.setattr(script_builder, "compile_call_script", older)
        await _save(tenant_id, agent_id, _script(), expected=None)
    async with tenant_session(tenant_id) as session:
        await publish_agent(session, tenant_id=tenant_id, agent_id=agent_id)
    assert OLD in await _on_calls(tenant_id, agent_id)
    return tenant_id, agent_id


async def _save(
    tenant_id: uuid.UUID, agent_id: uuid.UUID, script: CallScript, *, expected: int | None
) -> int:
    async with tenant_session(tenant_id) as session:
        saved = await script_builder.save_agent_script(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            script=script,
            notes=None,
            created_by=None,
            expected_version=expected,
            check_version=False,
        )
    return saved.version


async def _on_calls(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> str:
    async with tenant_session(tenant_id) as session:
        ref = (
            await session.execute(
                text("SELECT engine_agent_ref FROM agents WHERE id = :a"), {"a": agent_id}
            )
        ).scalar_one()
    return (await get_engine().get_agent(str(ref))).system_prompt or ""


async def _versions(tenant_id: uuid.UUID, agent_id: uuid.UUID) -> int:
    async with tenant_session(tenant_id) as session:
        return int(
            (
                await session.execute(
                    text("SELECT count(*) FROM prompt_versions WHERE agent_id = :a"),
                    {"a": agent_id},
                )
            ).scalar_one()
        )


async def test_a_platform_run_brings_the_agents_own_script_onto_this_build(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _live_on_the_old_wording(monkeypatch)
    before = await _versions(tenant_id, agent_id)
    outcome, _name = await live_apply.converge_agent(tenant_id=tenant_id, agent_id=agent_id)
    assert outcome == "applied"
    held = await _on_calls(tenant_id, agent_id)
    assert NEW in held and OLD not in held
    assert await _versions(tenant_id, agent_id) == before + 1
    # Nothing changed since, so the next run writes nothing.
    await live_apply.converge_agent(tenant_id=tenant_id, agent_id=agent_id)
    assert await _versions(tenant_id, agent_id) == before + 1


async def test_an_edit_the_owner_has_waiting_is_not_touched(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id = await _live_on_the_old_wording(monkeypatch)
    await _save(tenant_id, agent_id, _script(ending="Say bye."), expected=None)
    before = await _versions(tenant_id, agent_id)
    await live_apply.converge_agent(tenant_id=tenant_id, agent_id=agent_id)
    assert await _versions(tenant_id, agent_id) == before
    held = await _on_calls(tenant_id, agent_id)
    assert OLD in held and "Say bye." not in held


async def test_a_script_still_holding_its_own_facts_keeps_them() -> None:
    """Only a save moves them to the business's facts; a recompile would drop them."""
    tenant_id, agent_id, _bearer = await client_with_owner()
    script = _script(faqs=[FaqEntry(question="Open on Sunday?", answer="No.")])
    body = compile_call_script(script).replace(NEW, OLD)
    from apps.api.agents import prompts

    async with tenant_session(tenant_id) as session:
        await prompts.write_prompt_version(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            body=body,
            notes=None,
            created_by=None,
            structured_script=script.model_dump(mode="json"),
        )
        await publish_agent(session, tenant_id=tenant_id, agent_id=agent_id)
        assert (
            await script_builder.recompile_own_script(
                session, tenant_id=tenant_id, agent_id=agent_id
            )
            is None
        )
    assert "Open on Sunday?" in await _on_calls(tenant_id, agent_id)
