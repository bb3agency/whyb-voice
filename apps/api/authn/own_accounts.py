"""Which accounts a signed-in person can open: one rule, for the list and for the yes or no.

It matches what `core/auth.current_client` lets a person enter: open accounts and suspended
ones (whose people must still reach the wallet and KYC), never closed ones. Read through
`user_session`, whose policy shows a person their own memberships and nothing else.
"""

from __future__ import annotations

from uuid import UUID

from sqlalchemy import text

from apps.api.db.session import user_session


async def own_accounts(user_id: UUID, *, limit: int) -> list[tuple[str, str, str]]:
    """Slug, name and role of each, oldest membership first."""
    async with user_session(user_id) as session:
        rows = await session.execute(
            text(
                "SELECT o.slug, o.name, m.role FROM memberships m "
                "JOIN organizations o ON o.id = m.tenant_id "
                "WHERE m.user_id = :uid AND o.deleted_at IS NULL AND o.status <> 'churned' "
                "ORDER BY m.created_at, o.slug LIMIT :limit"
            ),
            {"uid": user_id, "limit": limit},
        )
        return [(str(slug), str(name), str(role)) for slug, name, role in rows]


async def has_account(user_id: UUID) -> bool:
    """False for a person who signed up and has not set their business up yet."""
    return bool(await own_accounts(user_id, limit=1))


__all__ = ["has_account", "own_accounts"]
