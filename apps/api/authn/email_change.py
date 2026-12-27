"""A signed-in person moves their login to another email address. Client realm only.

Two calls, after OWASP's "Changing A User's Registered Email Address" (Authentication Cheat
Sheet, github.com/OWASP/CheatSheetSeries, read 27 Dec 2026):

1. `ask_email_change`: the current password, then a six-digit code to the NEW address and a word
   to the old one that this was asked. Nothing about the login changes.
2. `confirm_email_change`: the code. The address changes, and in the same transaction every other
   session ends, the reset links already mailed to the old address stop working and Google is
   unlinked.

DIFFERENT FROM OWASP: for a login without a second factor it wants the OLD address to confirm
too. The usual reason to change is that the old mailbox is gone, so the old address is told twice
instead, the first time while choosing a new password still stops the change (it ends the session
that asked).

THE LOGIN IS THE SAME ROW, so memberships, API keys, connections and the approval of automatic
top-ups, all of which hang on `users.id`, go on as they were. An account's billing address and its
team's alert addresses are separate settings and are left alone. What needs a code from the
login's mailbox waits a day (`service._refuse_right_after_email_change`).

GOOGLE IS UNLINKED because the link is keyed on Google's own id, not on the address: the holder of
the old mailbox would go on signing in with it. The person has a password (it was just asked for),
and Google for the new address links itself at its first sign-in.

THE CODE IS KEYED ON (login, new address), so it needs no column for the address being proved, and
a code mailed to one address can move no login to another. An address that already has a login is
told so by email and the caller is not (as at sign-up, `registration.py`): the answer would
otherwise say who has an account.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.authn import otp, tokens
from apps.api.authn.credentials import authenticate_subject
from apps.api.authn.locks import lock_subject_credentials
from apps.api.authn.service import (
    EMAIL_CHANGED_AUDIT,
    _audit,
    _code_refused,
    _enqueue_auth_email,
    _equalise,
    _hold_resend_cooldown,
    _invalid_credentials,
    _wrong_current_password,
    require_password,
    tell_account_changed,
)
from apps.api.authn.sessions import (
    IssuedSession,
    VerifiedSession,
    revoke_subject_sessions,
    rotate_session,
)
from apps.api.authn.subjects import load_subject, resolve_by_email
from apps.api.authn.throttle import (
    EMAIL_CHANGE_BUDGET,
    OTP_BUDGET,
    clear,
    clear_password,
    pseudo_subject,
    reserve,
    reserve_password,
)
from apps.api.compliance.audit import write_audit
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.result import rowcount_of
from apps.api.db.session import credential_session
from apps.api.notifications.email_events import blocked_among

log = get_logger(__name__)

REALM: Final = "client"
#: The purpose that says "a newly claimed address"; what it is claimed for is in the subject.
PURPOSE: Final = "email_verify"

ASKED_AUDIT: Final = "auth.email_change_asked"


@dataclass(frozen=True, slots=True)
class EmailChange:
    session: IssuedSession
    revoked_others: int
    #: Google signed this login in until now, and no longer does.
    google_unlinked: bool


def _claim(user_id: UUID, address: str) -> UUID:
    """Whom a code is for: this login, moving to this address."""
    return pseudo_subject(REALM, f"email-change:{user_id}:{address}")


def _unchanged() -> ProblemError:
    return ProblemError(
        kind="validation",
        code="email_unchanged",
        title="You already sign in with this address",
        detail="Enter the address you want to use instead.",
        fields=[{"field": "email", "rule": "changed", "message": "must differ"}],
    )


def _undeliverable() -> ProblemError:
    return ProblemError(
        kind="validation",
        code="email_undeliverable",
        title="Our emails do not reach this address",
        detail="Earlier emails to it came back, so a code would not arrive.",
        remediation="Use another address, or contact us.",
        fields=[{"field": "email", "rule": "deliverable", "message": "emails came back"}],
    )


def _taken() -> ProblemError:
    return ProblemError.conflict(
        "email_taken",
        "This address already has a WHYB Voice login.",
        remediation="Use another address, or sign in with this one.",
    )


async def _still_open(session: AsyncSession, *, claim: UUID, at: datetime) -> bool:
    """A code for this change is out and has not run out: asking again is a resend."""
    return (
        await session.execute(
            text(
                "SELECT 1 FROM auth_otp_challenges WHERE realm = :realm AND subject_id = :sub "
                "AND purpose = :purpose AND consumed_at IS NULL AND expires_at > :at"
            ),
            {"realm": REALM, "sub": claim, "purpose": PURPOSE, "at": at},
        )
    ).first() is not None


async def ask_email_change(
    *,
    verified: VerifiedSession,
    email: str,
    current_password: str,
    ip: str | None,
    now: datetime | None = None,
) -> None:
    """Prove the person, then mail the new address its code and the old one a word."""
    user_id = verified.subject_id
    at = now or datetime.now(UTC)
    address = email.strip()
    subject = await load_subject(REALM, user_id)
    if subject is None:
        raise _invalid_credentials()
    await require_password(REALM, user_id)

    attempt = await reserve_password(realm=REALM, subject_id=user_id, source=ip)
    async with credential_session() as session:
        ok = await authenticate_subject(
            session, realm=REALM, subject_id=user_id, password=current_password, now=at
        )
    if not ok:
        await _audit(action="auth.email_change_failed", realm=REALM, subject_id=user_id, ip=ip)
        await _equalise(attempt)
        raise _wrong_current_password()
    await clear_password(realm=REALM, subject_id=user_id, source=ip)

    if address.lower() == subject.email.strip().lower():
        raise _unchanged()
    # Each code is an email from our domain to an address somebody typed.
    await reserve(EMAIL_CHANGE_BUDGET, realm=REALM, subject_id=user_id)
    holder = await resolve_by_email(REALM, address)
    claim = _claim(user_id, address)
    async with credential_session() as session:
        if await blocked_among(session, [address]):
            raise _undeliverable()
        await _hold_resend_cooldown(session, purpose=PURPOSE, realm=REALM, subject_id=claim, at=at)
        asked_before = await _still_open(session, claim=claim, at=at)
        issued = await otp.issue_challenge(
            session, purpose=PURPOSE, realm=REALM, subject_id=claim, now=at
        )
        if holder is None:
            await _enqueue_auth_email(
                session, kind="otp_email_change", realm=REALM, to=address, secret=issued.code
            )
        else:
            await tell_account_changed(
                session, kind="email_change_taken", realm=REALM, to=holder.email
            )
        if not asked_before:
            await tell_account_changed(
                session, kind="email_change_asked", realm=REALM, to=subject.email
            )
    await _audit(action=ASKED_AUDIT, realm=REALM, subject_id=user_id, ip=ip)


async def confirm_email_change(
    *,
    verified: VerifiedSession,
    email: str,
    code: str,
    ip: str | None,
    now: datetime | None = None,
) -> EmailChange:
    """Spend one guess at the code; on success the login has the new address."""
    user_id = verified.subject_id
    at = now or datetime.now(UTC)
    address = email.strip()
    subject = await load_subject(REALM, user_id)
    if subject is None:
        raise _invalid_credentials()

    attempt = await reserve(OTP_BUDGET, realm=REALM, subject_id=user_id)
    async with credential_session() as session:
        outcome = await otp.check_challenge(
            session,
            purpose=PURPOSE,
            realm=REALM,
            subject_id=_claim(user_id, address),
            code=code,
            now=at,
        )
    if outcome != "accepted":
        await _equalise(attempt)
        raise _code_refused(outcome, code="invalid_code")
    await clear(OTP_BUDGET, realm=REALM, subject_id=user_id)

    try:
        async with credential_session() as session:
            await lock_subject_credentials(session, realm=REALM, subject_id=user_id)
            before = await session.scalar(
                text(
                    "SELECT email FROM users WHERE id = :uid AND deactivated_at IS NULL FOR UPDATE"
                ),
                {"uid": user_id},
            )
            if before is None:
                raise _invalid_credentials()
            await session.execute(
                text(
                    "UPDATE users SET email = :email, email_verified_at = :at, updated_at = :at "
                    "WHERE id = :uid"
                ),
                {"uid": user_id, "email": address, "at": at},
            )
            unlinked = rowcount_of(
                await session.execute(
                    text("DELETE FROM auth_identities WHERE realm = :realm AND subject_id = :uid"),
                    {"realm": REALM, "uid": user_id},
                )
            )
            # Mailed to the old address, and each one can still choose this login's password.
            await tokens.invalidate_outstanding(
                session, purpose="password_reset", realm=REALM, subject_id=user_id, now=at
            )
            rotated = await rotate_session(session, verified=verified, now=at)
            revoked = await revoke_subject_sessions(
                session,
                realm=REALM,
                subject_id=user_id,
                except_session_id=rotated.session_id,
                now=at,
            )
            await tell_account_changed(session, kind="email_changed", realm=REALM, to=str(before))
            # In this transaction, unlike the other audits here: the day's wait reads this row.
            await write_audit(
                session,
                action=EMAIL_CHANGED_AUDIT,
                actor_type="user",
                object_type="auth_subject",
                object_id=str(user_id),
                ip=ip,
                summary={"by": "self", "revoked": revoked, "google_unlinked": unlinked > 0},
            )
    except IntegrityError as exc:
        # `uq_users_email_lower`: a login took the address while its code was on the way.
        raise _taken() from exc
    # Ids only (hard rule 6).
    log.info("own_email_changed", extra={"user_id": str(user_id), "google_unlinked": unlinked > 0})
    return EmailChange(session=rotated, revoked_others=revoked, google_unlinked=unlinked > 0)


__all__ = ["ASKED_AUDIT", "EmailChange", "ask_email_change", "confirm_email_change"]
