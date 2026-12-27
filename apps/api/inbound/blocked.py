"""Stop answering one number, and answer it again (D-1288).

The client's own list, by number, for the whole account. It is read when a call comes in
(`reliability/blocked_callers`), never when one is made: the do-not-call list is that one.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.errors import ProblemError
from apps.api.db.base import uuid7
from apps.api.forwarding.service import platform_caller_numbers
from apps.api.ingest.service import normalize_phone
from apps.api.reliability.blocked_callers import OWN_PHONES_SQL, flag, unflag

#: What one account may have on the list, which is also all the list ever shows.
MAX_BLOCKED: Final = 500

_COLUMNS: Final = (
    "SELECT b.id, b.phone_e164, b.created_at, u.name, b.by_operator, b.rang, b.last_rang_at "
    "FROM blocked_callers b LEFT JOIN users u ON u.id = b.blocked_by "
)


@dataclass(frozen=True, slots=True)
class Blocked:
    id: UUID
    phone_e164: str
    blocked_at: datetime
    blocked_by: str | None
    by_operator: bool
    rang: int
    last_rang_at: datetime | None


async def list_blocked(session: AsyncSession) -> list[Blocked]:
    rows = await session.execute(
        text(_COLUMNS + "ORDER BY b.created_at DESC, b.id DESC LIMIT :most"), {"most": MAX_BLOCKED}
    )
    return [Blocked(*row) for row in rows]


async def _refuse_own(session: AsyncSession, phone: str) -> None:
    if phone in platform_caller_numbers():
        raise ProblemError.business_rule(
            "blocked_number_is_ours",
            "This is WHYB Voice's test line. Your test calls come from it.",
        )
    whose = await session.scalar(
        text(f"SELECT o.whose FROM ({OWN_PHONES_SQL}) o WHERE o.phone = :phone ORDER BY 1 LIMIT 1"),
        {"phone": phone},
    )
    if whose == "number":
        raise ProblemError.business_rule(
            "blocked_number_is_own",
            "This is your business's own number. A caller who hides their number can show up as "
            "it, so stopping it would stop them all.",
        )
    if whose == "person":
        raise ProblemError.business_rule(
            "blocked_number_is_colleague",
            "Your agent puts calls through to this number. Take it off your contacts first.",
        )


async def block(
    session: AsyncSession, *, tenant_id: UUID, raw: str, user_id: UUID | None
) -> tuple[Blocked, bool]:
    """(the entry, whether it is new). `user_id` is None when one of ours did it for the client."""
    phone = normalize_phone(raw)
    if phone is None:
        raise ProblemError.business_rule(
            "blocked_number_unreadable", "That is not a phone number we can read."
        )
    await _refuse_own(session, phone)
    fresh = await session.scalar(
        text(
            "INSERT INTO blocked_callers (id, tenant_id, phone_e164, blocked_by, by_operator) "
            "SELECT :id, :tid, :phone, CAST(:uid AS uuid), CAST(:uid AS uuid) IS NULL "
            "WHERE (SELECT count(*) FROM blocked_callers) < :most "
            "ON CONFLICT (tenant_id, phone_e164) DO NOTHING RETURNING id"
        ),
        {"id": uuid7(), "tid": tenant_id, "phone": phone, "uid": user_id, "most": MAX_BLOCKED},
    )
    row = (
        await session.execute(text(_COLUMNS + "WHERE b.phone_e164 = :phone"), {"phone": phone})
    ).first()
    if row is None:
        raise ProblemError.business_rule(
            "blocked_list_full",
            f"You already stopped {MAX_BLOCKED} numbers, the most there can be.",
            remediation="Answer one of them again, then stop this one.",
        )
    # Before the commit: a flag with no row yet costs one read and refuses nobody.
    await flag(phone)
    return Blocked(*row), fresh is not None


async def answer_again(session: AsyncSession, *, blocked_id: UUID) -> None:
    phone = await session.scalar(
        text("DELETE FROM blocked_callers WHERE id = :id RETURNING phone_e164"), {"id": blocked_id}
    )
    if phone is None:
        raise ProblemError.not_found("Number")
    await unflag([str(phone)])


__all__ = ["MAX_BLOCKED", "Blocked", "answer_again", "block", "list_blocked"]
