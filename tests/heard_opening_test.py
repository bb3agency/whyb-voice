"""The script page shows the opening a caller hears: the words of the real call, never a copy."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import service
from apps.api.agents.publishing import set_account_notices
from apps.api.campaigns import workspace
from apps.api.db.session import tenant_session
from apps.api.inbound import lines
from tests.script_heal_2026_11_24_test import _account, _campaign, _line, _script
from tests.script_history_test import _http

OPENING = "Hello, Asha from Sunrise Homes. You asked about our flats. Is now a good time?"


async def _notices(tenant_id: UUID, *, ai: bool, recording: bool) -> None:
    await set_account_notices(
        tenant_id=tenant_id, ai_disclosure_enabled=ai, recording_notice_enabled=recording
    )


async def _heard(kind: str, tenant_id: UUID, holder_id: UUID) -> list[dict[str, Any]]:
    base = "inbound-lines" if kind == "line" else "campaigns"
    answer = await _http(tenant_id, "GET", f"/v1/{base}/{holder_id}/script/checks")
    assert answer.status_code == 200, answer.text
    return list(answer.json()["heard"])


@pytest.mark.parametrize("kind", ["campaign", "line"])
async def test_the_page_shows_the_words_the_call_opens_with(kind: str) -> None:
    """FAILS IF: the page's opening is composed apart from the call's, or the saved line changes
    for being shown."""
    tenant_id, agent_id = await _account(f"heard{kind}")
    script = _script().model_copy(update={"opening_line": OPENING})
    holder_id = await (_line if kind == "line" else _campaign)(tenant_id, agent_id, script)
    await _notices(tenant_id, ai=True, recording=False)

    heard = await _heard(kind, tenant_id, holder_id)

    async with tenant_session(tenant_id) as session:
        agent = await service._load_agent(session, tenant_id, agent_id)
        spoken = await service.held_greeting(
            session,
            tenant_id=tenant_id,
            agent=agent,
            campaign_id=holder_id if kind == "campaign" else None,
            line_id=holder_id if kind == "line" else None,
        )
        saved = (
            (await lines.read_line(session, holder_id)).script
            if kind == "line"
            else (await workspace.read_workspace(session, holder_id)).script
        )
    first = heard[0]
    assert first["opening"] == "opening_line" and first["words"] == spoken
    assert first["words"] != OPENING and first["ai"] and not first["recording"]
    assert saved is not None and saved.opening_line == OPENING


async def test_with_the_notices_off_the_page_shows_the_line_as_typed() -> None:
    """FAILS IF: an opening nothing is added to carries a note about notices."""
    tenant_id, agent_id = await _account("heardoff")
    script = _script().model_copy(update={"opening_line": OPENING})
    holder_id = await _campaign(tenant_id, agent_id, script)
    await _notices(tenant_id, ai=False, recording=False)
    assert await _heard("campaign", tenant_id, holder_id) == []


async def test_a_script_with_no_opening_has_nothing_to_hear() -> None:
    tenant_id, agent_id = await _account("heardnone")
    script = _script().model_copy(update={"opening_line": ""})
    holder_id = await _campaign(tenant_id, agent_id, script)
    await _notices(tenant_id, ai=True, recording=False)
    assert await _heard("campaign", tenant_id, holder_id) == []
