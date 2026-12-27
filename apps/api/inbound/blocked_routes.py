"""Numbers the account stopped answering: `/v1/blocked-callers` (D-1288).

A number travels in a body, never in an address, and never into the audit entry (hard rule 6).
"""

from __future__ import annotations

from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Instant, Strict, TypedPhone
from apps.api.inbound import blocked

router = APIRouter(prefix="/v1/blocked-callers", tags=["inbound"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("leads:read"))]
Writer = Annotated[Principal, Depends(requires("leads:write"))]


class BlockIn(Strict):
    phone: TypedPhone


class BlockedCallerOut(Strict):
    id: UUID
    phone_e164: str
    blocked_at: Instant
    #: None for somebody no longer on the team.
    blocked_by: str | None
    #: WHYB Voice did it for the account.
    by_whyb_voice: bool
    #: How often it has rung since.
    rang: int
    last_rang_at: Instant | None


def _out(row: blocked.Blocked) -> BlockedCallerOut:
    return BlockedCallerOut(
        id=row.id,
        phone_e164=row.phone_e164,
        blocked_at=row.blocked_at,
        blocked_by=row.blocked_by,
        by_whyb_voice=row.by_operator,
        rang=row.rang,
        last_rang_at=row.last_rang_at,
    )


@router.get(
    "",
    response_model=list[BlockedCallerOut],
    openapi_extra=permission_meta("leads:read"),
    summary="Every number this account stopped answering, newest first",
)
async def list_blocked(session: Session, principal: Reader) -> list[BlockedCallerOut]:
    return [_out(row) for row in await blocked.list_blocked(session)]


@router.post(
    "",
    response_model=BlockedCallerOut,
    status_code=201,
    openapi_extra=permission_meta("leads:write"),
    summary="Stop answering a number: its calls end while they ring, and cost nothing",
    description=(
        "For the whole account. Calls the account makes to the number go on: that is the "
        "do-not-call list. Refused for the account's own numbers, the people calls are put "
        "through to and WHYB Voice's test line. Stopping it twice changes nothing."
    ),
)
async def stop_answering(
    payload: BlockIn, session: Session, request: Request, principal: Writer
) -> BlockedCallerOut:
    assert principal.tenant_id is not None
    row, fresh = await blocked.block(
        session,
        tenant_id=principal.tenant_id,
        raw=payload.phone,
        user_id=principal.client_user_id,
    )
    if fresh:
        await write_audit(
            session,
            action="blocked_caller.added",
            actor=principal,
            tenant_id=principal.tenant_id,
            object_type="blocked_callers",
            object_id=str(row.id),
            ip=client_request_ip(request),
        )
    return _out(row)


@router.delete(
    "/{blocked_id}",
    status_code=204,
    openapi_extra=permission_meta("leads:write"),
    summary="Answer a number again",
)
async def answer_again(
    blocked_id: UUID, session: Session, request: Request, principal: Writer
) -> None:
    assert principal.tenant_id is not None
    await blocked.answer_again(session, blocked_id=blocked_id)
    await write_audit(
        session,
        action="blocked_caller.removed",
        actor=principal,
        tenant_id=principal.tenant_id,
        object_type="blocked_callers",
        object_id=str(blocked_id),
        ip=client_request_ip(request),
    )
