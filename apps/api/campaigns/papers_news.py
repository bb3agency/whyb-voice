"""What the phone company's answer on a client's documents means for somebody (founder, 2 Jan 2027):
the client hears that it is approved, or not, and we hear of every answer a person has to help with.

Two messages, each promised in the transaction that records the answer:

- to the client, here, when the answer leaves it nothing to press: approved where we get the number
  for it, turned down where we look into it, or held. An answer that makes the next step its own
  (choose a number, send a fresh certificate) is told with that step (`new_numbers.tell_client`).
- to us (`admin/team_news`), when it was turned down, suspended or has lapsed: who the client is,
  how to reach its owner, and the phone company's own reason, which no client is shown (D-679).
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.admin.team_news import owe_papers_trouble
from apps.api.engine.number_papers import PapersStatus
from apps.api.reliability.service import enqueue_outbox_once

#: The ARQ name of `workers/papers_news.tell_of_number_papers`.
PAPERS_NEWS_JOB: Final = "tell_of_number_papers"
#: Answers a person has to help the client with.
TROUBLE: Final[frozenset[PapersStatus]] = frozenset({"rejected", "suspended", "expired"})


async def owe_news(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    before: PapersStatus,
    now: PapersStatus,
    sent_at: datetime,
    told_with_its_step: bool,
) -> None:
    """Promise what this answer owes, once for each change of it. `sent_at` is the filing's: a
    corrected one keeps its attempt, and its second refusal is news again."""
    if now == before or now not in TROUBLE | {"accepted"}:
        return
    change = f"{tenant_id}:{sent_at.isoformat()}:{before}>{now}"
    if not told_with_its_step:
        await enqueue_outbox_once(
            session,
            job=PAPERS_NEWS_JOB,
            payload={"tenant_id": str(tenant_id), "status": now},
            dedupe_key=f"number-papers-news:{change}",
        )
    if now in TROUBLE:
        await owe_papers_trouble(session, tenant_id=tenant_id, status=now, dedupe_key=change)


@dataclass(frozen=True, slots=True)
class Contact:
    """Whom we ring about a business: its owner."""

    name: str | None
    phone: str | None
    email: str | None


async def owner_contact(session: AsyncSession, *, tenant_id: UUID) -> Contact | None:
    """The owner who joined first and can still sign in, one with a phone number before others."""
    row = (
        await session.execute(
            text(
                "SELECT u.name, u.phone, u.email FROM memberships m "
                "JOIN users u ON u.id = m.user_id "
                "WHERE m.tenant_id = :tid AND m.role = 'owner' AND u.deactivated_at IS NULL "
                "ORDER BY u.phone IS NULL, m.created_at, m.id LIMIT 1"
            ),
            {"tid": tenant_id},
        )
    ).first()
    return None if row is None else Contact(name=row[0], phone=row[1], email=row[2])


__all__ = ["PAPERS_NEWS_JOB", "TROUBLE", "Contact", "owe_news", "owner_contact"]
