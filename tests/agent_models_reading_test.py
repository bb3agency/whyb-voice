"""Nobody chooses a model for a client (D-1411): what an old choice still on file does, and what
an operator reads about one client's agents."""

from __future__ import annotations

import importlib.util
import uuid
from pathlib import Path
from types import ModuleType

import pytest
from apps.api.agents import own_model
from apps.api.agents.llm_routes import admin_router
from apps.api.agents.routes import router as agents_router
from apps.api.core.errors import install_error_handlers
from apps.api.core.rbac import assert_policy_registry_complete
from apps.api.db.session import tenant_session, untenanted_session
from fastapi import FastAPI
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from tests.conftest import accept_agreements, create_org_with_receptionist
from whyb_shared.engine import LLM_MODEL_NAMES
from whyb_shared.past_llm_models import PAST_LLM_MODELS


def _revision(stem: str) -> ModuleType:
    path = Path(__file__).resolve().parent.parent / "alembic" / "versions" / f"{stem}.py"
    spec = importlib.util.spec_from_file_location(f"_revision_{stem}", path)
    assert spec is not None and spec.loader is not None
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def _client() -> AsyncClient:
    app = FastAPI()
    install_error_handlers(app)
    app.include_router(agents_router)
    app.include_router(admin_router)
    assert_policy_registry_complete(app)
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


async def _account() -> tuple[uuid.UUID, uuid.UUID]:
    created = await create_org_with_receptionist(
        name="Model Reading Clinic",
        slug=f"mr-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id = uuid.UUID(str(created["id"]))
    await accept_agreements(tenant_id)
    return tenant_id, uuid.UUID(str(created["agent_id"]))


async def _write_old_choice(tenant_id: uuid.UUID, agent_id: uuid.UUID, model: str) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET default_llm_model = :m WHERE id = :t"),
            {"m": model, "t": tenant_id},
        )
        await session.execute(
            text("UPDATE agents SET llm_model = :m WHERE id = :a"), {"m": model, "a": agent_id}
        )


async def _operator() -> dict[str, str]:
    admin_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, 'Ops', 'superadmin', now(), now())"
            ),
            {"id": admin_id},
        )
    return {"Authorization": f"Bearer dev:admin:{admin_id}"}


@pytest.mark.parametrize("old", sorted(PAST_LLM_MODELS))
async def test_an_old_choice_on_file_still_answers_on_our_model(old: str) -> None:
    tenant_id, agent_id = await _account()
    await _write_old_choice(tenant_id, agent_id, old)
    headers = await _operator()

    async with _client() as http:
        answer = await http.get(
            f"/v1/admin/organizations/{tenant_id}/llm-defaults", headers=headers
        )

    assert answer.status_code == 200, answer.text
    ours = own_model.own_model_for(None)
    assert answer.json() == {
        "effective_default": ours,
        "agents": [{"agent_id": str(agent_id), "llm_model_effective": ours}],
    }


async def test_the_doors_that_chose_a_model_are_gone() -> None:
    tenant_id, agent_id = await _account()
    headers = await _operator()

    async with _client() as http:
        account = await http.put(
            f"/v1/admin/organizations/{tenant_id}/llm-defaults",
            headers=headers,
            json={"default_llm_model": "gpt-4.1-mini"},
        )
        agent = await http.patch(
            f"/v1/agents/{agent_id}", headers=headers, json={"llm_tier": "plus"}
        )
        client = await http.get("/v1/me/llm-defaults", headers=headers)

    assert account.status_code == 405
    assert agent.status_code >= 400
    assert client.status_code == 404


async def test_the_database_keeps_its_old_names_and_still_refuses_an_unknown_one() -> None:
    """The CHECKs do not shrink in the release that stops writing the columns (hard rule 8)."""
    latest = _revision("a6e2c9f41d83_gemini_catalogue_follows_google_oct_2026")
    assert set(latest.ALLOWED_LLM_MODELS) == LLM_MODEL_NAMES

    tenant_id, agent_id = await _account()
    with pytest.raises(IntegrityError):
        await _write_old_choice(tenant_id, agent_id, "gpt-9-omni")
