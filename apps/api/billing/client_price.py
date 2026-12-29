"""One client's own price per minute (D-1183, founder, 23 Dec 2026).

Every pack sells a minute at one price (D-1182). A client an operator has agreed a lower price
with pays that instead, on everything they buy from then on, however the money arrives: the
price belongs to the client and is read by `service.rate_card_at`, the one door every credit
opener and every estimate asks.

It can only make a minute cheaper. On each voice the client pays the lower of their own price
and the standard one, so a later cut of the standard price reaches them too, and nothing here
can charge a client more than the price we publish.

The history is append-only and dated: a closed month is read at the price it had.
"""

from __future__ import annotations

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.rates import PREMIUM_VOICE_TIER, VALUE_VOICE_TIER, VoiceTier
from apps.api.db.base import uuid7

#: How many past prices the admin screen lists.
HISTORY_LIMIT: Final = 20

_COLUMNS: Final = "clear_inr_per_min, studio_inr_per_min, reason, set_by, set_at"

_AT: Final = (
    f"SELECT {_COLUMNS} FROM client_prices WHERE tenant_id = :tid AND set_at <= :at "
    "ORDER BY set_at DESC, id DESC LIMIT :limit"
)


@dataclass(frozen=True, slots=True)
class ClientPrice:
    """One row of the history. No prices means "back to the standard price"."""

    clear_inr_per_min: Decimal | None
    studio_inr_per_min: Decimal | None
    reason: str
    set_by: UUID
    set_at: datetime

    def cap(self, voice: VoiceTier, standard: Decimal) -> Decimal:
        """What this client pays for a minute on `voice` when everyone else pays `standard`."""
        own = {
            VALUE_VOICE_TIER: self.clear_inr_per_min,
            PREMIUM_VOICE_TIER: self.studio_inr_per_min,
        }[voice]
        return standard if own is None else min(own, standard)


async def price_history(
    session: AsyncSession, *, tenant_id: UUID, at: datetime, limit: int = HISTORY_LIMIT
) -> list[ClientPrice]:
    """Newest first. The tenant's own session: `client_prices` is row-level secured."""
    rows = await session.execute(text(_AT), {"tid": tenant_id, "at": at, "limit": limit})
    return [
        ClientPrice(
            clear_inr_per_min=None if row[0] is None else Decimal(str(row[0])),
            studio_inr_per_min=None if row[1] is None else Decimal(str(row[1])),
            reason=str(row[2]),
            set_by=UUID(str(row[3])),
            set_at=row[4],
        )
        for row in rows
    ]


async def client_price_at(
    session: AsyncSession, *, tenant_id: UUID, at: datetime
) -> ClientPrice | None:
    """The special price in force at `at`, or None while the client pays the standard one."""
    latest = await price_history(session, tenant_id=tenant_id, at=at, limit=1)
    if not latest or latest[0].clear_inr_per_min is None:
        return None
    return latest[0]


async def record_price(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    prices: dict[VoiceTier, Decimal] | None,
    reason: str,
    operator_id: UUID,
    at: datetime,
) -> UUID:
    """A new price from `at`, or with no prices the return to the standard one. The caller holds the
    client's credit lock and has judged the prices."""
    row_id = uuid7()
    await session.execute(
        text(
            "INSERT INTO client_prices (id, tenant_id, clear_inr_per_min, studio_inr_per_min, "
            "reason, set_by, set_at) VALUES (:id, :tid, :clear, :studio, :reason, :by, :at)"
        ),
        {
            "id": row_id,
            "tid": tenant_id,
            "clear": None if prices is None else prices[VALUE_VOICE_TIER],
            "studio": None if prices is None else prices[PREMIUM_VOICE_TIER],
            "reason": reason,
            "by": operator_id,
            "at": at,
        },
    )
    return row_id


def cells_for_client(
    cells: Mapping[str, Mapping[VoiceTier, Decimal]], price: ClientPrice | None
) -> Mapping[str, Mapping[VoiceTier, Decimal]]:
    """The standard card as this client pays it."""
    if price is None:
        return cells
    return {
        pack_id: {voice: price.cap(voice, rate) for voice, rate in rates.items()}
        for pack_id, rates in cells.items()
    }


__all__ = [
    "HISTORY_LIMIT",
    "ClientPrice",
    "cells_for_client",
    "client_price_at",
    "price_history",
    "record_price",
]
