"""An account with a written script, and a fake adapter answering to our own loop's name, for tests
of what a publish sends and refuses."""

from __future__ import annotations

import uuid
from typing import Any

from apps.api.agents import prompts
from apps.api.db.session import tenant_session
from apps.api.engine import reset_engine_cache
from apps.api.engine.fake import FakeEngine
from apps.api.engine.pipecat import PIPECAT_CAPABILITIES
from tests.conftest import accept_agreements, create_org_with_receptionist


def loop_fake(**kw: Any) -> FakeEngine:
    """A fake adapter answering to the engine name `hosted_agent_limits` keys our own loop's by."""
    return FakeEngine(name="pipecat", capabilities=PIPECAT_CAPABILITIES, **kw)


async def _agent_with_script(script: str) -> tuple[uuid.UUID, uuid.UUID]:
    reset_engine_cache()
    created = await create_org_with_receptionist(
        name="Limits Clinic",
        slug=f"lim-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id, agent_id = created["id"], created["agent_id"]
    await accept_agreements(uuid.UUID(str(tenant_id)))
    async with tenant_session(tenant_id) as session:
        await prompts.write_prompt_version(
            session,
            tenant_id=tenant_id,
            agent_id=agent_id,
            body=script,
            notes=None,
            created_by=None,
        )
    return tenant_id, agent_id


__all__ = ["_agent_with_script", "loop_fake"]
