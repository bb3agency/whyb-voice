"""Signing up switches no opening notice on (D-1360).

An owner's first agent was given the account's AI notice by a job after "Name and voice", so a
test call opened with "AI assistant" that nobody had asked for. The two switches start off and
only the owner moves them; what an agent answers when asked is not theirs to switch
(`TRUTHFUL_ANSWER_DIRECTIVE`).
"""

from __future__ import annotations

import uuid

import pytest
from apps.api.agents import roster
from apps.api.db.session import tenant_session
from apps.api.first_run import routes as first_run_routes
from sqlalchemy import text
from tests.first_run_test import _owner, _tenant
from tests.first_run_work_test import _made


async def test_the_first_agent_opens_with_no_notice(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _none(_tenant_id: uuid.UUID, _language: str, **_kw: object) -> None:
        return None

    monkeypatch.setattr(first_run_routes, "pick_voice", _none)
    tenant_id = await _tenant()
    body = await _made(tenant_id, await _owner(tenant_id))
    async with tenant_session(tenant_id) as session:
        agent = await roster.agent_by_id(session, uuid.UUID(body["agent_id"]))
        queued = (
            await session.execute(
                text(
                    "SELECT count(*) FROM outbox_messages WHERE job LIKE '%notice%' "
                    "AND payload->>'tenant_id' = :t"
                ),
                {"t": str(tenant_id)},
            )
        ).scalar_one()
    assert agent is not None
    assert not agent.ai_disclosure_enabled and not agent.recording_notice_enabled
    assert agent.ai_disclosure_line.strip(), "kept on file for when its owner wants it said"
    assert queued == 0
