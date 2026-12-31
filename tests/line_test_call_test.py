"""An inbound line's test call (Phase 3b): the owner hears a line, draft or live, on its own
engine agent, through every gate a test call has.

1. A draft line with no number, in the voice of an agent never published, rings the owner
   from the shared trial line through the line's own test holder, and stays a draft.
2. The call carries the line, is listed under the line's Test call, and not as a call taken.
3. A refused gate is an answer and readies nothing; a line with no script is refused by
   name with the key freed.

The engine is the test deployment's fake, its dials from the shared number recorded by
`trial_call_placement_test`'s `line` fixture.
"""

from __future__ import annotations

import uuid
from uuid import UUID

import pytest
from apps.api.agents import script_gate, trial_calls
from apps.api.campaigns import played_message, workspace
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.db.session import tenant_session
from apps.api.inbound import lines
from apps.api.inbound import routes as inbound_routes
from sqlalchemy import text
from tests.campaign_engine_agents_test import _campaign, _publish
from tests.trial_call_placement_test import Line, _account, line  # noqa: F401
from whyb_shared.call_script import CallScript

pytestmark = [pytest.mark.rls]

SCRIPT = CallScript(opening_line="Namaste, Trial Tea House. How can I help you today?")


async def _draft_line(tenant_id: UUID, agent_id: UUID, *, script: bool = True) -> UUID:
    async with tenant_session(tenant_id) as session:
        line_id = await lines.create_line(
            session, tenant_id=tenant_id, agent_id=agent_id, name="Front desk", created_by=None
        )
        if script:
            await lines.save_script(session, line_id, SCRIPT, author="owner")
    return line_id


async def _ring(
    principal: Principal, agent_id: UUID, line_id: UUID, key: str
) -> trial_calls.TrialCallResult:
    assert principal.tenant_id is not None
    async with tenant_session(principal.tenant_id) as session:
        return await trial_calls.place_trial_call(
            session,
            principal=principal,
            agent_id=agent_id,
            number="98765 43210",
            idempotency_key=key,
            line_id=line_id,
        )


async def test_a_draft_line_with_no_number_is_heard_and_stays_a_draft(line: Line) -> None:  # noqa: F811
    tenant_id, agent_id, principal = await _account(line, direction="inbound")
    line_id = await _draft_line(tenant_id, agent_id)

    placed = await _ring(principal, agent_id, line_id, str(uuid.uuid4()))

    assert placed.status == "queued", placed
    async with tenant_session(tenant_id) as session:
        held = await lines.read_line(session, line_id)
        agent_ref = (
            await session.execute(
                text("SELECT engine_agent_ref FROM agents WHERE id = :a"), {"a": agent_id}
            )
        ).scalar_one()
        call = (
            await session.execute(
                text("SELECT inbound_line_id, trial_call FROM calls WHERE id = :c"),
                {"c": placed.call_id},
            )
        ).one()
        route = (
            await session.execute(
                text("SELECT inbound_line_id FROM engine_agent_routes WHERE engine_agent_ref = :r"),
                {"r": held.engine_agent_ref},
            )
        ).scalar_one()
    assert agent_ref is None, "the agent itself was never published"
    assert held.engine_agent_ref is not None and held.published_at is None and not held.live
    assert line.shared_dials == [held.engine_agent_ref], "rung through the line's own engine agent"
    assert (call.inbound_line_id, call.trial_call) == (line_id, True)
    assert route == line_id

    async with tenant_session(tenant_id) as session:
        listed = await inbound_routes.line_test_calls(line_id, session, principal)
        taken = await inbound_routes.line_calls(line_id, session, principal)
    assert [item.call_id for item in listed] == [placed.call_id]
    assert taken.calls == [], "a test call is not a call the line took"


async def test_a_refused_gate_readies_nothing(line: Line) -> None:  # noqa: F811
    tenant_id, agent_id, principal = await _account(line, direction="inbound", pledged=False)
    line_id = await _draft_line(tenant_id, agent_id)
    placed = await _ring(principal, agent_id, line_id, str(uuid.uuid4()))
    assert placed.status == "blocked" and placed.blocked_rule
    async with tenant_session(tenant_id) as session:
        held = await lines.read_line(session, line_id)
    assert held.engine_agent_ref is None and line.shared_dials == []


#: Brackets are read out, so they stop a script going live.
REFUSED = SCRIPT.model_copy(
    update={"opening_line": "Namaste [from the tea house]. How can I help?"}
)


async def test_a_line_whose_newest_script_was_refused_says_so_and_does_not_ring(
    line: Line,  # noqa: F811
) -> None:
    """FAILS IF: the owner's test call plays the script they replaced, and never says so."""
    tenant_id, agent_id, principal = await _account(line, direction="inbound")
    line_id = await _draft_line(tenant_id, agent_id)
    async with tenant_session(tenant_id) as session:
        # A draft rings its newest script, whatever the checks find in it.
        await lines.save_script(session, line_id, REFUSED, author="owner")
    assert (await _ring(principal, agent_id, line_id, str(uuid.uuid4()))).status == "queued"
    async with tenant_session(tenant_id) as session:
        await lines.save_script(session, line_id, SCRIPT, author="owner")
        await session.execute(text("UPDATE calls SET status = 'completed', ended_at = now()"))
        await session.execute(
            text("UPDATE inbound_lines SET published_at = clock_timestamp() WHERE id = :l"),
            {"l": line_id},
        )
    async with tenant_session(tenant_id) as session:
        await lines.save_script(session, line_id, REFUSED, author="owner")

    dialled = len(line.shared_dials)
    held = await _ring(principal, agent_id, line_id, str(uuid.uuid4()))
    assert (held.status, held.blocked_rule) == ("blocked", script_gate.SCRIPT_NEEDS_FIX)
    assert held.blocked_reason is not None
    assert held.blocked_reason.startswith(
        "Your newest script is not on calls yet. Fix this first: "
    )
    assert "opening" in held.blocked_reason.lower()
    assert len(line.shared_dials) == dialled, "nobody was rung"

    async with tenant_session(tenant_id) as session:
        await lines.save_script(
            session,
            line_id,
            SCRIPT.model_copy(update={"opening_line": "Namaste, Trial Tea House. Yes?"}),
            author="owner",
        )
    assert (await _ring(principal, agent_id, line_id, str(uuid.uuid4()))).status == "queued"


async def test_a_running_campaigns_test_call_says_so_too_unless_it_plays_a_message(
    line: Line,  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, agent_id, principal = await _account(line, direction="outbound")
    campaign_id = await _campaign(tenant_id, agent_id, script=None, status="running")
    async with tenant_session(tenant_id) as session:
        await workspace.save_script(session, campaign_id, SCRIPT, author="owner")
    await _publish(tenant_id, campaign_id)
    async with tenant_session(tenant_id) as session:
        await workspace.save_script(session, campaign_id, REFUSED, author="owner")

    async def ring() -> trial_calls.TrialCallResult:
        async with tenant_session(tenant_id) as session:
            return await trial_calls.place_trial_call(
                session,
                principal=principal,
                agent_id=agent_id,
                number="98765 43210",
                idempotency_key=str(uuid.uuid4()),
                campaign_id=campaign_id,
            )

    held = await ring()
    assert (held.status, held.blocked_rule) == ("blocked", script_gate.SCRIPT_NEEDS_FIX)
    assert line.shared_dials == []

    async def message(*_a: object) -> tuple[bool, None]:
        return True, None

    with monkeypatch.context() as playing:
        playing.setattr(played_message, "to_play", message)
        assert (await ring()).blocked_rule == played_message.MESSAGE_MISSING

    async def fails(*_a: object) -> None:
        raise RuntimeError

    monkeypatch.setattr(script_gate, "older_script_reason", fails)
    with pytest.raises(RuntimeError):
        await ring()


async def test_a_line_with_no_script_is_refused_by_name_and_frees_the_key(line: Line) -> None:  # noqa: F811
    tenant_id, agent_id, principal = await _account(line, direction="inbound")
    line_id = await _draft_line(tenant_id, agent_id, script=False)
    key = str(uuid.uuid4())
    with pytest.raises(ProblemError) as refused:
        await _ring(principal, agent_id, line_id, key)
    assert refused.value.code == "line_has_no_script"
    async with tenant_session(tenant_id) as session:
        await lines.save_script(session, line_id, SCRIPT, author="owner")
    placed = await _ring(principal, agent_id, line_id, key)
    assert placed.status == "queued", "the same key may try again once the line has a script"
