"""The owners of an account closed for abuse may not open another one.

An operator ticks it on the closing, or on the client's closing page later (an owner who sees a
closing coming can close the account themselves first). From then on opening a business is refused
to that login and to that email address, whichever way they come: the emailed code, Google, a
sign-in they already had, an invitation to be an owner, or being made one where they are staff.
Being staff in somebody else's business is not opening one, and is left alone.

**WHAT IS KEPT IS NOT THE ADDRESS.** `signup_blocks.subject_ref` is an HMAC of the login's id or
the address, under a key derived from `PLATFORM_KEK`, which this database does not hold: the
construction of `compliance/caller_ref.py`, with an `info` of its own so neither can be mistaken for
the other. It is why the row can outlive the account's erasure: nobody can read an address out of
it, and it answers one question, about an address somebody has just given us. The tenant is not in
the MAC, as it is there, because the question here is asked before there is a tenant.

A lookup tries every key generation (`KekRing.all_keys`), so a rotation does not lift a block.
Dropping a retired key does, for the blocks made under it; `in_force` says so, and the operator
can block again.

**WHO IS TOLD.** The refusal goes only to somebody who has proved the address: after the emailed
code, on Google's word for it, in a session, or holding a link mailed to it. The public form that
asks for a code answers as it always does. An operator is told when they invite one.
"""

from __future__ import annotations

import hashlib
import hmac
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.authn.hashing import derived_ring
from apps.api.compliance.caller_ref import ring_covers
from apps.api.core.envelope import kek_ring
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of
from apps.api.db.session import admin_session, credential_session

log = get_logger(__name__)

REF_INFO: Final = b"whyb/signup-block/v1"

BlockKind = Literal["login", "email"]


def _refs(kind: BlockKind, value: str) -> list[str]:
    """The reference under every key generation, newest first."""
    said = kind.encode() + b"\x00" + value.strip().lower().encode()
    return [
        hmac.new(key, said, hashlib.sha256).hexdigest()
        for key in derived_ring(REF_INFO, kek_ring())
    ]


async def block_owners(session: AsyncSession, *, tenant_id: UUID) -> int:
    """Block everybody who owns this account now, by login and by address. On the tenant's own
    session; does not commit. Returns how many references are new."""
    owners = (
        await session.execute(
            text(
                "SELECT u.id, u.email FROM memberships m JOIN users u ON u.id = m.user_id "
                "WHERE m.role = 'owner'"
            )
        )
    ).all()
    kek_id = kek_ring().all_keys[0].kek_id
    added = 0
    for user_id, email in owners:
        subjects: tuple[tuple[BlockKind, str], ...] = (("login", str(user_id)), ("email", email))
        for kind, value in subjects:
            added += rowcount_of(
                await session.execute(
                    text(
                        "INSERT INTO signup_blocks (id, tenant_id, kind, subject_ref, kek_id) "
                        "VALUES (:id, :tid, :kind, :ref, :kek) ON CONFLICT DO NOTHING"
                    ),
                    {
                        "id": uuid7(),
                        "tid": tenant_id,
                        "kind": kind,
                        "ref": _refs(kind, value)[0],
                        "kek": kek_id,
                    },
                )
            )
    return added


async def lift(session: AsyncSession, *, lifted_by: UUID | None) -> int:
    """Let the owners of this session's account open one again. Returns how many references it
    lifted; `lifted_by` is the operator, or None when reopening the account did it."""
    return rowcount_of(
        await session.execute(
            text(
                "UPDATE signup_blocks SET lifted_at = now(), lifted_by = :by, updated_at = now() "
                "WHERE lifted_at IS NULL"
            ),
            {"by": lifted_by},
        )
    )


async def in_force(session: AsyncSession) -> bool:
    """Is anybody blocked because of this session's account, by a key we still hold?"""
    keks = (
        await session.execute(
            text("SELECT DISTINCT kek_id FROM signup_blocks WHERE lifted_at IS NULL")
        )
    ).scalars()
    return any(ring_covers(int(kek)) for kek in keks)


async def _blocked_by(email: str, user_id: UUID | None = None) -> UUID | None:
    """The account whose closing blocks this person, if one does."""
    refs = _refs("email", email)
    if user_id is not None:
        refs += _refs("login", str(user_id))
    async with credential_session() as session:
        found = (
            await session.execute(
                text(
                    "SELECT tenant_id FROM signup_blocks "
                    "WHERE subject_ref = ANY(:refs) AND lifted_at IS NULL LIMIT 1"
                ),
                {"refs": refs},
            )
        ).scalar()
    return UUID(str(found)) if found is not None else None


async def assert_may_open_account(*, email: str, user_id: UUID | None = None) -> None:
    """Refuse a blocked person, in words for them. ONLY for a caller who has proved the address
    or holds the session: to anybody else the answer would say who was closed for abuse."""
    if await _blocked_by(email, user_id) is None:
        return
    log.warning("signup_refused_closed_for_abuse", extra={"user_id": str(user_id or "")})
    raise ProblemError(
        kind="business_rule",
        code="signup_blocked",
        title="We cannot open an account for you",
        detail=(
            "An account you owned was closed because our rules were broken, so you cannot open "
            "a new one."
        ),
        remediation="If you think this is a mistake, please contact us.",
    )


async def assert_may_be_made_owner(session: AsyncSession, *, user_id: UUID) -> None:
    """Refuse to make this member an owner. The owner of the business reads it, so it names no
    other account and no reason. On the tenant's own session."""
    email = await session.scalar(
        text(
            "SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id "
            "WHERE m.user_id = :u"
        ),
        {"u": user_id},
    )
    if email is None or await _blocked_by(str(email), user_id) is None:
        return
    raise ProblemError.conflict(
        "owner_not_allowed",
        "This person cannot be made an owner.",
        remediation="Leave them as they are, or contact us.",
    )


async def assert_may_be_invited_as_owner(email: str) -> None:
    """The same refusal for the operator who would send the invitation, naming the account."""
    tenant_id = await _blocked_by(email)
    if tenant_id is None:
        return
    async with admin_session() as directory:
        name = (
            await directory.execute(
                text("SELECT name FROM organizations WHERE id = :tid"), {"tid": tenant_id}
            )
        ).scalar()
    raise ProblemError.conflict(
        "owner_closed_for_abuse",
        f"This person owned {name or 'an account'}, which we closed for abuse, so they cannot "
        "open a new account.",
        remediation=(
            "If they may have one again, open that client's Closing the account page and let "
            "them sign up first."
        ),
    )


__all__ = [
    "assert_may_be_invited_as_owner",
    "assert_may_be_made_owner",
    "assert_may_open_account",
    "block_owners",
    "in_force",
    "lift",
]
