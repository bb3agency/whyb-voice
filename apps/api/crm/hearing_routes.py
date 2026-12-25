"""A recorded call heard again, on the operator's call page (D-1175). A client gets a 404."""

from __future__ import annotations

from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Request
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.crm import call_hearing
from apps.api.crm.hearing_compare import Compared
from apps.api.engine.mayna_recordings import Failure

router = APIRouter(prefix="/v1", tags=["crm"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]


class CallHearingOut(Strict):
    """Where the second hearing of a call stands. No words of the call are in it."""

    state: call_hearing.State
    #: What stops it being asked; null when it can be.
    why_not: call_hearing.WhyNot | None
    #: About what it costs us, in rupees. Null until a price is entered.
    cost_inr: Decimal | None
    failure: Failure | None
    #: Who heard the caller on the call, in turn, by name. Empty when the call does not say.
    transcript_by: list[str]
    #: Who hears the recording.
    second_by: str


class HeardPartOut(Strict):
    text: str
    #: Both hearings have these words.
    same: bool


class HeardRowOut(Strict):
    start_ms: int | None
    #: The call's own transcript.
    transcript: list[HeardPartOut]
    second: list[HeardPartOut]


class HeardSideOut(Strict):
    rows: list[HeardRowOut]
    #: Words in the transcript, and how many of them the second hearing has too.
    words: int
    same: int


class CallHearingWordsOut(Strict):
    """Both hearings, unredacted."""

    caller: HeardSideOut
    #: The transcript of this side is what the agent was given to say, not what was heard.
    agent: HeardSideOut


def _operator(principal: Principal) -> tuple[UUID, UUID]:
    """The account being viewed and the admin viewing it."""
    if not principal.impersonating or principal.tenant_id is None or principal.user_id is None:
        raise ProblemError.not_found("Call")
    return principal.tenant_id, principal.user_id


async def _state(session: AsyncSession, tenant_id: UUID, call_id: UUID) -> CallHearingOut:
    held = await call_hearing.read_state(session, tenant_id=tenant_id, call_id=call_id)
    return CallHearingOut(
        state=held.state,
        why_not=held.why_not,
        cost_inr=held.cost_inr,
        failure=held.failure,
        transcript_by=list(held.transcript_by),
        second_by=call_hearing.SECOND_BY,
    )


def _side(side: Compared) -> HeardSideOut:
    return HeardSideOut(
        rows=[
            HeardRowOut(
                start_ms=row.start_ms,
                transcript=[HeardPartOut(text=p.text, same=p.same) for p in row.first],
                second=[HeardPartOut(text=p.text, same=p.same) for p in row.second],
            )
            for row in side.rows
        ],
        words=side.words,
        same=side.same,
    )


@router.get(
    "/calls/{call_id}/hearing",
    response_model=CallHearingOut,
    openapi_extra=permission_meta("calls:read"),
    summary="Where a call's second hearing stands and what asking costs us: operators only",
)
async def get_call_hearing(
    call_id: UUID,
    session: Session,
    principal: Annotated[Principal, Depends(requires("calls:read"))],
) -> CallHearingOut:
    tenant_id, _ = _operator(principal)
    return await _state(session, tenant_id, call_id)


@router.post(
    "/calls/{call_id}/hearing",
    response_model=CallHearingOut,
    status_code=202,
    openapi_extra=permission_meta("org:manage"),
    summary="Have a call's recording heard again at our cost: operators only, once per call",
)
async def ask_for_call_hearing(
    call_id: UUID,
    session: Session,
    request: Request,
    principal: Annotated[Principal, Depends(requires("org:manage"))],
) -> CallHearingOut:
    """No `Idempotency-Key`: a call has one asking on its way or heard, by a unique index."""
    tenant_id, admin_id = _operator(principal)
    if await call_hearing.ask(session, tenant_id=tenant_id, call_id=call_id, asked_by=admin_id):
        await write_audit(
            session,
            action="recording.heard_again",
            actor=principal,
            tenant_id=tenant_id,
            object_type="call",
            object_id=str(call_id),
            ip=client_request_ip(request),
        )
    return await _state(session, tenant_id, call_id)


@router.get(
    "/calls/{call_id}/hearing/words",
    response_model=CallHearingWordsOut,
    openapi_extra=permission_meta("calls:read_raw"),
    summary="Both hearings side by side, unredacted: operators only, audited on every read",
)
async def get_call_hearing_words(
    call_id: UUID,
    session: Session,
    request: Request,
    principal: Annotated[Principal, Depends(requires("calls:read_raw"))],
) -> CallHearingWordsOut:
    tenant_id, _ = _operator(principal)
    both = await call_hearing.side_by_side(session, call_id)
    await write_audit(
        session,
        action="transcript.read_hearings",
        actor=principal,
        tenant_id=tenant_id,
        object_type="call",
        object_id=str(call_id),
        ip=client_request_ip(request),
    )
    return CallHearingWordsOut(caller=_side(both.caller), agent=_side(both.agent))


__all__ = ["router"]
