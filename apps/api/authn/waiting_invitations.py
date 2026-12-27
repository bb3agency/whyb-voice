"""`/v1/auth/client/invitations`: a signed-in person sees who invited them, and joins.

Somebody invited to a business may sign up on the website instead of opening the link in the
email. They then stood before "set up your business" and made a second, empty one, with no word
that a business was waiting for them. This page's read tells them, and one press joins.

JOINING NEEDS NO LINK because the link proves one thing, that its holder reads the invited
mailbox, and a login whose address is verified has shown that already (a sign-up code, Google's
word, or a redeemed invitation). A login whose address is NOT verified is shown nothing and can
join nothing (D-185: anybody can type an address). `invited_address_session` reads the rows; the
join itself is `invitations.join_as`, the door the Google sign-in uses.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final
from uuid import UUID

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text

from apps.api.admin.service import invitation_unusable
from apps.api.authn import invitations
from apps.api.authn.cookies import enforce_same_origin
from apps.api.authn.routes import _authenticated, _require_enabled
from apps.api.authn.subjects import load_subject
from apps.api.core.auth import client_request_ip
from apps.api.core.logging import get_logger
from apps.api.db.session import invited_address_session, tenant_session

log = get_logger(__name__)

_REALM = "client"
#: Each one costs a read in its own client. A person waited for by more joins these first.
MAX_WAITING: Final = 5

router = APIRouter(prefix=f"/v1/auth/{_REALM}/invitations", tags=[f"auth-{_REALM}"])


@dataclass(frozen=True, slots=True)
class _Waiting:
    invitation_id: UUID
    tenant_id: UUID
    role: str
    token_hash: str


class WaitingInvitationOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    id: UUID
    business: str
    role: str
    #: The teammate who sent it, by the name their team sees; null when we did, or they have none.
    invited_by: str | None


class WaitingInvitationsOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    invitations: list[WaitingInvitationOut] = Field(max_length=MAX_WAITING)


class JoinedOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    slug: str
    role: str


async def _proved_address(user_id: UUID) -> str | None:
    subject = await load_subject(_REALM, user_id)
    if subject is None or subject.email_verified_at is None:
        return None
    return subject.email


async def _waiting_for(address: str) -> list[_Waiting]:
    """Live invitations to this address, newest first."""
    async with invited_address_session(address) as session:
        rows = await session.execute(
            text(
                "SELECT id, tenant_id, role, token_hash FROM invitations "
                "WHERE lower(btrim(email)) = :address AND used_at IS NULL AND expires_at > now() "
                "ORDER BY last_sent_at DESC, id LIMIT :limit"
            ),
            {"address": address.strip().lower(), "limit": MAX_WAITING},
        )
        return [_Waiting(row[0], row[1], str(row[2]), str(row[3])) for row in rows]


async def _described(waiting: _Waiting, *, user_id: UUID) -> WaitingInvitationOut | None:
    """None for a business that has closed or that they are in already."""
    async with tenant_session(waiting.tenant_id) as session:
        row = (
            await session.execute(
                text(
                    "SELECT o.name, u.name FROM invitations i "
                    "JOIN organizations o ON o.id = i.tenant_id "
                    "LEFT JOIN users u ON u.id = i.created_by "
                    "WHERE i.id = :id AND o.deleted_at IS NULL AND o.status <> 'churned' "
                    "AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.user_id = :uid)"
                ),
                {"id": waiting.invitation_id, "uid": user_id},
            )
        ).first()
    if row is None:
        return None
    return WaitingInvitationOut(
        id=waiting.invitation_id, business=str(row[0]), role=waiting.role, invited_by=row[1]
    )


@router.get(
    "",
    response_model=WaitingInvitationsOut,
    summary="Businesses that invited your login's address and wait for you to join",
)
async def waiting_invitations(request: Request) -> WaitingInvitationsOut:
    _require_enabled()
    verified = await _authenticated(request, _REALM)
    address = await _proved_address(verified.subject_id)
    if address is None:
        return WaitingInvitationsOut(invitations=[])
    described = [
        await _described(one, user_id=verified.subject_id) for one in await _waiting_for(address)
    ]
    return WaitingInvitationsOut(invitations=[one for one in described if one is not None])


@router.post(
    "/{invitation_id}/join",
    response_model=JoinedOut,
    summary="Join a business that invited your login's address, without the emailed link",
    description=(
        "Works only for an invitation to the signed-in person's own verified address, and uses it "
        "up, so the emailed link stops working. Refused with `invitation_invalid` when it was "
        "used, withdrawn or has run out."
    ),
)
async def join_waiting(invitation_id: UUID, request: Request) -> JoinedOut:
    _require_enabled()
    enforce_same_origin(request)
    verified = await _authenticated(request, _REALM)
    address = await _proved_address(verified.subject_id)
    waiting = await _waiting_for(address) if address is not None else []
    mine = next((one for one in waiting if one.invitation_id == invitation_id), None)
    if address is None or mine is None:
        raise invitation_unusable()
    joined = await invitations.join_as(
        user_id=verified.subject_id,
        email=address,
        tenant_id=mine.tenant_id,
        token_hash=mine.token_hash,
        invited_as=mine.role,
        ip=client_request_ip(request),
        method="signed_in",
    )
    log.info(
        "invitation_joined_signed_in",
        extra={"user_id": str(verified.subject_id), "tenant_id": str(joined.tenant_id)},
    )
    return JoinedOut(slug=joined.slug, role=joined.role)


__all__ = ["MAX_WAITING", "JoinedOut", "WaitingInvitationOut", "WaitingInvitationsOut", "router"]
