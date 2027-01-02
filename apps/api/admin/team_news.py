"""What our own team is told as it happens (D-1301): a client signed up, a client paid (D-1308),
how a payment dispute ended, and a client whose documents the phone company did not take (D-1421).
Promised through the outbox in the transaction that did it, written and sent by
`workers/team_news.tell_our_team`. The documents are an alarm too (`core/alerting.alert`), which
lists them until they are settled; this is the message that says whom to ring."""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import TYPE_CHECKING, Final, Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.service import to_paise
from apps.api.reliability.service import enqueue_outbox_once

if TYPE_CHECKING:
    from apps.api.billing.payments import CapturedPayment

#: The ARQ name of `workers/team_news.tell_our_team`.
TEAM_NEWS_JOB: Final = "tell_our_team"


async def owe_signed_up(session: AsyncSession, *, tenant_id: UUID) -> None:
    await enqueue_outbox_once(
        session,
        job=TEAM_NEWS_JOB,
        payload={"kind": "signed_up", "tenant_id": str(tenant_id)},
        dedupe_key=f"team-news:signed-up:{tenant_id}",
    )


async def owe_client_paid(
    session: AsyncSession, *, payment: CapturedPayment, paid_for: Literal["credit", "monthly_fee"]
) -> None:
    """Money a client paid online, once for each payment. A bank transfer is not told: one of us
    typed it in."""
    await enqueue_outbox_once(
        session,
        job=TEAM_NEWS_JOB,
        payload={
            "kind": "client_paid",
            "tenant_id": str(payment.tenant_id),
            "amount_inr": str(to_paise(payment.amount_inr)),
            "payment_id": payment.payment_id,
            "method": payment.method,
            "paid_at": (payment.paid_at or datetime.now(UTC)).isoformat(),
            "paid_for": paid_for,
        },
        dedupe_key=f"team-news:client-paid:{payment.payment_id}",
    )


async def owe_papers_trouble(
    session: AsyncSession, *, tenant_id: UUID, status: str, dedupe_key: str
) -> None:
    """A client's documents were turned down, suspended or have lapsed where its phone number is
    rented. `dedupe_key` names the change, so each is told once."""
    await enqueue_outbox_once(
        session,
        job=TEAM_NEWS_JOB,
        payload={"kind": "papers_trouble", "tenant_id": str(tenant_id), "status": status},
        dedupe_key=f"team-news:papers:{dedupe_key}",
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


__all__ = [
    "TEAM_NEWS_JOB",
    "owe_client_paid",
    "owe_dispute_ended",
    "owe_papers_trouble",
    "owe_signed_up",
]
