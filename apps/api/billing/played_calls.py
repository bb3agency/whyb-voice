"""What a call that played a message costs us and the client (D-1335).

No minute of an agent was used, so nothing here is a minute: the client pays a price for each
started step of the call, fixed on the call when it was dialled, and we pay the phone line alone.
Prepaid accounts only (`campaigns/played_message.MESSAGE_NEEDS_CREDIT`): the debit is one `usage`
row under the call's id, `meta.kind = played_message`, so every screen that shows what a call took
from the balance shows this one too.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from datetime import datetime
from decimal import Decimal
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.engine import PlayedCall

from apps.api.billing import lots as credit_lots
from apps.api.billing.rates import PREPAID_TIERS
from apps.api.billing.service import (
    PLAYED_CALL_META_KIND,
    lock_tenant_credits,
    plan_tier_of,
    record_usage_from_lots,
)
from apps.api.billing.trials import TRIAL_COVERED_META_KEY, trial_covers
from apps.api.db.base import uuid7
from apps.api.engine.played import steps_of

#: What a client reads beside the debit and on the statement.
PLAYED_CALL_LABEL: Final = "Message call"

_ALREADY_SQL: Final = "SELECT 1 FROM usage_events WHERE call_id = :cid AND tenant_id = :tid LIMIT 1"
#: `unit_type` is `other` with the unit in its meta, as for a backup provider: the unit rows of a
#: call are read as an agent's minutes.
_COST_SQL: Final = (
    "INSERT INTO usage_events (id, tenant_id, call_id, unit_type, qty, unit_cost_paid, "
    "occurred_at, meta, created_at) VALUES (:id, :tid, :cid, 'other', :qty, :cost, :at, "
    "CAST(:meta AS jsonb), now())"
)


@dataclass(frozen=True, slots=True)
class PlayedCharge:
    cost_inr: Decimal
    charged_inr: Decimal


def steps_charged(played: PlayedCall, *, duration_s: int) -> int:
    """Started steps of the call, and never more than the message itself needs: the phone company
    counts the second or two it takes to put the call through and to end it."""
    return min(
        steps_of(duration_s, played.step_seconds), steps_of(played.seconds, played.step_seconds)
    )


async def meter_played_call(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    call_id: UUID,
    played: PlayedCall,
    engine: str,
    duration_s: int,
    line_minutes: Decimal,
    line_inr_per_min: Decimal | None,
    began_at: datetime,
    at: datetime,
) -> PlayedCharge | None:
    """Our cost and the client's charge, once per call. None when it was metered before. Called
    with the call's write lock held (`pipeline.lock_call_writes`)."""
    if (
        await session.execute(text(_ALREADY_SQL), {"cid": call_id, "tid": tenant_id})
    ).first() is not None:
        return None
    on_us = await trial_covers(session, tenant_id=tenant_id, at=began_at)
    steps = steps_charged(played, duration_s=duration_s)
    owed = steps * played.step_inr
    await session.execute(
        text(_COST_SQL),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "cid": call_id,
            "qty": line_minutes,
            "cost": line_inr_per_min,
            "at": at,
            "meta": json.dumps(
                {
                    "kind": PLAYED_CALL_META_KIND,
                    "unit": "line_min",
                    "engine": engine,
                    TRIAL_COVERED_META_KEY: on_us,
                    "steps": steps,
                    "step_seconds": played.step_seconds,
                    "step_inr": str(played.step_inr),
                }
            ),
        },
    )
    cost = line_minutes * (line_inr_per_min or Decimal(0))
    prepaid = await plan_tier_of(session, tenant_id) in PREPAID_TIERS
    if on_us or not prepaid or owed <= 0:
        return PlayedCharge(cost_inr=cost, charged_inr=Decimal(0))
    await lock_tenant_credits(session, tenant_id)
    debit = await record_usage_from_lots(
        session,
        tenant_id=tenant_id,
        ref=str(call_id),
        demand=credit_lots.AiAssistDemand(credits=owed),
        meta={"kind": PLAYED_CALL_META_KIND, "steps": steps, "step_inr": str(played.step_inr)},
    )
    return PlayedCharge(cost_inr=cost, charged_inr=debit.credits_inr)


__all__ = ["PLAYED_CALL_LABEL", "PlayedCharge", "meter_played_call", "steps_charged"]
