"""Whether a client's outgoing calls are held to the 1600 series, and the operator's answer
(D-1181). The rule itself is `compliance/regulated_caller.py`.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.compliance.call_backs import call_backs_off, republish_if_changed
from apps.api.compliance.regulated_caller import (
    REASON_MAX,
    account_regulated_blocker,
    read_regulated_caller,
    set_regulated_caller,
)
from apps.api.core.auth import client_request_ip, record_admin_tenant_read, requires
from apps.api.core.context import Principal
from apps.api.core.rbac import permission_meta
from apps.api.core.stepup import StepUpGate
from apps.api.db.session import tenant_session
from apps.api.tenancy.business_copy import copy_for

router = APIRouter(prefix="/v1/admin/tenants/{tenant_id}/regulated-caller", tags=["admin"])

AdminReader = Annotated[Principal, Depends(requires("org:read", realm="admin"))]
Operator = Annotated[Principal, Depends(requires("admin:tenants", realm="admin"))]


def lift_confirmation(tenant_id: UUID) -> str:
    return f"lift_regulated_caller:{tenant_id}"


class RegulatedCallerOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: What applies now: the operator's answer, or the business type's while there is none.
    covered: bool
    by_business_type: bool
    decision: bool | None
    reason: str | None
    decided_at: datetime | None
    #: Who gave the answer in force, from the audit record. None while there is no answer.
    decided_by: str | None
    #: Covered and holding no 1600 number, so no outgoing call can be placed.
    calls_blocked: bool
    #: The AI's reading that callers ask this business about money: a hint to check an account
    #: filed under another type, never a refusal. None while it has not been judged.
    talks_about_money: bool | None


class SetRegulatedCallerIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: None follows the business type again.
    decision: bool | None
    reason: str | None = Field(default=None, max_length=REASON_MAX)


_SET: Final = "organization.regulated_caller_set"


async def _decided_by(session: AsyncSession, tenant_id: UUID) -> str | None:
    """The operator behind the newest recorded answer. The audit row is where that is kept, so
    an answer given before this was shown has its name too."""
    name = (
        await session.execute(
            text(
                "SELECT u.name FROM audit_log l JOIN admin_users u ON u.id = l.actor_id "
                "WHERE l.tenant_id = :tid AND l.action = :action ORDER BY l.at DESC, l.id DESC "
                "LIMIT 1"
            ),
            {"tid": tenant_id, "action": _SET},
        )
    ).scalar()
    return None if name is None else str(name)


async def _out(session: AsyncSession, tenant_id: UUID) -> RegulatedCallerOut:
    state = await read_regulated_caller(session, tenant_id=tenant_id)
    copy = await copy_for(session, tenant_id)
    checker = None if state.decision is None else await _decided_by(session, tenant_id)
    judged = None if copy is None else copy.sensitive
    return RegulatedCallerOut(
        covered=state.covered,
        by_business_type=state.by_business_type,
        decision=state.decision,
        reason=state.reason,
        decided_at=state.decided_at,
        decided_by=checker,
        calls_blocked=await account_regulated_blocker(session, tenant_id=tenant_id) is not None,
        talks_about_money=None if judged is None else "money_advice" in judged,
    )


@router.get(
    "",
    response_model=RegulatedCallerOut,
    openapi_extra=permission_meta("org:read"),
    summary="Whether the client may call out only from a 1600 number",
)
async def read_regulated_caller_state(
    tenant_id: UUID, request: Request, principal: AdminReader
) -> RegulatedCallerOut:
    async with tenant_session(tenant_id) as scoped:
        out = await _out(scoped, tenant_id)
        await record_admin_tenant_read(
            scoped, request=request, principal=principal, tenant_id=tenant_id
        )
    return out


@router.post(
    "",
    response_model=RegulatedCallerOut,
    openapi_extra=permission_meta("admin:tenants"),
    summary="Record whether the client is regulated for finance or insurance",
    description=(
        "`true` holds the client's outgoing calls to a 1600 number, `false` lets it call from "
        "an ordinary one, and null follows its business type. A reason is required with an "
        "answer. Incoming calls are never affected. Audited. Any answer but `true` can lift an "
        "outbound block, so it needs `X-Confirm-Action: lift_regulated_caller:<tenant_id>` and "
        "a fresh second factor."
    ),
)
async def record_regulated_caller(
    tenant_id: UUID,
    payload: SetRegulatedCallerIn,
    request: Request,
    principal: Operator,
    step_up: StepUpGate,
    x_confirm_action: Annotated[str | None, Header()] = None,
) -> RegulatedCallerOut:
    if payload.decision is not True:
        step_up.require(x_confirm_action, lift_confirmation(tenant_id))
    async with tenant_session(tenant_id) as scoped:
        before = await read_regulated_caller(scoped, tenant_id=tenant_id)
        offered = await call_backs_off(scoped, tenant_id=tenant_id)
        await set_regulated_caller(
            scoped, tenant_id=tenant_id, decision=payload.decision, reason=payload.reason
        )
        after = await read_regulated_caller(scoped, tenant_id=tenant_id)
        await republish_if_changed(scoped, tenant_id=tenant_id, before=offered)
        await write_audit(
            scoped,
            action=_SET,
            actor=principal,
            tenant_id=tenant_id,
            object_type="organization",
            object_id=str(tenant_id),
            ip=client_request_ip(request),
            summary={"before": before.decision, "after": after.decision, "reason": after.reason},
        )
        return await _out(scoped, tenant_id)
