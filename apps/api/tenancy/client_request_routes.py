"""What clients ask us for, and an operator's yes or no (D-1225, `tenancy/client_requests`).

GET  /v1/client-requests                           what the account asked and our answers
POST /v1/client-requests                           ask for one of `client_request_kinds.KINDS`
GET  /v1/admin/client-requests                     every client's open requests
POST /v1/client-requests/{request_id}/withdraw      take one back while it waits
POST /v1/admin/organizations/{org_id}/client-requests/{request_id}/approve
POST /v1/admin/organizations/{org_id}/client-requests/{request_id}/decline
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request, Response
from pydantic import BaseModel, ConfigDict, Field, StringConstraints
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import admin_db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.stepup import StepUpGate
from apps.api.db.session import tenant_session
from apps.api.tenancy import client_requests as requests_
from apps.api.tenancy.client_request_kinds import KINDS, How, RequestKind, kind_of
from apps.api.tenancy.client_requests import ClientAsk, RequestStatus
from apps.api.tenancy.models import CLIENT_REQUEST_SUBJECT_MAX, CLIENT_REQUEST_TEXT_MAX

router = APIRouter()

ClientReader = Annotated[Principal, Depends(requires("org:read"))]
#: Asking is the owner's, like asking for more calls at once.
ClientOwner = Annotated[Principal, Depends(requires("org:manage", realm="client"))]
Operator = Annotated[Principal, Depends(requires("admin:tenants", realm="admin"))]
AdminSession = Annotated[AsyncSession, Depends(admin_db, scope="function")]


class ClientRequestOut(BaseModel):
    """A request as its client sees it."""

    model_config = ConfigDict(extra="forbid")

    id: UUID
    kind: RequestKind
    #: Which one of a kind; empty for a kind that is about the whole account.
    subject: str
    status: RequestStatus
    #: What they wrote when they asked.
    note: str | None
    created_at: datetime
    resolved_at: datetime | None
    #: What we wrote back: why not, or a word about what was done.
    answer: str | None


class ClientRequestsOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    requests: list[ClientRequestOut]


def _out(found: ClientAsk, kind: RequestKind) -> ClientRequestOut:
    # What an operator checked before a yes is kept for our records, not told to the client.
    ours = found.status == "done" and KINDS[kind].answer_required
    return ClientRequestOut(
        id=found.id,
        kind=kind,
        subject=found.subject,
        status=found.status,
        note=found.note,
        created_at=found.created_at,
        resolved_at=found.resolved_at,
        answer=None if ours else found.answer,
    )


@router.get(
    "/v1/client-requests",
    response_model=ClientRequestsOut,
    openapi_extra=permission_meta("org:read"),
    summary="What your account asked us for, and our answers",
    description=(
        "Every request still open, every answer of the last week, and each thing we have opened "
        "for the account. One for each kind and subject, the newest."
    ),
    tags=["account"],
)
async def list_my_requests(principal: ClientReader) -> ClientRequestsOut:
    assert principal.tenant_id is not None
    async with tenant_session(principal.tenant_id) as scoped:
        found = await requests_.current(scoped, tenant_id=principal.tenant_id)
    return ClientRequestsOut(
        requests=[
            _out(each, known[0]) for each in found if (known := kind_of(each.kind)) is not None
        ]
    )


class ClientRequestIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    kind: RequestKind
    subject: str = Field(default="", max_length=CLIENT_REQUEST_SUBJECT_MAX)
    note: str | None = Field(default=None, max_length=CLIENT_REQUEST_TEXT_MAX)


@router.post(
    "/v1/client-requests",
    response_model=ClientRequestOut,
    status_code=201,
    openapi_extra=permission_meta("org:manage"),
    summary="Ask WHYB Voice for something only we can open or do",
    description=(
        "Opens a request and tells WHYB Voice's operators. One request is open at a time for each "
        "kind and subject: asking again while it waits answers with that one (200) and tells "
        "nobody twice. Refused for a day after a no (`client_request_too_soon`)."
    ),
    tags=["account"],
)
async def ask_for_something(
    payload: ClientRequestIn, request: Request, response: Response, principal: ClientOwner
) -> ClientRequestOut:
    assert principal.tenant_id is not None
    person = principal.client_user_id
    if person is None:
        # An operator viewing the account would be asking themselves.
        raise ProblemError.forbidden("Only the account's own people can ask for this.")
    async with tenant_session(principal.tenant_id) as scoped:
        found, created = await requests_.ask(
            scoped,
            tenant_id=principal.tenant_id,
            user_id=person,
            kind=payload.kind,
            subject=payload.subject,
            note=payload.note,
        )
        if created:
            await write_audit(
                scoped,
                action="client_request.opened",
                actor=principal,
                tenant_id=principal.tenant_id,
                object_type="client_request",
                object_id=str(found.id),
                ip=client_request_ip(request),
                summary={"kind": payload.kind},
            )
    if not created:
        response.status_code = 200
    return _out(found, payload.kind)


@router.post(
    "/v1/client-requests/{request_id}/withdraw",
    response_model=ClientRequestOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Take back something you asked us for",
    description="Only while it waits. It may be asked again at once.",
    tags=["account"],
)
async def take_back_a_request(
    request_id: UUID, request: Request, principal: ClientOwner
) -> ClientRequestOut:
    assert principal.tenant_id is not None
    if principal.client_user_id is None:
        raise ProblemError.forbidden("Only the account's own people can take this back.")
    async with tenant_session(principal.tenant_id) as scoped:
        found = await requests_.take_back(
            scoped, tenant_id=principal.tenant_id, request_id=request_id
        )
        await write_audit(
            scoped,
            action="client_request.withdrawn",
            actor=principal,
            tenant_id=principal.tenant_id,
            object_type="client_request",
            object_id=str(found.id),
            ip=client_request_ip(request),
            summary={"kind": found.kind},
        )
    known = kind_of(found.kind)
    assert known is not None, "a waiting request is of a kind this build offers"
    return _out(found, known[0])


class OpenClientRequestOut(BaseModel):
    """One request an operator has to answer."""

    model_config = ConfigDict(extra="forbid")

    id: UUID
    tenant_id: UUID
    #: The client's name.
    name: str
    #: The kind's key, and what it is in words.
    kind: str
    title: str
    #: Which destination, call, address or service.
    subject: str | None
    note: str | None
    #: The person who asked: their name, else their email; null once they are gone.
    asked_by: str | None
    created_at: datetime
    #: `opens` and `applies`: a yes is all it takes. `work`: somebody does it, then marks it done.
    how: How
    #: What a yes does, or what to do first.
    then: str
    #: Where the work is done, in the operator console.
    admin_href: str | None
    #: A yes needs a sentence on what was checked.
    answer_required: bool


_SCAN = (
    "SELECT scanned_tenant_id, id, kind, subject_label, note, asked_by, created_at "
    "FROM open_client_request_scan()"
)
#: A closed account's request waits with the account: nobody there could use the answer.
_NAMES = "SELECT id, name FROM organizations WHERE id = ANY(:ids) AND status <> 'churned'"

#: A kind an older build offered: it can only be declined.
_UNKNOWN_THEN = "This version no longer offers it. Decline it and say what they can do instead."


async def open_requests(directory: AsyncSession) -> list[OpenClientRequestOut]:
    """Every open request, oldest first. The names are a second statement, so `organizations` is
    never read in the statement whose scan re-scopes the tenant GUC."""
    found = (await directory.execute(text(_SCAN))).all()
    names = {
        UUID(str(r[0])): str(r[1])
        for r in await directory.execute(text(_NAMES), {"ids": [row[0] for row in found]})
    }
    waiting: list[OpenClientRequestOut] = []
    for tenant, request_id, key, subject, note, asked_by, created_at in found:
        tenant_id = UUID(str(tenant))
        if tenant_id not in names:
            continue
        known = kind_of(str(key))
        spec = known[1] if known is not None else None
        path = spec.admin_path if spec is not None else None
        waiting.append(
            OpenClientRequestOut(
                id=UUID(str(request_id)),
                tenant_id=tenant_id,
                name=names[tenant_id],
                kind=str(key),
                title=spec.title if spec is not None else str(key),
                subject=subject,
                note=note,
                asked_by=asked_by,
                created_at=created_at,
                how=spec.how if spec is not None else "work",
                then=spec.then if spec is not None else _UNKNOWN_THEN,
                admin_href=None if path is None else f"/admin/tenants/{tenant_id}{path}",
                answer_required=spec.answer_required if spec is not None else False,
            )
        )
    return sorted(waiting, key=lambda w: w.created_at)


@router.get(
    "/v1/admin/client-requests",
    response_model=list[OpenClientRequestOut],
    openapi_extra=permission_meta("admin:tenants"),
    summary="What clients are asking us for, oldest first",
    description="Every open request. Approving or declining one takes it off this list.",
    tags=["admin"],
)
async def list_open_client_requests(
    directory: AdminSession, principal: Operator
) -> list[OpenClientRequestOut]:
    del principal
    return await open_requests(directory)


def answer_confirmation(request_id: UUID) -> str:
    """The `X-Confirm-Action` for a yes that lifts a guard (`Kind.guarded`)."""
    return f"approve_client_request:{request_id}"


class ApproveIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: What the client reads on its bell beside our yes; for some kinds, what was checked.
    answer: str | None = Field(default=None, max_length=CLIENT_REQUEST_TEXT_MAX)


class DeclineRequestIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: The client reads this, so it is written to them.
    reason: Annotated[
        str,
        StringConstraints(strip_whitespace=True, min_length=1, max_length=CLIENT_REQUEST_TEXT_MAX),
    ]


class AnsweredRequestOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    status: RequestStatus


@router.post(
    "/v1/admin/organizations/{org_id}/client-requests/{request_id}/approve",
    response_model=AnsweredRequestOut,
    openapi_extra=permission_meta("admin:tenants"),
    summary="Say yes to what a client asked for, or mark it done",
    description=(
        "Closes the open request. Where the kind opens something or makes a change, that happens "
        "in the same transaction. A kind that lifts a guard needs "
        "`X-Confirm-Action: approve_client_request:<request_id>` and a fresh second factor. 409 "
        "`client_request_not_open` when it was already answered."
    ),
    tags=["admin"],
)
async def approve_client_request(
    org_id: UUID,
    request_id: UUID,
    payload: ApproveIn,
    request: Request,
    principal: Operator,
    step_up: StepUpGate,
    x_confirm_action: Annotated[str | None, Header()] = None,
) -> AnsweredRequestOut:
    async with tenant_session(org_id) as scoped:
        waiting = await requests_.read_open(scoped, tenant_id=org_id, request_id=request_id)
        known = kind_of(waiting.kind) if waiting is not None else None
        if known is not None and known[1].guarded:
            step_up.require(x_confirm_action, answer_confirmation(request_id))
        done = await requests_.approve(
            scoped,
            tenant_id=org_id,
            request_id=request_id,
            admin_id=principal.user_id,
            answer=payload.answer,
        )
        await write_audit(
            scoped,
            action="client_request.approved",
            actor=principal,
            tenant_id=org_id,
            object_type="client_request",
            object_id=str(request_id),
            ip=client_request_ip(request),
            summary={"kind": done.kind},
        )
        if known is not None and known[1].audited_as is not None:
            action, object_type = known[1].audited_as
            await write_audit(
                scoped,
                action=action,
                actor=principal,
                tenant_id=org_id,
                object_type=object_type,
                object_id=done.subject or str(org_id),
                ip=client_request_ip(request),
                summary={"client_request": str(request_id)},
            )
    return AnsweredRequestOut(id=done.id, status=done.status)


@router.post(
    "/v1/admin/organizations/{org_id}/client-requests/{request_id}/decline",
    response_model=AnsweredRequestOut,
    openapi_extra=permission_meta("admin:tenants"),
    summary="Say no to what a client asked for, and why",
    description=(
        "Closes the open request; the client reads the reason on its bell. 409 "
        "`client_request_not_open` when it was already answered."
    ),
    tags=["admin"],
)
async def decline_client_request(
    org_id: UUID, request_id: UUID, payload: DeclineRequestIn, request: Request, principal: Operator
) -> AnsweredRequestOut:
    async with tenant_session(org_id) as scoped:
        declined = await requests_.decline(
            scoped,
            tenant_id=org_id,
            request_id=request_id,
            admin_id=principal.user_id,
            reason=payload.reason,
        )
        await write_audit(
            scoped,
            action="client_request.declined",
            actor=principal,
            tenant_id=org_id,
            object_type="client_request",
            object_id=str(request_id),
            ip=client_request_ip(request),
            summary={"kind": declined.kind},
        )
    return AnsweredRequestOut(id=declined.id, status=declined.status)


__all__ = [
    "AnsweredRequestOut",
    "ApproveIn",
    "ClientRequestIn",
    "ClientRequestOut",
    "ClientRequestsOut",
    "DeclineRequestIn",
    "OpenClientRequestOut",
    "answer_confirmation",
    "open_requests",
    "router",
]
