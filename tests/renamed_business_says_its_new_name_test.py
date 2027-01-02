"""A business that changes its name is called by the new one in every agent's AI sentence."""

from __future__ import annotations

import uuid
from typing import Any

import pytest
from apps.api.agents.lifecycle import follow_business_rename
from apps.api.agents.service import write_ai_line
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.conftest import create_org_with_receptionist
from tests.tenant_closure_test import _admin, _patch


async def _account(language: str) -> dict[str, Any]:
    return await create_org_with_receptionist(
        name="Old Name Homes",
        slug=f"renamed-{uuid.uuid4().hex[:8]}",
        vertical_template="real_estate",
        billing_email=None,
        language=language,
        created_by=None,
    )


async def _sentence(org: dict[str, Any]) -> str:
    async with tenant_session(org["id"]) as session:
        return str(
            (
                await session.execute(
                    text("SELECT ai_disclosure_line FROM agents WHERE id = :aid"),
                    {"aid": org["agent_id"]},
                )
            ).scalar_one()
        )


@pytest.mark.parametrize("language", ["te-IN", "hi-IN", "en-IN"])
async def test_the_ai_sentence_follows_the_new_name(language: str) -> None:
    org = await _account(language)
    before = await _sentence(org)
    assert "Old Name Homes" in before  # The agent keeps its own name, which holds it too.
    answer = await _patch(await _admin(), org["id"], {"name": "New Name Homes"})
    assert answer.status_code == 200, answer.text
    assert await _sentence(org) == before.replace("Old Name Homes", "New Name Homes", 1)


async def test_a_sentence_a_person_wrote_is_left_alone() -> None:
    org = await _account("en-IN")
    own = "I am the AI helper of Old Name Homes, a family business."
    async with tenant_session(org["id"]) as session:
        await write_ai_line(
            session, agent_id=org["agent_id"], old=await _sentence(org), fresh=own, recording=""
        )
    async with tenant_session(org["id"]) as session:
        await follow_business_rename(session, tenant_id=org["id"], old_business="Old Name Homes")
    assert await _sentence(org) == own


async def test_what_the_ai_wrote_about_the_business_is_written_again() -> None:
    """FAILS IF: every agent goes on being told the old name by the company training until something
    else about the business changes (a renamed account, 2 Jan 2027)."""
    org = await _account("en-IN")

    async def queued() -> object:
        async with tenant_session(org["id"]) as session:
            return await session.scalar(text("SELECT proposal FROM company_trainings"))

    async with tenant_session(org["id"]) as session:
        await session.execute(text("UPDATE company_trainings SET proposal = NULL"))
    assert await queued() is None
    answer = await _patch(await _admin(), org["id"], {"name": "New Name Homes"})
    assert answer.status_code == 200, answer.text
    assert "profile_changed" in str(await queued())
