"""Giving a person to somebody of the business to call, and taking them back (D-1413).

Who somebody is with is the lead's own assignment (`leads.assigned_to`), so the People page, the
filters and Pip all say the same. Assigned alone says whose they are; `handed_at` beside it says
that this member is to call them, and then no agent does (`with_somebody_sql`): not a campaign's
next try, not a call back, not a round of calling again. It ends when they go to nobody, when a
result closes them, or when the member leaves the account.

Each member is told once of each batch, by bell and by email, with a count and a link and nothing
of the people's. Nobody is told of what they gave themselves.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping, Sequence
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.crm import service as crm_service
from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of
from apps.api.reliability.service import enqueue_outbox_once

#: `workers/people_given.JOB_NAME`.
TELL_JOB: Final = "tell_people_given"


def with_somebody_sql(phone: str) -> str:
    """True while a member of the account has the person on the number `phone` (a column)."""
    return (
        "EXISTS (SELECT 1 FROM leads held JOIN memberships hm ON hm.user_id = held.assigned_to "
        f"AND hm.tenant_id = held.tenant_id WHERE held.phone_e164 = {phone} "
        "AND held.handed_at IS NOT NULL AND held.deleted_at IS NULL)"
    )


_WITH_SOMEBODY: Final = text(f"SELECT {with_somebody_sql('CAST(:phone AS text)')}")


async def with_somebody(session: AsyncSession, phone_e164: str) -> bool:
    return bool(await session.scalar(_WITH_SOMEBODY, {"phone": phone_e164}))


async def _stamp(session: AsyncSession, lead_ids: Sequence[UUID], *, handed: bool) -> int:
    return rowcount_of(
        await session.execute(
            text(
                "UPDATE leads SET handed_at = CASE WHEN :handed THEN now() END, updated_at = now() "
                "WHERE id = ANY(:ids) AND deleted_at IS NULL AND (:handed OR handed_at IS NOT NULL)"
            ),
            {"ids": list(lead_ids), "handed": handed},
        )
    )


async def release(session: AsyncSession, lead_id: UUID) -> None:
    """Their call is done: still whose they were, and nobody's to call."""
    await _stamp(session, [lead_id], handed=False)


async def _leave_to_them(session: AsyncSession, lead_ids: Sequence[UUID]) -> None:
    """No Follow-up goes on with somebody a colleague now has to call (D-1418)."""
    # Imported here: the runner reads this module's rule.
    from apps.api.follow_ups.runner import stop_runs

    await stop_runs(
        session,
        where="r.phone_e164 IN (SELECT phone_e164 FROM leads WHERE id = ANY(:leads))",
        params={"leads": list(lead_ids)},
        reason="with_colleague",
    )


async def give(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    shares: Mapping[UUID | None, Collection[UUID]],
    by_user_id: UUID | None,
    actor: str,
    href: str,
) -> int:
    """Give each member (`None`: nobody, back to the business) their people, and tell the members.
    Returns how many changed hands. The members are checked before anything is written."""
    for user_id in shares:
        if user_id is not None:
            await crm_service.assert_assignable(session, user_id)
    batch, changed = uuid7(), 0
    for user_id, people in shares.items():
        moved: list[UUID] = []
        for lead_id in sorted(people):
            change = crm_service.AssigneeChange(user_id=user_id)
            if await crm_service.set_lead_assignee(session, lead_id, assignee=change, actor=actor):
                moved.append(lead_id)
        # Also those who were already theirs to look after: they are now theirs to call.
        await _stamp(session, sorted(people), handed=user_id is not None)
        if user_id is not None:
            await _leave_to_them(session, sorted(people))
        if moved:
            await crm_service.emit_lead_updated(session, moved)
        changed += len(moved)
        if user_id is None or user_id == by_user_id or not people:
            continue
        await enqueue_outbox_once(
            session,
            job=TELL_JOB,
            payload={
                "tenant_id": str(tenant_id),
                "user_id": str(user_id),
                "count": len(people),
                "href": href,
                "batch": str(batch),
            },
            dedupe_key=f"people-given:{batch}:{user_id}",
        )
    return changed


def evenly(people: Sequence[UUID], user_ids: Sequence[UUID]) -> dict[UUID | None, list[UUID]]:
    """The people dealt out one by one, so each member's share differs by at most one and each has
    some of the first and some of the last."""
    return {user: list(people[at :: len(user_ids)]) for at, user in enumerate(user_ids)}


__all__ = ["TELL_JOB", "evenly", "give", "release", "with_somebody", "with_somebody_sql"]
