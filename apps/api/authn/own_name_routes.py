"""`POST /v1/auth/client/name`: a signed-in person sets the name their team sees.

The name is optional when a login is made, and the invitation page says it can be changed later.
Everything that names a person reads this one column: the team list, who a lead is with, who
invited somebody. On the client realm's auth prefix beside `/mobile-number`, for that route's
reasons: it changes the caller's own login, names no account, and an operator's view-as session
holds no client cookie to reach it with.
"""

from __future__ import annotations

from fastapi import APIRouter, Request
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import text

from apps.api.authn.cookies import enforce_same_origin
from apps.api.authn.routes import _authenticated, _require_enabled
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.db.session import untenanted_session
from apps.api.tenancy.models import PERSON_NAME_MAX

_REALM = "client"

AUDIT_ACTION = "auth.name_changed"

router = APIRouter(prefix=f"/v1/auth/{_REALM}", tags=[f"auth-{_REALM}"])


class OwnNameIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    name: str = Field(min_length=1, max_length=PERSON_NAME_MAX)


class OwnNameOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    changed: bool


@router.post(
    "/name",
    response_model=OwnNameOut,
    summary="Set the name your team sees, on your own login",
    description=(
        "Spaces are tidied. Refused with `own_name_blank` when nothing is left. The change is "
        "audited without the name, and shows on every account this login opens."
    ),
)
async def set_own_name(payload: OwnNameIn, request: Request) -> OwnNameOut:
    _require_enabled()
    enforce_same_origin(request)
    verified = await _authenticated(request, _REALM)
    name = " ".join(payload.name.split())
    if not name:
        raise ProblemError(
            kind="validation",
            code="own_name_blank",
            title="Enter your name",
            detail="Your team sees this name.",
            fields=[{"field": "name", "rule": "required", "message": "Enter your name."}],
        )
    async with untenanted_session() as session:
        changed = (
            await session.execute(
                text(
                    "UPDATE users SET name = :name, updated_at = now() "
                    "WHERE id = :uid AND name IS DISTINCT FROM :name RETURNING id"
                ),
                {"uid": verified.subject_id, "name": name},
            )
        ).first() is not None
        if changed:
            await write_audit(
                session,
                action=AUDIT_ACTION,
                actor=Principal(
                    realm="client", user_id=verified.subject_id, tenant_id=None, role=None
                ),
                object_type="auth_subject",
                object_id=str(verified.subject_id),
                ip=client_request_ip(request),
                summary={"by": "self"},
            )
    return OwnNameOut(changed=changed)


__all__ = ["AUDIT_ACTION", "OwnNameIn", "OwnNameOut", "router"]
