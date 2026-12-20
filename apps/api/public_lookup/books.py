"""What lookups cost us, and the limits that hold them (D-1164).

Each is a `public_lookup` row on `usage_events`, ours and never the client's. The month's total
over every account is a counter beside it (`platform_public_lookups`), because no session can add
up rows of accounts other than its own.
"""

from __future__ import annotations

import json
from dataclasses import dataclass
from decimal import Decimal
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.models import PUBLIC_LOOKUP_UNIT_TYPE
from apps.api.billing.plans import ist_month_window
from apps.api.core.alerting import alert
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session

Kind = Literal["web", "weather"]
CAP_REACHED_ALARM: Final = "public_lookup_month_cap_reached"

_MONTH: Final = "to_char(now() AT TIME ZONE 'Asia/Kolkata', 'YYYY-MM')"


@dataclass(frozen=True, slots=True)
class MonthUse:
    month: str
    web: int
    weather: int
    #: What the web lookups cost; the weather plan is a fixed fee and is not in it.
    cost_inr: Decimal


async def month_use(session: AsyncSession) -> MonthUse:
    """Every account's lookups in the present IST month."""
    row = (
        await session.execute(
            text(
                f"SELECT {_MONTH}, COALESCE(p.web_lookups, 0), COALESCE(p.weather_lookups, 0), "
                "COALESCE(p.cost_inr, 0) FROM (SELECT 1) one "
                f"LEFT JOIN platform_public_lookups p ON p.month = {_MONTH}"
            )
        )
    ).one()
    return MonthUse(str(row[0]), int(row[1]), int(row[2]), Decimal(str(row[3])))


async def client_month_count(session: AsyncSession, *, tenant_id: UUID, month: str) -> int:
    start, end = ist_month_window(month)
    return int(
        (
            await session.execute(
                text(
                    "SELECT count(*) FROM usage_events WHERE tenant_id = :tid "
                    "AND unit_type = :unit AND ref IS NOT NULL AND call_id IS NULL "
                    "AND occurred_at >= :start AND occurred_at < :end"
                ),
                {"tid": tenant_id, "unit": PUBLIC_LOOKUP_UNIT_TYPE, "start": start, "end": end},
            )
        ).scalar_one()
    )


async def record(*, tenant_id: UUID, agent_id: UUID, kind: Kind, price_inr: Decimal) -> None:
    """One request that was sent, whatever came back: the source may bill it either way.

    The counter's row is held to the end of this transaction, so it is taken last."""
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO usage_events (id, tenant_id, call_id, unit_type, qty, "
                "unit_cost_paid, ref, occurred_at, meta, created_at) VALUES (:id, :tid, NULL, "
                ":unit, 1, :cost, :ref, now(), CAST(:meta AS jsonb), now())"
            ),
            {
                "id": uuid7(),
                "tid": tenant_id,
                "unit": PUBLIC_LOOKUP_UNIT_TYPE,
                "cost": price_inr,
                "ref": f"lookup:{uuid7()}",
                "meta": json.dumps({"kind": kind, "agent_id": str(agent_id)}),
            },
        )
        total = Decimal(
            str(
                (
                    await session.execute(
                        text(
                            "INSERT INTO platform_public_lookups AS p "
                            "(month, web_lookups, weather_lookups, cost_inr, updated_at) "
                            f"VALUES ({_MONTH}, :web, :weather, :cost, now()) "
                            "ON CONFLICT (month) DO UPDATE SET "
                            "web_lookups = p.web_lookups + EXCLUDED.web_lookups, "
                            "weather_lookups = p.weather_lookups + EXCLUDED.weather_lookups, "
                            "cost_inr = p.cost_inr + EXCLUDED.cost_inr, updated_at = now() "
                            "RETURNING p.cost_inr"
                        ),
                        {
                            "web": int(kind == "web"),
                            "weather": int(kind == "weather"),
                            "cost": price_inr,
                        },
                    )
                ).scalar_one()
            )
        )
    cap = get_settings().public_lookup_month_cap_inr
    if total - price_inr < cap <= total:
        # The one row decides who crossed, so this is said once however many calls were at it.
        alert(
            "CORE_LOGIC",
            CAP_REACHED_ALARM,
            detail=(
                f"Lookups of public facts on calls have cost ₹{total:.2f} this month, the limit of "
                f"₹{cap:.2f} an operator set. Agents now tell callers they cannot check, until "
                "next month or until the limit is raised."
            ),
        )


__all__ = [
    "CAP_REACHED_ALARM",
    "Kind",
    "MonthUse",
    "client_month_count",
    "month_use",
    "record",
]
