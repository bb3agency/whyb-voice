"""A call is read against the script it followed, not one saved after it or one the checks kept off
calls: its page says which steps were done, and Pip repairs what it finds from that reading."""

from __future__ import annotations

from uuid import UUID

import pytest
from apps.api.campaigns import workspace
from apps.api.crm.step_progress import holder_script
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.agent_lifecycle_test import _fresh_engine
from tests.call_holder_of_test_calls_2026_11_25_test import _call
from tests.campaign_engine_agents_test import _campaign, _publish
from tests.campaign_engine_agents_test import _live_agent as _calling_agent
from tests.inbound_lines_test import _call as _request
from tests.inbound_lines_test import _live_agent
from tests.refused_script_stays_off_calls_test import NAME, REFUSED, SOUND, _save
from whyb_shared.call_script import CallScript, ConversationStage

pytestmark = pytest.mark.rls


def _with_steps(script: CallScript, *names: str) -> CallScript:
    stages = [
        ConversationStage(
            id=name.lower(), name=name, instruction=f"Do what the {name.lower()} step is for."
        )
        for name in names
    ]
    return script.model_copy(update={"stages": stages})


LIVE = _with_steps(SOUND, "Need", "Close")
#: As `REFUSED`: a line the checks keep off calls.
KEPT_OFF = _with_steps(REFUSED, "Budget", "Address", "Close")
CORRECTED = _with_steps(SOUND, "Area", "Close")


async def _steps(tenant_id: UUID, call_id: UUID) -> list[str]:
    async with tenant_session(tenant_id) as session:
        script = await holder_script(session, call_id)
    return [] if script is None else [stage.name for stage in script.stages]


async def _went_live_an_hour_ago(tenant_id: UUID) -> None:
    """The live script and its version, so a call of five minutes ago came after it."""
    async with tenant_session(tenant_id) as session:
        for statement in (
            "UPDATE script_versions SET created_at = created_at - interval '1 hour'",
            "UPDATE inbound_lines SET published_at = published_at - interval '1 hour'",
            "UPDATE campaigns SET engine_agent_at = engine_agent_at - interval '1 hour'",
        ):
            await session.execute(text(statement))


async def _saved_before_the_call(tenant_id: UUID) -> None:
    """The newest version, saved ten minutes ago."""
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "UPDATE script_versions SET created_at = now() - interval '10 minutes' "
                "WHERE id = (SELECT id FROM script_versions ORDER BY created_at DESC LIMIT 1)"
            )
        )


async def test_a_line_whose_newest_script_was_refused_is_read_on_the_one_callers_heard() -> None:
    _fresh_engine()
    tenant_id, agent_id, token = await _live_agent()
    code, made = await _request(token, "POST", "", json={"agent_id": str(agent_id)})
    assert code == 201, made
    line_id = UUID(made["id"])
    code, live = await _save(token, line_id, LIVE, made["version"])
    assert (code, live["live"]) == (200, True), live
    await _went_live_an_hour_ago(tenant_id)
    code, refused = await _save(token, line_id, KEPT_OFF, live["version"])
    assert code == 422, refused
    await _saved_before_the_call(tenant_id)
    call_id, _started = await _call(tenant_id, agent_id, line_id=line_id)
    assert await _steps(tenant_id, call_id) == ["Need", "Close"]


async def test_a_campaigns_call_keeps_its_script_when_the_owner_saves_another() -> None:
    _fresh_engine()
    tenant_id, agent_id = await _calling_agent()
    campaign_id = await _campaign(tenant_id, agent_id, script=None, status="running")

    async def save(script: CallScript) -> None:
        async with tenant_session(tenant_id) as session:
            await workspace.save_script(session, campaign_id, script, author="owner")

    await save(LIVE)
    await _publish(tenant_id, campaign_id)
    await _went_live_an_hour_ago(tenant_id)
    call_id, _started = await _call(tenant_id, agent_id, campaign_id=campaign_id)
    await save(CORRECTED)
    assert await _steps(tenant_id, call_id) == ["Need", "Close"]
    # Refused while the calls went on, and the campaign ended before its last call was read.
    await save(KEPT_OFF)
    await _saved_before_the_call(tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(text("DELETE FROM script_versions WHERE script::text LIKE '%Area%'"))
    assert await _steps(tenant_id, call_id) == ["Need", "Close"]
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET status = 'completed' WHERE id = :c"), {"c": campaign_id}
        )
    assert await _steps(tenant_id, call_id) == ["Need", "Close"]


assert NAME in LIVE.opening_line
