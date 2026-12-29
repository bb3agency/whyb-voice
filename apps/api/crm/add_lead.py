"""Add one person to the leads by hand: a walk-in, or somebody who wrote elsewhere.

Every other door to the leads is a call, a form or a campaign, so a business that keeps its
enquiries here could only write a person down by ringing them.

Nobody is called and no Follow-up starts: those wait for a person to press them, and pass the
gate then as for any lead.
"""

from __future__ import annotations

from uuid import UUID

from pydantic import Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.core.schemas import Strict
from apps.api.crm import service
from apps.api.crm.one_call import NAME_MAX, make_lead, normalised_phone
from apps.api.ingest.service import account_calling_agent


class AddLeadIn(Strict):
    #: The number as typed. Ten digits are read as an Indian mobile.
    phone: str = Field(min_length=1, max_length=32)
    #: Fills a lead that has no name; one already named keeps it.
    name: str | None = Field(default=None, max_length=NAME_MAX)


class AddLeadOut(Strict):
    lead_id: UUID
    #: False when this person was on file already, under any agent.
    added: bool


async def add_lead(session: AsyncSession, *, tenant_id: UUID, request: AddLeadIn) -> AddLeadOut:
    phone = normalised_phone(request.phone)
    name = " ".join((request.name or "").split()) or None
    # A person is one lead per agent, so an existing one is looked for under every agent.
    held = (
        await session.execute(
            text(
                "SELECT id, NULLIF(btrim(name), '') FROM leads WHERE phone_e164 = :phone "
                "AND deleted_at IS NULL ORDER BY updated_at DESC, id LIMIT 1"
            ),
            {"phone": phone},
        )
    ).first()
    if held is not None:
        if name and held[1] is None:
            await service.emit_lead_updated(
                session, await service.set_lead_name(session, held[0], name=name)
            )
        return AddLeadOut(lead_id=held[0], added=False)
    lead_id, new = await make_lead(
        session, tenant_id=tenant_id, phone=phone, agent_id=await lead_agent(session), name=name
    )
    return AddLeadOut(lead_id=lead_id, added=new)


async def lead_agent(session: AsyncSession) -> UUID:
    """The agent a lead nobody has spoken to is kept under: the account's calling agent, else its
    oldest."""
    agent_id = await account_calling_agent(session) or await session.scalar(
        text(
            "SELECT id FROM agents WHERE deleted_at IS NULL "
            "ORDER BY archived_at IS NOT NULL, created_at, id LIMIT 1"
        )
    )
    if agent_id is None:
        raise ProblemError.business_rule(
            "add_lead_no_agent",
            "Each person belongs to an agent, and you have none yet.",
            remediation="Make your first agent, then add this person.",
        )
    return UUID(str(agent_id))


__all__ = ["AddLeadIn", "AddLeadOut", "add_lead", "lead_agent"]
