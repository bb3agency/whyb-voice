"""A script the checks refused to put on calls ("some lines would go wrong on every call") is kept
for its owner to correct, and nothing else puts it on calls meanwhile: not a new voice, a saved
setting, a deploy, nor the owner's own test call. Callers go on hearing the last script that went
live, and what else changed reaches them with it."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import script_gate
from apps.api.agents import service as agents_service
from apps.api.agents.lifecycle import create_agent, update_agent
from apps.api.agents.live_apply import converge_agent
from apps.api.agents.script_on_calls import kept_on_calls
from apps.api.campaigns import controls, script_history, workspace
from apps.api.campaigns.engine_agent import campaign_test_dial, hold_for_direct_call
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.api.engine.fake import FakeEngine
from apps.api.inbound import lines
from apps.api.inbound.publish import line_test_dial
from sqlalchemy import text
from tests.agent_lifecycle_test import _fresh_engine
from tests.campaign_engine_agents_test import _campaign, _publish
from tests.campaign_engine_agents_test import _live_agent as _calling_agent
from tests.inbound_lines_test import _call, _live_agent, _second_live_agent
from whyb_shared.call_script import CallScript, opening_line_of

pytestmark = pytest.mark.rls

#: The agent's name, and its new one or the other agent's (`_second_live_agent`).
NAME, NAMED = "Asha", "Ravi"

SOUND = CallScript(
    schema_version=2,
    opening_line="Namaste, this is Asha from Lifecycle Clinic. How can I help you?",
    goal="Answer what callers ask about the clinic.",
)
#: Brackets are read out, so they stop a script going live.
REFUSED = SOUND.model_copy(
    update={
        "goal": "Answer what callers ask about the clinic and its new timings.",
        "opening_line": "Namaste, this is Asha [from the clinic]. How can I help you?",
    }
)
CORRECTED = REFUSED.model_copy(update={"opening_line": SOUND.opening_line})


def _named(script: CallScript, name: str) -> CallScript:
    line = script.opening_line.replace(NAME, name)
    return script.model_copy(update={"opening_line": line})


async def _save(token: str, line_id: UUID, script: CallScript, version: int) -> tuple[int, Any]:
    body = {"script": script.model_dump(mode="json"), "expected_version": version}
    return await _call(token, "PUT", f"/{line_id}/script", json=body)


async def _refused_on_a_live_line() -> tuple[UUID, UUID, UUID, str, str]:
    tenant_id, agent_id, token = await _live_agent()
    async with tenant_session(tenant_id) as session:
        await update_agent(session, tenant_id=tenant_id, agent_id=agent_id, name=NAME)
    code, made = await _call(token, "POST", "", json={"agent_id": str(agent_id)})
    assert code == 201, made
    line_id = UUID(made["id"])
    code, live = await _save(token, line_id, SOUND, made["version"])
    assert (code, live["live"], live["awaits_put_live"]) == (200, True, False), live
    code, refused = await _save(token, line_id, REFUSED, live["version"])
    assert code == 422 and refused["type"].endswith("/script_needs_fix"), refused
    async with tenant_session(tenant_id) as session:
        ref = str((await lines.read_line(session, line_id)).engine_agent_ref)
    return tenant_id, agent_id, line_id, token, ref


async def _heard(engine: FakeEngine, ref: str) -> tuple[bool, bool]:
    said = f"{_greeting(engine, ref)}\n{(await engine.get_agent(ref)).system_prompt}"
    return "[from the clinic]" in said, "new timings" in said


def _greeting(engine: FakeEngine, ref: str) -> str:
    return opening_line_of(engine._agents[ref].system_prompt)


@pytest.mark.parametrize("by", ["a deploy", "a new name", "a test call"])
async def test_nothing_else_puts_a_refused_script_on_a_live_line(by: str) -> None:
    engine = _fresh_engine()
    tenant_id, agent_id, line_id, token, ref = await _refused_on_a_live_line()
    if by == "a deploy":
        assert (await converge_agent(tenant_id=tenant_id, agent_id=agent_id))[0] == "applied"
    elif by == "a new name":
        async with tenant_session(tenant_id) as session:
            await update_agent(session, tenant_id=tenant_id, agent_id=agent_id, name=NAMED)
    else:
        await line_test_dial(tenant_id=tenant_id, line_id=line_id)
    assert await _heard(engine, ref) == (False, False)
    said = NAMED if by == "a new name" else NAME
    assert f"this is {said}" in _greeting(engine, ref), "the script callers hear follows"
    code, line = await _call(token, "GET", f"/{line_id}")
    assert (code, line["awaits_put_live"]) == (200, True), "it still says so"
    # Corrected, it goes live as any script does.
    code, line = await _save(token, line_id, _named(CORRECTED, said), line["version"])
    assert (code, line["awaits_put_live"]) == (200, False), line
    assert await _heard(engine, ref) == (False, True)


async def test_a_line_moved_to_another_agent_says_the_live_script_in_its_name() -> None:
    engine = _fresh_engine()
    tenant_id, _agent, line_id, token, ref = await _refused_on_a_live_line()
    second = await _second_live_agent(tenant_id, token)
    code, moved = await _call(token, "PATCH", f"/{line_id}", json={"agent_id": str(second)})
    assert (code, moved["awaits_put_live"]) == (200, True), moved
    assert await _heard(engine, ref) == (False, False)
    assert f"this is {moved['agent_name']}" in _greeting(engine, ref)


async def test_a_running_campaign_goes_on_with_the_script_it_started_with() -> None:
    engine = _fresh_engine()
    tenant_id, agent_id = await _calling_agent()
    campaign_id = await _campaign(tenant_id, agent_id, script=None, status="running")

    async def save(script: CallScript) -> None:
        async with tenant_session(tenant_id) as session:
            await workspace.save_script(session, campaign_id, script, author="owner")

    await save(SOUND)
    ref = await _publish(tenant_id, campaign_id)
    await save(REFUSED)
    async with tenant_session(tenant_id) as session:
        with pytest.raises(ProblemError) as refused:
            await script_gate.refuse_if_blocked(session, "campaign", campaign_id)
    assert refused.value.code == script_gate.SCRIPT_NEEDS_FIX
    await converge_agent(tenant_id=tenant_id, agent_id=agent_id)
    assert await _heard(engine, ref) == (False, False)
    await campaign_test_dial(tenant_id=tenant_id, campaign_id=campaign_id)
    assert await _heard(engine, ref) == (False, False)
    async with tenant_session(tenant_id) as session:
        said = await agents_service.campaign_agent_row(
            session, tenant_id=tenant_id, campaign_id=campaign_id
        )
    assert "[from the clinic]" not in str(said["structured_script"]), "nor does its next dial"
    await save(CORRECTED)
    await converge_agent(tenant_id=tenant_id, agent_id=agent_id)
    assert await _heard(engine, ref) == (False, True)


async def test_the_script_on_calls_outlasts_any_number_of_refused_saves() -> None:
    """The history is bounded, and the version callers hear is not one it may let go of."""
    tenant_id, agent_id = await _calling_agent()
    campaign_id = await _campaign(tenant_id, agent_id, script=None, status="running")
    async with tenant_session(tenant_id) as session:
        await workspace.save_script(session, campaign_id, SOUND, author="owner")
    await _publish(tenant_id, campaign_id)
    async with tenant_session(tenant_id) as session:
        for n in range(script_history.KEEP + 1):
            refused = REFUSED.model_copy(update={"goal": f"{REFUSED.goal} Round {n}."})
            await workspace.save_script(session, campaign_id, refused, author="owner")
        kept = await kept_on_calls(session, "campaign", campaign_id)
    assert kept is not None and kept.opening_line == SOUND.opening_line


async def test_a_campaign_that_ended_calls_back_with_the_last_script_that_passed() -> None:
    """Its engine agent was given back, so it is lent one for the call back it owes."""
    engine = _fresh_engine()
    tenant_id, agent_id = await _calling_agent()
    campaign_id = await _campaign(tenant_id, agent_id, script=None, status="running")
    for script in (SOUND, REFUSED):
        async with tenant_session(tenant_id) as session:
            await workspace.save_script(session, campaign_id, script, author="owner")
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE campaigns SET status = 'completed' WHERE id = :c"), {"c": campaign_id}
        )
    ref = await hold_for_direct_call(tenant_id=tenant_id, campaign_id=campaign_id)
    assert await _heard(engine, ref) == (False, False)
    assert f"this is {NAME}" in _greeting(engine, ref)
    async with tenant_session(tenant_id) as session:
        said = await agents_service.campaign_agent_row(
            session, tenant_id=tenant_id, campaign_id=campaign_id
        )
        lent = await session.scalar(
            text("SELECT engine_agent_at > now() - interval '1 minute' FROM campaigns")
        )
    assert "[from the clinic]" not in str(said["structured_script"])
    assert lent, "nothing gives it back before its call is placed"


async def test_a_script_no_check_refuses_goes_on_calls_with_whatever_is_put_live_next() -> None:
    """Its own put-live may have failed for another reason: a platform that did not answer."""
    engine = _fresh_engine()
    tenant_id, agent_id, token = await _live_agent()
    code, made = await _call(token, "POST", "", json={"agent_id": str(agent_id)})
    line_id = UUID(made["id"])
    code, live = await _save(token, line_id, SOUND, made["version"])
    assert code == 200, live
    async with tenant_session(tenant_id) as session:
        await lines.save_script(session, line_id, CORRECTED, author="owner")
        ref = str((await lines.read_line(session, line_id)).engine_agent_ref)
    await converge_agent(tenant_id=tenant_id, agent_id=agent_id)
    assert await _heard(engine, ref) == (False, True)
    async with tenant_session(tenant_id) as session:
        assert not (await lines.read_line(session, line_id)).awaits_put_live


async def test_a_campaign_whose_move_was_refused_says_its_own_agents_name_again() -> None:
    engine = _fresh_engine()
    tenant_id, agent_id = await _calling_agent()
    async with tenant_session(tenant_id) as session:
        second = await create_agent(
            session, tenant_id=tenant_id, name=NAMED, direction="both", language_primary="te-IN"
        )
        await update_agent(session, tenant_id=tenant_id, agent_id=agent_id, name=NAME)
    campaign_id = await _campaign(tenant_id, agent_id, script=None, status="running")
    async with tenant_session(tenant_id) as session:
        await workspace.save_script(session, campaign_id, SOUND, author="owner")
    ref = await _publish(tenant_id, campaign_id)

    async def kept() -> str:
        async with tenant_session(tenant_id) as session:
            script = await kept_on_calls(session, "campaign", campaign_id)
        assert script is not None
        return script.opening_line

    async with tenant_session(tenant_id) as session:
        await workspace.save_script(session, campaign_id, REFUSED, author="owner")
    assert f"this is {NAME}" in await kept()
    async with tenant_session(tenant_id) as session:
        await controls.update_draft(
            session, campaign_id=campaign_id, changes={"agent_id": second}, made_by=None
        )
    assert f"this is {NAMED}" in await kept()
    async with tenant_session(tenant_id) as session:
        await controls.script_on_calls_goes_back(
            session,
            campaign_id=campaign_id,
            refused_agent=second,
            agent_id=agent_id,
            reason="Kept.",
        )
    assert f"this is {NAME}" in await kept()
    assert f"this is {NAME}" in _greeting(engine, ref)
