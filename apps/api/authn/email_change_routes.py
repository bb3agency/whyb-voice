"""`POST /v1/auth/client/email/change` and `/confirm`: a person moves their own login to another
email address (`authn/email_change.py`).

On the client realm's auth prefix beside `/password/change`, for that route's reasons: it changes
the caller's own login and names no account, and an operator's view-as session holds no client
cookie to reach it with. Neither answer carries an address (`scripts/check_redaction_exposure.py`);
the account page reads it from `GET /v1/me`.
"""

from __future__ import annotations

from fastapi import APIRouter, Request, Response
from pydantic import BaseModel, ConfigDict, EmailStr, Field

from apps.api.authn import email_change
from apps.api.authn.cookies import enforce_same_origin
from apps.api.authn.hashing import MAX_PASSWORD_CHARS, MIN_PASSWORD_CHARS
from apps.api.authn.routes import _authenticated, _require_enabled, _set_cookie
from apps.api.core.auth import client_request_ip

_REALM = email_change.REALM

router = APIRouter(prefix=f"/v1/auth/{_REALM}", tags=[f"auth-{_REALM}"])


class EmailChangeIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: The address to sign in with from now on.
    email: EmailStr
    current_password: str = Field(min_length=MIN_PASSWORD_CHARS, max_length=MAX_PASSWORD_CHARS)


class EmailChangeConfirmIn(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: The same address again: the code works for this one only.
    email: EmailStr
    code: str = Field(min_length=1, max_length=16)


class EmailChangedOut(BaseModel):
    model_config = ConfigDict(extra="forbid")

    #: Other devices signed out. This one stays signed in.
    revoked: int
    #: Google signed this login in until now and no longer does.
    google_unlinked: bool


@router.post(
    "/email/change",
    status_code=202,
    response_model=None,
    response_class=Response,
    summary="Ask to sign in with another email address",
    description=(
        "Takes the current password, emails the new address a six-digit code and tells the old "
        "one. Nothing changes until the code is entered. The answer is the same when the address "
        "already has a login; that address is told by email. Ask again for a new code, once a "
        "minute. Refused with `password_not_set` for a login that only uses Google."
    ),
)
async def request_email_change(payload: EmailChangeIn, request: Request) -> Response:
    _require_enabled()
    enforce_same_origin(request)
    verified = await _authenticated(request, _REALM)
    await email_change.ask_email_change(
        verified=verified,
        email=payload.email,
        current_password=payload.current_password,
        ip=client_request_ip(request),
    )
    return Response(status_code=202)


@router.post(
    "/email/confirm",
    response_model=EmailChangedOut,
    summary="Enter the code sent to the new address, and sign in with it from now on",
    description=(
        "Signs every other device out, unlinks Google and tells the old address. The account's "
        "billing address and its team's alert addresses do not change."
    ),
)
async def finish_email_change(
    payload: EmailChangeConfirmIn, request: Request, response: Response
) -> EmailChangedOut:
    _require_enabled()
    enforce_same_origin(request)
    verified = await _authenticated(request, _REALM)
    changed = await email_change.confirm_email_change(
        verified=verified,
        email=payload.email,
        code=payload.code,
        ip=client_request_ip(request),
    )
    # The session was rotated, so this browser needs its new token, as after a changed password.
    _set_cookie(response, request, _REALM, changed.session)
    return EmailChangedOut(revoked=changed.revoked_others, google_unlinked=changed.google_unlinked)


__all__ = ["EmailChangeConfirmIn", "EmailChangeIn", "EmailChangedOut", "router"]
