"""The outbound gate's question about disputes, kept free of the payment modules (D-699).

`compliance.service.check_dispatch` asks it, and that module must not import the
Razorpay adapter chain to do so.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

#: The dispute states in which outbound calling stays paused.
OPEN_STATES: Final = ("open", "under_review")

#: What the outbound gate says, in the client's words.
DISPUTE_HOLD_REASON: Final = (
    "Outgoing calls are paused while a payment on your account is disputed with your "
    "bank. This pause does not stop incoming calls. We will email you once it is resolved."
)


@dataclass(frozen=True, slots=True)
class DisputedCredit:
    """What one round of a dispute took from the wallet, and for how long it was undecided."""

    held_at: datetime
    amount_inr: Decimal
    #: When the bank decided; None while it has not.
    until: datetime | None
    #: The credit came back: the bank decided for us, or the dispute was closed.
    returned: bool


#: `dispute_hold` and `dispute_release` rows share what follows the kind in their refs: the
#: dispute, and the phase for a later round. A lost round has no release, so its end is when the
#: dispute's row last changed state (`disputes.apply_dispute_event`).
_DISPUTED_CREDIT_SQL: Final = (
    "SELECT h.occurred_at, "
    "-h.delta - COALESCE(CAST(h.meta->>'expiry_restated_inr' AS numeric), 0), "
    "CASE WHEN r.id IS NOT NULL THEN r.occurred_at "
    "WHEN d.status IN ('open', 'under_review') THEN NULL "
    "ELSE GREATEST(h.occurred_at, d.updated_at) END, r.id IS NOT NULL "
    "FROM credit_ledger h LEFT JOIN payment_disputes d "
    "ON d.tenant_id = h.tenant_id AND d.dispute_id = h.meta->>'dispute_ref' "
    "LEFT JOIN credit_ledger r ON r.tenant_id = h.tenant_id AND r.reason = 'adjustment' "
    "AND r.ref = 'dispute_release:' || substr(h.ref, length('dispute_hold:') + 1) "
    "WHERE h.tenant_id = :tid AND h.reason = 'adjustment' "
    "AND h.meta->>'kind' = 'dispute_hold' ORDER BY h.occurred_at, h.id"
)


async def read_disputed_credit(session: AsyncSession, *, tenant_id: UUID) -> list[DisputedCredit]:
    """Every round of every dispute that took credit from this wallet, oldest first."""
    rows = await session.execute(text(_DISPUTED_CREDIT_SQL), {"tid": tenant_id})
    return [
        DisputedCredit(held_at=r[0], amount_inr=Decimal(str(r[1])), until=r[2], returned=bool(r[3]))
        for r in rows
    ]


async def dispute_hold_active(session: AsyncSession, *, tenant_id: UUID) -> bool:
    """Is any dispute on this account still open?"""
    row = (
        await session.execute(
            text(
                "SELECT 1 FROM payment_disputes WHERE tenant_id = :tid "
                "AND status IN ('open', 'under_review') LIMIT 1"
            ),
            {"tid": tenant_id},
        )
    ).first()
    return row is not None


__all__ = [
    "DISPUTE_HOLD_REASON",
    "OPEN_STATES",
    "DisputedCredit",
    "dispute_hold_active",
    "read_disputed_credit",
]
