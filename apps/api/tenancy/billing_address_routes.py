"""The account's billing address, changed by an owner (D-1232).

    GET  /v1/billing-address          the address, whether our emails reach it, and a change waiting
    POST /v1/billing-address          email a code to a new one
    POST /v1/billing-address/resend   email it another
    POST /v1/billing-address/confirm  use it, once its code is entered

An owner, as themselves: `realm="client"` refuses one of our people viewing the account, who has
the operator console for this. Asking for the change needs a code typed for exactly this and sent
to the owner's own login, as the operator's change needs a second factor: it moves where the
account's invoices and warnings go. Pip has no tool for it and says where it is.
"""

from __future__ import annotations

from datetime import datetime
from typing import Annotated, Final, Literal
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, ConfigDict, EmailStr, Field
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.auth import client_request_ip, requires, tenant_of
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.rbac import permission_meta
from apps.api.core.stepup import ClientActionCode, client_confirmation
from apps.api.notifications.email_events import REASONS
from apps.api.tenancy import billing_address

router = APIRouter(prefix="/v1/billing-address", tags=["tenancy"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]
Owner = Annotated[Principal, Depends(requires("org:manage", realm="client"))]
Tenant = Annotated[UUID, Depends(tenant_of)]

#: The action the code is typed for (`client_confirmation`): `change_billing_address:<slug>`.
CHANGE_ACTION: Final = "change_billing_address"


class PendingBillingAddressOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: The new address, waiting for the code we emailed to it.
    address: str
    sent_at: datetime
    expires_at: datetime


class BillingAddressOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: None when the account has none.
    address: str | None
    #: Why our emails to it do not arrive (`EmailHealthOut` says the same of every address), or
    #: None when nothing is wrong.
    problem: Literal["bounced", "spam", "blocked"] | None
    #: It belongs to somebody who was taken off this account.
    left_the_team: bool
    pending: PendingBillingAddressOut | None


class BillingAddressIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    address: EmailStr = Field(max_length=254)


class BillingAddressCodeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    code: str = Field(min_length=4, max_length=12)


async def _out(session: AsyncSession, tenant_id: UUID) -> BillingAddressOut:
    held = await billing_address.read(session, tenant_id=tenant_id)
    return BillingAddressOut(
        address=held.address,
        problem=REASONS[held.blocked] if held.blocked else None,
        left_the_team=held.left_the_team,
        pending=None
        if held.pending is None
        else PendingBillingAddressOut(
            address=held.pending.address,
            sent_at=held.pending.sent_at,
            expires_at=held.pending.expires_at,
        ),
    )


@router.get(
    "",
    response_model=BillingAddressOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Where this account's billing goes, and any change waiting for its code (owner only)",
)
async def read_billing_address(session: Session, tenant_id: Tenant, _: Owner) -> BillingAddressOut:
    return await _out(session, tenant_id)


@router.post(
    "",
    response_model=BillingAddressOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Email a code to a new billing address (owner only, after an emailed code)",
    description=(
        "Nothing changes until the code is entered at `/confirm`, within 30 minutes. Needs a "
        "code emailed to the owner's own login, entered for `X-Confirm-Action: "
        "change_billing_address:<org slug>`. Refused for an address our emails were stopped to "
        "(`email_address_not_confirmed`), within a minute of the last code "
        "(`billing_code_just_sent`) and after five in an hour (`billing_codes_too_many`)."
    ),
)
async def ask_billing_address(
    payload: BillingAddressIn,
    session: Session,
    request: Request,
    code: ClientActionCode,
    tenant_id: Tenant,
    _: Owner,
    x_confirm_action: Annotated[str | None, Header()] = None,
) -> BillingAddressOut:
    await code.require(x_confirm_action, client_confirmation(request, CHANGE_ACTION))
    await billing_address.ask(session, tenant_id=tenant_id, address=str(payload.address))
    return await _out(session, tenant_id)


@router.post(
    "/resend",
    response_model=BillingAddressOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Email the waiting billing address another code (owner only)",
)
async def resend_billing_address_code(
    session: Session, tenant_id: Tenant, _: Owner
) -> BillingAddressOut:
    await billing_address.ask_again(session, tenant_id=tenant_id)
    return await _out(session, tenant_id)


@router.post(
    "/confirm",
    response_model=BillingAddressOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Use the new billing address, once its code is entered (owner only)",
    description=(
        "From then on invoices, receipts and account emails use it; an invoice already issued "
        "keeps the address it was issued with. The replaced address is told."
    ),
)
async def confirm_billing_address(
    payload: BillingAddressCodeIn,
    session: Session,
    request: Request,
    principal: Owner,
    tenant_id: Tenant,
) -> BillingAddressOut:
    await billing_address.confirm(
        session,
        tenant_id=tenant_id,
        code=payload.code,
        actor=principal,
        ip=client_request_ip(request),
    )
    return await _out(session, tenant_id)


__all__ = ["CHANGE_ACTION", "router"]
