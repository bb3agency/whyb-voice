"""What the operator's console says an agent answers its calls with is what does answer them.

On our own keys that is our Gemini: the model set for the engine, or the one chosen on the
agent's page. The page listed the platform's default instead, which no call there reads.
"""

from __future__ import annotations

import uuid

import pytest
from apps.api.agents import own_model
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.engine.fake import FakeEngine
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.agent_lifecycle_test import _tenant
from tests.voice_comparison_test import selected

pytestmark = pytest.mark.asyncio


async def test_each_agent_is_listed_with_the_model_its_calls_answer_with(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    default, chosen = "gemini-3.1-flash-lite", "gemini-3.5-flash-lite"
    monkeypatch.setattr(get_settings(), "in_call_model_default", default)
    monkeypatch.setattr(own_model, "offerable_own_models", lambda: (default, chosen))
    tenant_id, plain, *_ = await _tenant()
    own = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE agents SET engine = 'pipecat' WHERE id = :a"), {"a": plain}
        )
        columns = (
            await session.execute(
                text(
                    "SELECT string_agg(quote_ident(column_name), ', ') FROM "
                    "information_schema.columns WHERE table_name = 'agents' AND column_name NOT IN "
                    "('id', 'name', 'engine_model_id', 'engine_agent_ref') "
                    "AND is_generated = 'NEVER'"
                )
            )
        ).scalar_one()
        await session.execute(
            text(
                f"INSERT INTO agents (id, name, engine_model_id, {columns}) "
                f"SELECT :new, 'Second', :model, {columns} FROM agents WHERE id = :a"
            ),
            {"new": own, "model": own_model.own_model_choice_id(chosen), "a": plain},
        )
    admin = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Ops', 'superadmin', now(), now())"
            ),
            {"id": admin},
        )
    with selected(FakeEngine(name="pipecat")):
        async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
            answer = await http.get(
                f"/v1/admin/organizations/{tenant_id}/llm-defaults",
                headers={"Authorization": f"Bearer dev:admin:{admin}"},
            )
    assert answer.status_code == 200, answer.text
    body = answer.json()
    assert (body["chosen_on"], body["effective_default"]) == ("engine", default)
    listed = {
        a["agent_id"]: (a["llm_model_effective"], a["llm_model_source"]) for a in body["agents"]
    }
    assert listed == {str(plain): (default, "platform"), str(own): (chosen, "agent")}
