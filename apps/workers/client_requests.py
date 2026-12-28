"""Email every operator that a client asked us for something (D-1225).

Promised by `tenancy/client_requests.ask` through the outbox, in the transaction that opened the
request, keyed on the request, and sent the way the call-lines request is
(`workers/call_line_requests`): every live super admin and admin, with a button to the list where
it is answered. A request answered before the job runs is not announced. Logs carry ids and counts
only (hard rule 6).
"""

from __future__ import annotations

from typing import Any, Final
from uuid import UUID

from sqlalchemy import text

from apps.api.core.brand import PRODUCT
from apps.api.core.console_links import admin_client_requests_link
from apps.api.core.queue import job_try
from apps.api.db.session import tenant_session
from apps.api.tenancy.call_line_requests import requester_name
from apps.api.tenancy.client_request_kinds import Kind, kind_of
from apps.api.tenancy.client_requests import OPERATOR_NOTICE_JOB, ClientAsk, read_open
from apps.workers.call_line_requests import mail_operators
from apps.workers.email_render import OPERATOR_REASON, Email, product_email

JOB_NAME: Final = OPERATOR_NOTICE_JOB


def operator_email(
    *, business: str, slug: str, request: ClientAsk, kind: Kind, asked_by: str | None
) -> Email:
    facts = [("Client", f"{business} (/{slug})")]
    if request.subject_label:
        facts.append(("Which", request.subject_label))
    if asked_by:
        facts.append(("Asked by", asked_by))
    if request.note:
        facts.append(("Their note", request.note))
    return product_email(
        look="team_ask",
        subject=f"{PRODUCT}: {business} asks for: {kind.title}",
        preheader=kind.title,
        heading=f"{business} asks: {kind.title}",
        lines=[kind.then, "Or say no, with a reason they will read."],
        facts=facts,
        cta="Answer the request",
        url=admin_client_requests_link(),
        reason=OPERATOR_REASON,
    )


async def notify_client_request(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    request_id = UUID(str(payload["request_id"]))
    async with tenant_session(tenant_id) as session:
        org = (
            await session.execute(
                text("SELECT name, slug FROM organizations WHERE id = :tid"), {"tid": tenant_id}
            )
        ).first()
        request = await read_open(session, tenant_id=tenant_id, request_id=request_id)
        asked_by = (
            await requester_name(session, user_id=request.requested_by)
            if request is not None
            else None
        )
    if org is None:
        return "no_account"
    known = kind_of(request.kind) if request is not None else None
    if request is None or known is None:
        return "answered"
    return await mail_operators(
        operator_email(
            business=str(org[0]),
            slug=str(org[1]),
            request=request,
            kind=known[1],
            asked_by=asked_by,
        ),
        attempt=job_try(ctx),
        tenant_id=tenant_id,
        request_id=request_id,
    )


__all__ = ["JOB_NAME", "notify_client_request", "operator_email"]
