"""What our own team is emailed about as it happens (D-1301): a client signed up, and how a payment
dispute ended. Promised through the outbox in the transaction that did it, written and sent by
`workers/team_news.tell_our_team`. News only: what somebody must act on is an alarm
(`core/alerting.alert`), which has its own mail and its own list."""

from __future__ import annotations

from decimal import Decimal
from typing import Final
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.service import to_paise
from apps.api.reliability.service import enqueue_outbox_once

#: The ARQ name of `workers/team_news.tell_our_team`.
TEAM_NEWS_JOB: Final = "tell_our_team"


async def owe_signed_up(session: AsyncSession, *, tenant_id: UUID) -> None:
    await enqueue_outbox_once(
        session,
        job=TEAM_NEWS_JOB,
        payload={"kind": "signed_up", "tenant_id": str(tenant_id)},
        dedupe_key=f"team-news:signed-up:{tenant_id}",
    )


async def owe_dispute_ended(
    session: AsyncSession, *, tenant_id: UUID, outcome: str, amount_inr: Decimal, dedupe_key: str
) -> None:
    """`outcome` is `won`, `lost` or `closed`; `dedupe_key` names the outcome, not the event."""
    await enqueue_outbox_once(
        session,
        job=TEAM_NEWS_JOB,
        payload={
            "kind": "dispute_ended",
            "tenant_id": str(tenant_id),
            "outcome": outcome,
            "amount_inr": str(to_paise(amount_inr)),
        },
        dedupe_key=f"team-news:{dedupe_key}",
    )


__all__ = ["TEAM_NEWS_JOB", "owe_dispute_ended", "owe_signed_up"]
