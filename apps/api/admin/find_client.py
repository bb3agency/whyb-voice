"""Which client is this? Found by the person who rang or wrote to us.

Whoever calls support gives a phone number or an email address, and often not the business's
name as it is on file. The directory searched names and web addresses only, so an operator had to
ask, and spell a Telugu name in English letters, before they could open the account.

An address or a number is looked for in the logins that belong to an account, in its billing
address, and among the numbers it holds. RLS stays as it is: a login names its own accounts through
`user_session`, a number names its one client through `dialled_number_session`.
"""

from __future__ import annotations

from typing import Final
from uuid import UUID

from sqlalchemy import text

from apps.api.db.like import contains_pattern
from apps.api.db.session import (
    admin_session,
    dialled_number_session,
    untenanted_session,
    user_session,
)
from apps.api.ingest.service import normalize_phone

#: How many logins one search follows to their accounts, each a read of its own.
MAX_PEOPLE: Final = 10
#: Shorter, an address is a guess that matches half the platform.
MIN_ADDRESS: Final = 4

_PEOPLE: Final = (
    "SELECT id FROM users WHERE deactivated_at IS NULL "
    "AND (email ILIKE :like OR phone = :phone) ORDER BY created_at DESC, id LIMIT :limit"
)


async def _accounts_of(user_id: UUID) -> list[UUID]:
    async with user_session(user_id) as session:
        rows = await session.execute(
            text("SELECT tenant_id FROM memberships WHERE user_id = :uid"), {"uid": user_id}
        )
        return list(rows.scalars())


async def accounts_of_person(q: str | None) -> list[UUID]:
    """The accounts a typed email address or phone number belongs to. Empty for anything else,
    so a search for a name asks nothing here."""
    needle = (q or "").strip()
    address = needle if "@" in needle and len(needle) >= MIN_ADDRESS else None
    phone = None if address else normalize_phone(needle)
    if address is None and phone is None:
        return []
    # A pattern that matches nothing stands for "no address was typed".
    like = contains_pattern(address) if address else None
    async with untenanted_session() as session:
        people = list(
            (
                await session.execute(
                    text(_PEOPLE), {"like": like, "phone": phone, "limit": MAX_PEOPLE}
                )
            ).scalars()
        )
    found: dict[UUID, None] = {}
    for user_id in people:
        found.update(dict.fromkeys(await _accounts_of(user_id)))
    if address:
        async with admin_session() as session:
            billed = await session.execute(
                text("SELECT id FROM organizations WHERE billing_email ILIKE :like LIMIT :limit"),
                {"like": like, "limit": MAX_PEOPLE},
            )
            found.update(dict.fromkeys(billed.scalars()))
    if phone:
        async with dialled_number_session(phone) as session:
            holders = await session.execute(
                text("SELECT tenant_id FROM phone_numbers WHERE e164 = :e AND released_at IS NULL"),
                {"e": phone},
            )
            found.update(dict.fromkeys(holders.scalars()))
    return list(found)


__all__ = ["MAX_PEOPLE", "accounts_of_person"]
