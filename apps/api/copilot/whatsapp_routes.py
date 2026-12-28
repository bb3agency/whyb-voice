"""Linking your own WhatsApp number to Pip, and the admin's count of who did (D-1320).

`GET/POST/DELETE /v1/copilot/whatsapp…` are one person's own link in the account they are in: an
owner cannot see or make a colleague's, because the proof is the colleague's phone.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Literal

from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, ConfigDict
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.copilot import whatsapp_links
from apps.api.copilot.consent import read_consent, require_consent
from apps.api.core.auth import client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import admin_db, db
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.settings import get_settings

router = APIRouter(prefix="/v1", tags=["copilot"])
admin_router = APIRouter(prefix="/v1/ops", tags=["ops"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]
CopilotUser = Annotated[Principal, Depends(requires("copilot:use", realm="client"))]

#: `not_available`: our switch is off or something it needs is not saved. `pip_off`: the account's
#: owner has not turned Pip on.
PipWhatsAppStatus = Literal["not_available", "pip_off", "not_linked", "linked"]


class PipWhatsAppOut(BaseModel):
    """Your own WhatsApp link to Pip in this account."""

    model_config = ConfigDict(extra="forbid")

    status: PipWhatsAppStatus
    #: Our number, to write to. Only while it answers.
    our_number: str | None = None
    #: Your linked number with its middle hidden.
    number: str | None = None
    linked_at: datetime | None = None
    #: The day you will be asked to link again.
    ends_at: datetime | None = None
    voice_notes: bool = False


class PipWhatsAppCodeOut(BaseModel):
    """A code to send to our number from your own WhatsApp. Works once, for ten minutes."""

    model_config = ConfigDict(extra="forbid")

    code: str
    our_number: str
    #: Opens WhatsApp at our chat with the code already typed.
    open_url: str
    expires_at: datetime


class PipWhatsAppAdminOut(BaseModel):
    """How many people use Pip on WhatsApp. Counts only: no number, no name, no message."""

    model_config = ConfigDict(extra="forbid")

    switched_on: bool
    #: Console settings still empty, by name. Pip answers there once this is empty and the switch
    #: is on.
    missing: list[str]
    people: int
    accounts: int
    #: Messages from the people linked now, since each linked.
    messages: int


async def _mine(session: AsyncSession, principal: Principal) -> PipWhatsAppOut:
    assert principal.tenant_id is not None and principal.user_id is not None
    if not whatsapp_links.is_on():
        return PipWhatsAppOut(status="not_available")
    if not (await read_consent(session, tenant_id=principal.tenant_id)).unmasked:
        return PipWhatsAppOut(status="pip_off")
    cfg = get_settings()
    link = await whatsapp_links.link_of(session, user_id=principal.user_id)
    return PipWhatsAppOut(
        status="not_linked" if link is None else "linked",
        our_number=cfg.pip_whatsapp_number,
        voice_notes=cfg.pip_whatsapp_voice_notes,
        number=None if link is None else link.masked,
        linked_at=None if link is None else link.linked_at,
        ends_at=None if link is None else link.expires_at,
    )


@router.get(
    "/copilot/whatsapp",
    response_model=PipWhatsAppOut,
    openapi_extra=permission_meta("copilot:use"),
    summary="Your own WhatsApp link to Pip in this account",
)
async def read_pip_whatsapp(session: Session, principal: CopilotUser) -> PipWhatsAppOut:
    return await _mine(session, principal)


@router.post(
    "/copilot/whatsapp/code",
    response_model=PipWhatsAppCodeOut,
    status_code=201,
    openapi_extra=permission_meta("copilot:use"),
    summary="A one-time code that links your WhatsApp number to Pip when you send it to us",
)
async def make_pip_whatsapp_code(session: Session, principal: CopilotUser) -> PipWhatsAppCodeOut:
    """The number is proved by where the code comes from, so none is typed here. A new code ends
    the one before it."""
    assert principal.tenant_id is not None and principal.user_id is not None
    number = get_settings().pip_whatsapp_number
    if not whatsapp_links.is_on() or number is None:
        raise ProblemError.business_rule(
            "pip_whatsapp_not_available",
            "Pip on WhatsApp is not available yet.",
            remediation="You can keep asking Pip here.",
        )
    await require_consent(session, tenant_id=principal.tenant_id)
    made = await whatsapp_links.new_code(tenant_id=principal.tenant_id, user_id=principal.user_id)
    return PipWhatsAppCodeOut(
        code=made.shown, our_number=number, open_url=made.open_url, expires_at=made.expires_at
    )


@router.delete(
    "/copilot/whatsapp",
    response_model=PipWhatsAppOut,
    openapi_extra=permission_meta("copilot:use"),
    summary="Unlink your WhatsApp number from Pip and forget the chat",
)
async def unlink_pip_whatsapp(
    session: Session, request: Request, principal: CopilotUser
) -> PipWhatsAppOut:
    """Works while our switch is off too: a person can always end their own link. Asking twice is
    the same as once."""
    assert principal.tenant_id is not None and principal.user_id is not None
    await whatsapp_links.drop_code(tenant_id=principal.tenant_id, user_id=principal.user_id)
    link = await whatsapp_links.link_of(session, user_id=principal.user_id)
    if link is not None:
        await whatsapp_links.end_link(
            session, link, "unlinked", actor=principal, ip=client_request_ip(request)
        )
    return await _mine(session, principal)


@admin_router.get(
    "/pip-whatsapp",
    response_model=PipWhatsAppAdminOut,
    openapi_extra=permission_meta("ops:manage"),
    summary="Pip on WhatsApp: whether it is on, what it still needs, and how many people use it",
)
async def read_pip_whatsapp_use(
    session: Annotated[AsyncSession, Depends(admin_db, scope="function")],
    _: Annotated[Principal, Depends(requires("ops:manage", realm="admin"))],
) -> PipWhatsAppAdminOut:
    row = (
        await session.execute(
            text(
                "SELECT COALESCE(sum(people), 0), count(*), COALESCE(sum(messages), 0) "
                "FROM pip_whatsapp_scan()"
            )
        )
    ).one()
    return PipWhatsAppAdminOut(
        switched_on=get_settings().pip_whatsapp_enabled,
        missing=list(whatsapp_links.missing_setup()),
        people=int(row[0]),
        accounts=int(row[1]),
        messages=int(row[2]),
    )


__all__ = [
    "PipWhatsAppAdminOut",
    "PipWhatsAppCodeOut",
    "PipWhatsAppOut",
    "admin_router",
    "router",
]
