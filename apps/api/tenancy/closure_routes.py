"""An owner closing their own account from the dashboard (Terms cl. 11, Refund Policy).

    GET  /v1/account-closure   what closing would do to this account, before anything is asked
    POST /v1/account-closure   close it now, after a code sent to the owner's own email

The act is `closing.close_and_tell`, the one an operator's closing is: the same 30 days, the same
email to every owner, the same way back. What differs is who may, and what they must show first:

* **An owner, as themselves.** `org:manage` is the owner's alone in the client realm, and
  `realm="client"` refuses one of our people viewing the account, who has the operator console for
  this. An API key opens no route under `/v1` and Pip has no tool for it.
* **A code typed for exactly this**, emailed to the address they sign in with and spent by the one
  request it was typed for (`core/stepup.ActionCode`), so neither a console left open, a replayed
  request nor a second press closes anything.
* **The business's name, typed**, and compared here as well as in the browser: somebody who owns
  two businesses closes the one they mean.

The window is not offered as a choice, unlike the operator's: a mistake here must always be
reversible, and somebody who wants everything erased at once can write to us.
"""

from __future__ import annotations

import unicodedata
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.plans import IST
from apps.api.core.auth import client_request_ip, requires, tenant_of
from apps.api.core.context import Principal
from apps.api.core.deps import db
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.rbac import permission_meta
from apps.api.core.stepup import ClientActionCode, client_confirmation
from apps.api.tenancy import closure
from apps.api.tenancy.closing import close_and_tell, forfeitable

log = get_logger(__name__)

router = APIRouter(prefix="/v1/account-closure", tags=["tenancy"])

Session = Annotated[AsyncSession, Depends(db, scope="function")]
Owner = Annotated[Principal, Depends(requires("org:manage", realm="client"))]
Tenant = Annotated[UUID, Depends(tenant_of)]

#: The action the code is typed for (`client_confirmation`): `close_own_account:<slug>`.
CLOSE_ACTION: Final = "close_own_account"

#: What the closing email and the console's closing page show as the reason.
OWNER_REASON: Final = "Closed by an owner of the account, from the dashboard."


class AccountClosurePreviewOut(BaseModel):
    """What closing this account now would do, for the page that asks."""

    model_config = ConfigDict(extra="forbid")

    #: The name to type before closing.
    business_name: str
    #: Agents that answer or call now, and stop.
    live_agents: int
    #: Numbers rented through us, given up before their next rent unless it is reopened first.
    rented_numbers: int
    #: Unused credit, lost on closing (D-699).
    forfeited_credit_inr: Decimal
    grace_days: int
    #: The IST day everything would be erased, if it were closed now.
    erase_on: date


class CloseOwnAccountIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: The business's name, as they typed it.
    typed_name: str = Field(min_length=1, max_length=200)


class OwnAccountClosedOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    closed_at: datetime
    #: The IST day everything is erased unless the account is reopened first.
    erase_on: date


def _asked_for(name: str) -> str:
    """A name as people type it: any case, any spacing, digits in any script."""
    plain = "".join(
        c if (digit := unicodedata.decimal(c, None)) is None else str(digit)
        for c in unicodedata.normalize("NFKC", name)
    )
    return " ".join(plain.casefold().split())


async def _name(session: AsyncSession, tenant_id: UUID) -> str:
    return str(
        (
            await session.execute(
                text("SELECT name FROM organizations WHERE id = :tid"), {"tid": tenant_id}
            )
        ).scalar_one()
    )


@router.get(
    "",
    response_model=AccountClosurePreviewOut,
    openapi_extra=permission_meta("org:manage"),
    summary="What closing this account would do (owner only)",
)
async def preview(session: Session, tenant_id: Tenant, _: Owner) -> AccountClosurePreviewOut:
    counts = (
        await session.execute(
            text(
                "SELECT (SELECT count(*) FROM agents WHERE status = 'live' "
                "AND deleted_at IS NULL), "
                "(SELECT count(*) FROM phone_numbers WHERE engine_owned AND released_at IS NULL)"
            )
        )
    ).one()
    return AccountClosurePreviewOut(
        business_name=await _name(session, tenant_id),
        live_agents=int(counts[0]),
        rented_numbers=int(counts[1]),
        forfeited_credit_inr=await forfeitable(session, tenant_id),
        grace_days=closure.GRACE_DAYS,
        erase_on=(datetime.now(UTC) + timedelta(days=closure.GRACE_DAYS)).astimezone(IST).date(),
    )


@router.post(
    "",
    response_model=OwnAccountClosedOut,
    openapi_extra=permission_meta("org:manage"),
    summary="Close this account now (owner only, after an emailed code)",
    description=(
        "Stops the account at once: its agents answer no more calls, nothing calls out and "
        "nobody can sign in to it. Unused credit is lost, rented numbers are given up before "
        "their next rent, and everything is erased after 30 days; every owner is emailed the "
        "date. Until then support can open it again. Needs the business's name as `typed_name` "
        "and a code emailed to the owner, entered for `X-Confirm-Action: "
        "close_own_account:<org slug>`; each code closes one account once. Refused for staff, "
        "for a view-as session and for an API key."
    ),
)
async def close_own_account(
    payload: CloseOwnAccountIn,
    session: Session,
    request: Request,
    principal: Owner,
    code: ClientActionCode,
    tenant_id: Tenant,
    x_confirm_action: Annotated[str | None, Header()] = None,
) -> OwnAccountClosedOut:
    # The name before the code, so a slip in typing does not cost them the code.
    if _asked_for(payload.typed_name) != _asked_for(await _name(session, tenant_id)):
        raise ProblemError(
            kind="validation",
            code="account_name_mismatch",
            title="That is not this business's name",
            detail="Nothing was closed. Type the name exactly as the page shows it.",
            fields=[{"field": "typed_name", "rule": "match", "message": "Type the name shown."}],
        )
    await code.require(x_confirm_action, client_confirmation(request, CLOSE_ACTION))
    try:
        closed = await close_and_tell(
            session,
            tenant_id=tenant_id,
            actor=principal,
            reason=OWNER_REASON,
            ip=client_request_ip(request),
        )
    except ProblemError as refused:
        # The same refusals an operator meets, whose words send them to pages only they have.
        raise ProblemError.conflict(
            refused.code,
            "This account cannot be closed from here. Nothing was changed.",
            remediation="Please contact us and we will close it for you.",
        ) from refused
    log.warning("account_closed_by_owner", extra={"tenant_id": str(tenant_id)})
    record = closed.record
    assert record.closed_at is not None and record.erase_after is not None
    return OwnAccountClosedOut(
        closed_at=record.closed_at, erase_on=record.erase_after.astimezone(IST).date()
    )


__all__ = ["CLOSE_ACTION", "OWNER_REASON", "router"]
