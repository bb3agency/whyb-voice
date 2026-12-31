"""What a screen says about an agent is about the engine the agent works on (D-1097).

While agents are being moved, or one is being tried, the engine in use is not every agent's. The
account here works on `pipecat` with another one selected, so anything still asked of the engine
in use answers for the wrong one.
"""

from __future__ import annotations

from typing import Any

import pytest
import pytest_asyncio
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.engine_setup_routes_test import _client, _operator
from tests.engine_switch_test import (  # noqa: F401 - pytest fixtures
    Account,
    NamedEngine,
    _select,
    account,
    engines,
)


@pytest_asyncio.fixture
async def moved(
    account: Account,  # noqa: F811
    engines: dict[str, NamedEngine],  # noqa: F811
    monkeypatch: pytest.MonkeyPatch,
) -> Account:
    await account.move("pipecat")
    _select(monkeypatch, "pipecat")
    return account


async def _owner(account: Account) -> dict[str, str]:  # noqa: F811
    async with tenant_session(account.tenant_id) as session:
        user, slug = (
            await session.execute(
                text(
                    "SELECT m.user_id, o.slug FROM memberships m JOIN organizations o "
                    "ON o.id = m.tenant_id WHERE m.role = 'owner'"
                )
            )
        ).one()
    return {"Authorization": f"Bearer dev:client:{user}", "X-Org-Slug": str(slug)}


async def _get(path: str, headers: dict[str, str]) -> dict[str, Any]:
    async with _client() as http:
        answer = await http.get(path, headers=headers)
    assert answer.status_code == 200, answer.text
    return dict(answer.json())


async def test_the_settings_a_call_ignores_are_its_own_engines(moved: Account) -> None:
    """Our own loop takes every one. The agent speaks Telugu, in
    which no voice follows an emotion."""
    headers = await _owner(moved)
    agent = f"/v1/agents/{moved.agent_id}"
    handling = await _get(f"{agent}/call-handling", headers)
    assert "filler_lines" not in handling["bounds"]["not_followed"]
    voice = await _get(f"{agent}/voice-tuning", headers)
    assert voice["options"]["not_followed"] == ["emotion"]
    admin = f"/v1/admin/tenants/{moved.tenant_id}/agents/{moved.agent_id}"
    turns = await _get(f"{admin}/turn-detection", await _operator())
    assert turns["modes"]
    theirs = await _get(f"{admin}/voice-tuning", await _operator())
    assert theirs["options"]["not_followed"] == ["emotion"]
