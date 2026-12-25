"""The two WhatsApps to a client's callers, on the client's screens: their switches, what stops
each one now, and where its words live when the client uses a pasted key (`caller_messages`,
D-1152)."""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request
from pydantic import Field, field_validator
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.core.auth import assert_view_as_may, client_request_ip, requires
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.core.stepup import ClientActionCode, client_confirmation
from apps.api.whatsapp import caller_messages as cm
from apps.api.whatsapp import save_number_notice

router = APIRouter(prefix="/v1/whatsapp/caller-messages", tags=["whatsapp"])
Session = Annotated[AsyncSession, Depends(db, scope="function")]
Reader = Annotated[Principal, Depends(requires("org:read"))]
Writer = Annotated[Principal, Depends(requires("org:manage"))]
ConfirmAction = Annotated[str | None, Header(alias="X-Confirm-Action")]

#: The client confirmation verbs (`<verb>:<org slug>`, D-730).
SWITCH_ACTION: Final[dict[cm.CallerMessage, str]] = {
    "missed_call": "missed_call_message",
    "save_number": "save_number_message",
}


class CallerMessageWordsOut(Strict):
    language: str
    body: str


class CallerMessageKeyOut(Strict):
    id: UUID
    kind: str
    label: str


class CallerMessageProviderOut(Strict):
    """Where the owner set the message up, when they use a pasted key."""

    kind: cm.Provider
    credential_id: UUID
    template: str
    language: str
    phone_number_id: str | None


class CallerMessageLastOut(Strict):
    at: datetime
    sent: bool
    #: Our code for why it did not go.
    reason: str | None


class CallerMessageOut(Strict):
    message: cm.CallerMessage
    enabled: bool
    state: cm.State
    #: Whether anybody gets it now.
    sends: bool
    #: Why English callers get nothing while others do, or null.
    english: cm.State | None
    #: The languages it can go out in now.
    languages: list[str]
    #: The words, with `{{1}}`-style blanks, and what each blank holds.
    words: list[CallerMessageWordsOut]
    blanks: list[str]
    suggested_name: str
    keys: list[CallerMessageKeyOut]
    provider: CallerMessageProviderOut | None
    last: CallerMessageLastOut | None


class CallerMessagesOut(Strict):
    messages: list[CallerMessageOut]


class CallerMessageSwitchIn(Strict):
    enabled: bool


class CallerMessageProviderIn(Strict):
    credential_id: UUID
    template: str = Field(min_length=1, max_length=512)
    language: str = Field(min_length=2, max_length=16)
    phone_number_id: str | None = Field(default=None, max_length=64, pattern=r"^[0-9]+$")

    @field_validator("phone_number_id", mode="before")
    @classmethod
    def _blank_is_none(cls, value: object) -> object:
        return value.strip() or None if isinstance(value, str) else value

    @field_validator("template")
    @classmethod
    def _one_line(cls, value: str) -> str:
        named = " ".join(value.split())
        if not named:
            raise ValueError("give the name it has at your provider")
        return named


async def _one(session: AsyncSession, message: cm.CallerMessage) -> CallerMessageOut:
    ready = await cm.readiness(session, message)
    written = cm.standard(message)
    chosen = await cm.provider_choice(session, message) if ready.account is None else None
    last = await cm.last_try(session, message)
    return CallerMessageOut(
        message=message,
        enabled=await cm.read_switch(session, message),
        state=ready.state,
        sends=bool(ready.routes),
        english=ready.english,
        languages=[route.language for route in ready.routes],
        words=[
            CallerMessageWordsOut(language=language, body=body)
            for language, body in written.bodies.items()
        ],
        blanks=list(written.variables),
        suggested_name=written.name,
        keys=[
            CallerMessageKeyOut(id=key.id, kind=key.kind, label=key.label)
            for key in (await cm.keys(session) if ready.account is None else [])
        ],
        provider=CallerMessageProviderOut(
            kind=chosen.provider,
            credential_id=chosen.credential_id,
            template=chosen.template,
            language=chosen.language,
            phone_number_id=chosen.phone_number_id,
        )
        if chosen is not None
        else None,
        last=CallerMessageLastOut(at=last.at, sent=last.sent, reason=last.reason)
        if last is not None
        else None,
    )


@router.get(
    "",
    response_model=CallerMessagesOut,
    openapi_extra=permission_meta("org:read"),
    summary="The two WhatsApps to your callers: whether each is on and can go out",
)
async def read_caller_messages(session: Session, _: Reader) -> CallerMessagesOut:
    return CallerMessagesOut(messages=[await _one(session, m) for m in cm.CALLER_MESSAGES])


@router.put(
    "/{message}",
    response_model=CallerMessageOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Switch one WhatsApp to your callers on or off",
)
async def switch_caller_message(
    message: cm.CallerMessage,
    payload: CallerMessageSwitchIn,
    session: Session,
    principal: Writer,
    request: Request,
    code: ClientActionCode,
    x_confirm_action: ConfirmAction = None,
) -> CallerMessageOut:
    # A code typed for this act: it decides whether the business's callers are messaged.
    await code.require(x_confirm_action, client_confirmation(request, SWITCH_ACTION[message]))
    assert principal.tenant_id is not None
    changed = await cm.write_switch(
        session, message, tenant_id=principal.tenant_id, enabled=payload.enabled
    )
    await write_audit(
        session,
        actor=principal,
        action="whatsapp.caller_message_switched",
        tenant_id=principal.tenant_id,
        object_type="organization",
        object_id=str(principal.tenant_id),
        ip=client_request_ip(request),
        summary={"message": message, "enabled": payload.enabled, "changed": changed},
    )
    return await _one(session, message)


@router.post(
    "/{message}/send-again",
    response_model=CallerMessageOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Send one of these messages to Meta again after it was deleted there or never arrived",
)
async def send_caller_message_again(
    message: cm.CallerMessage, session: Session, principal: Writer, request: Request
) -> CallerMessageOut:
    assert principal.tenant_id is not None
    # A template goes out in the business's name, so its owner sends it (D-587).
    assert_view_as_may(principal, "integrations.connect")
    await cm.send_again(session, message, tenant_id=principal.tenant_id)
    await write_audit(
        session,
        actor=principal,
        action="whatsapp.caller_message_sent_again",
        tenant_id=principal.tenant_id,
        object_type="organization",
        object_id=str(principal.tenant_id),
        ip=client_request_ip(request),
        summary={"message": message},
    )
    return await _one(session, message)


@router.post(
    "/save_number/charge-read",
    status_code=204,
    openapi_extra=permission_meta("org:manage"),
    summary="The owner has read that Meta charges them for the save-our-number message",
)
async def read_save_number_charge(session: Session, principal: Writer, request: Request) -> None:
    assert principal.tenant_id is not None
    # It is the owner's card, so the owner says so (D-587).
    assert_view_as_may(principal, "integrations.connect")
    if await save_number_notice.settle(session):
        await write_audit(
            session,
            actor=principal,
            action="whatsapp.save_number_charge_read",
            tenant_id=principal.tenant_id,
            object_type="organization",
            object_id=str(principal.tenant_id),
            ip=client_request_ip(request),
            summary={},
        )


@router.put(
    "/{message}/provider",
    response_model=CallerMessageOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Say under which name you added this message at your WhatsApp provider",
)
async def set_caller_message_provider(
    message: cm.CallerMessage,
    payload: CallerMessageProviderIn,
    session: Session,
    principal: Writer,
    request: Request,
) -> CallerMessageOut:
    assert principal.tenant_id is not None
    # Like every other part of the owner's WhatsApp connection (D-587).
    assert_view_as_may(principal, "integrations.connect")
    await cm.set_provider(
        session,
        message,
        tenant_id=principal.tenant_id,
        credential_id=payload.credential_id,
        template=payload.template,
        language=payload.language,
        phone_number_id=payload.phone_number_id,
    )
    await write_audit(
        session,
        actor=principal,
        action="whatsapp.caller_message_provider_set",
        tenant_id=principal.tenant_id,
        object_type="integration_credential",
        object_id=str(payload.credential_id),
        ip=client_request_ip(request),
        summary={"message": message, "language": payload.language},
    )
    return await _one(session, message)


__all__ = ["SWITCH_ACTION", "router"]
