"""Which language model one client's agents run, for the operator. Reading only.

Nobody chooses a model for a client (D-1411): the one that answers is set for the call loop, or
on one agent's page by an operator (`agents/own_model.own_model_for`). The client realm has no
twin of this route and never reads a model's name (D-679).
"""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict
from sqlalchemy import text

from apps.api.agents.own_model import own_model_for
from apps.api.agents.roster import AGENT_ROSTER_LIMIT
from apps.api.core.auth import record_admin_tenant_read, requires
from apps.api.core.context import Principal
from apps.api.core.rbac import permission_meta
from apps.api.db.session import tenant_session

Operator = Annotated[Principal, Depends(requires("admin:tenants", realm="admin"))]

admin_router = APIRouter(prefix="/v1/admin", tags=["admin"])


class AgentLlmModelOut(BaseModel):
    """Which model one of the account's agents answers with."""

    model_config = ConfigDict(extra="forbid")

    agent_id: UUID
    llm_model_effective: str


class ClientLlmModelsOut(BaseModel):
    """The model the call loop runs by default, and what each agent answers with."""

    model_config = ConfigDict(extra="forbid")

    effective_default: str
    #: Every non-archived agent on the account, at most `AGENT_ROSTER_LIMIT`.
    agents: list[AgentLlmModelOut]


#: Bounded by the roster's own limit, archived agents left out as the roster leaves them out.
_AGENT_MODELS = (
    "SELECT id, engine_model_id FROM agents "
    "WHERE deleted_at IS NULL AND status <> 'archived' ORDER BY created_at LIMIT :limit"
)


@admin_router.get(
    "/organizations/{org_id}/llm-defaults",
    response_model=ClientLlmModelsOut,
    openapi_extra=permission_meta("admin:tenants"),
    summary="Which language model one client's agents run",
    description=(
        "`effective_default` is the model set for the call loop, which answers for every agent "
        "an operator has not put on another one; `agents` lists each agent with the model it "
        "answers with. Nothing here is chosen for a client, and no model adds a charge."
    ),
)
async def admin_get_llm_defaults(
    org_id: UUID, request: Request, principal: Operator
) -> ClientLlmModelsOut:
    async with tenant_session(org_id) as scoped:
        rows = (await scoped.execute(text(_AGENT_MODELS), {"limit": AGENT_ROSTER_LIMIT})).all()
        # D-482 L-1: a direct per-tenant admin read leaves its own ledger row.
        await record_admin_tenant_read(
            scoped, request=request, principal=principal, tenant_id=org_id
        )
    return ClientLlmModelsOut(
        effective_default=own_model_for(None),
        agents=[
            AgentLlmModelOut(agent_id=agent_id, llm_model_effective=own_model_for(chosen))
            for agent_id, chosen in rows
        ],
    )


__all__ = ["admin_router"]
