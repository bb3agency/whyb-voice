"""Which agents are running something other than what we published (D-1187).

`GET /v1/ops/platform` counts them (`agents/reconciliation.read_engine_drift`); this names them,
because a count sends an operator to open every agent to find the one. Names and ids only: what
differs is on the agent's own page, permissioned and recorded.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Final, Literal
from uuid import UUID

from fastapi import APIRouter, Depends
from pydantic import BaseModel, ConfigDict
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.reconciliation import DriftedRoute, read_drifted_routes
from apps.api.core.auth import requires
from apps.api.core.context import Principal
from apps.api.core.deps import admin_db, global_db
from apps.api.core.rbac import permission_meta
from apps.api.db.session import tenant_session
from apps.api.engine import engines_holding_credentials

router = APIRouter(prefix="/v1/ops/engine-drift", tags=["ops"])

GlobalSession = Annotated[AsyncSession, Depends(global_db, scope="function")]
DirectorySession = Annotated[AsyncSession, Depends(admin_db, scope="function")]
Operator = Annotated[Principal, Depends(requires("ops:manage", realm="admin"))]


class DriftedAgentOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    tenant_id: UUID
    tenant_name: str
    agent_id: UUID
    agent_name: str
    #: What of the agent's the voice platform holds: its inbound line, its campaign, or a copy
    #: of the agent itself (a test copy, or one being given back).
    holder: Literal["line", "campaign", "agent"]
    #: The line's or the campaign's name; None for a copy of the agent.
    holder_name: str | None
    #: The part missing is the truthful answer, which also stops this client's calls out.
    truthful_answer_missing: bool
    since: datetime | None


_NAMES: Final = text(
    "SELECT a.id, a.name FROM agents a WHERE a.id = ANY(:agents) "
    "UNION ALL SELECT l.id, l.name FROM inbound_lines l WHERE l.id = ANY(:lines) "
    "UNION ALL SELECT c.id, c.name FROM campaigns c WHERE c.id = ANY(:campaigns)"
)


async def _names(tenant_id: UUID, routes: list[DriftedRoute]) -> dict[UUID, str]:
    async with tenant_session(tenant_id) as session:
        rows = await session.execute(
            _NAMES,
            {
                "agents": [r.agent_id for r in routes],
                "lines": [r.inbound_line_id for r in routes if r.inbound_line_id],
                "campaigns": [r.campaign_id for r in routes if r.campaign_id],
            },
        )
        return {row[0]: str(row[1]) for row in rows}


@router.get(
    "/agents",
    response_model=list[DriftedAgentOut],
    openapi_extra=permission_meta("ops:manage"),
    summary="The agents running something other than what we published, longest first",
)
async def drifted_agents(
    session: GlobalSession, directory: DirectorySession, _: Operator
) -> list[DriftedAgentOut]:
    routes = await read_drifted_routes(
        session, engines=[engine.name for engine in engines_holding_credentials()]
    )
    if not routes:
        return []
    clients = {
        row[0]: str(row[1])
        for row in await directory.execute(
            text("SELECT id, name FROM organizations WHERE id = ANY(:ids)"),
            {"ids": list({r.tenant_id for r in routes})},
        )
    }
    out: dict[int, DriftedAgentOut] = {}
    for tenant_id, client in clients.items():
        theirs = [(place, r) for place, r in enumerate(routes) if r.tenant_id == tenant_id]
        names = await _names(tenant_id, [r for _, r in theirs])
        for place, r in theirs:
            held = r.inbound_line_id or r.campaign_id
            out[place] = DriftedAgentOut(
                tenant_id=tenant_id,
                tenant_name=client,
                agent_id=r.agent_id,
                agent_name=names.get(r.agent_id, "Deleted agent"),
                holder="line" if r.inbound_line_id else "campaign" if r.campaign_id else "agent",
                holder_name=None if held is None else names.get(held),
                truthful_answer_missing=r.truthful_answer_missing,
                since=r.since,
            )
    return [out[place] for place in sorted(out)]
