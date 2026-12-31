"""What a screen says about an agent is about the engine the agent works on (D-1097)."""

from __future__ import annotations

from typing import Any

from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.engine_setup_routes_test import _client, _operator
from tests.loop_account_test import (  # noqa: F401 - pytest fixtures
    Account,
    NamedEngine,
    _select,
    account,
    engines,
)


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


async def test_the_settings_a_call_ignores_are_its_own_engines(
    account: Account,  # noqa: F811
) -> None:
    """Our own loop takes every one. The agent speaks Telugu, in
    which no voice follows an emotion."""
    headers = await _owner(account)
    agent = f"/v1/agents/{account.agent_id}"
    handling = await _get(f"{agent}/call-handling", headers)
    assert "filler_lines" not in handling["bounds"]["not_followed"]
    voice = await _get(f"{agent}/voice-tuning", headers)
    assert voice["options"]["not_followed"] == ["emotion"]
    admin = f"/v1/admin/tenants/{account.tenant_id}/agents/{account.agent_id}"
    turns = await _get(f"{admin}/turn-detection", await _operator())
    assert turns["modes"]
    theirs = await _get(f"{admin}/voice-tuning", await _operator())
    assert theirs["options"]["not_followed"] == ["emotion"]
