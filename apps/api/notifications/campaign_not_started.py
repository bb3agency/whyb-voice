"""Tell the owner by email that a planned campaign start did not happen (D-1217).

At most two emails for one planned start (`Stage`): one when it is refused at its time and is
still being tried, one when we give it up. Queued by `campaigns/scheduling` in the transaction
that records either, keyed on the campaign, the planned time and the stage, so a start refused
every tick for a day is told once and a start moved to another time is told again.

The bell and Needs you say the same without this (`crm/attention`, `scheduling._tell_owner`);
the email reaches an owner who does not have the console open. No phone number and nobody's name
is in it.
"""

from __future__ import annotations

from datetime import datetime
from typing import Final, Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.reliability.service import enqueue_outbox_once

JOB: Final = "notify_campaign_not_started"
KIND: Final = "campaign_not_started"

Stage = Literal["refused", "given_up"]


def dedupe_key(campaign_id: UUID, due_at: str, stage: Stage) -> str:
    return f"campaign-start-{stage}:{campaign_id}:{due_at}"


async def queue(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    due_at: datetime,
    stage: Stage,
    todo: str,
) -> bool:
    """In the caller's transaction. `todo` is what the owner can do, as the console says it."""
    due = due_at.isoformat()
    queued = await enqueue_outbox_once(
        session,
        job=JOB,
        payload={
            "tenant_id": str(tenant_id),
            "campaign_id": str(campaign_id),
            "due_at": due,
            "stage": stage,
            "todo": todo,
        },
        dedupe_key=dedupe_key(campaign_id, due, stage),
    )
    return queued is not None


def subject(stage: Stage) -> str:
    return (
        "Your planned campaign has not started"
        if stage == "refused"
        else "Your planned campaign did not start"
    )


def title(name: str, when: str, stage: Stage) -> str:
    """What happened in one line. Also what a mail held by quiet hours says later, so the
    refused one stays true once the campaign has started after all."""
    label = " ".join(name.split())[:80] or "Your campaign"
    late = "did not start at its time," if stage == "refused" else "did not start on"
    return f"{label} {late} {when}."


__all__ = ["JOB", "KIND", "Stage", "dedupe_key", "queue", "subject", "title"]
