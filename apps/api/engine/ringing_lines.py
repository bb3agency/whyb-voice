"""The phone lines held while several people are rung at once for one caller (D-1380).

Plivo counts every phone that rings towards the account's calls at once (`own-loop-findings/
2026-12-02/plivo/voice_concepts_account-limits.md`, "What counts toward your concurrency limit"),
and `call_line_scan` counts one for the person a caller is put through to. The others are written
as `relayed_calls` of one leg each until the ringing is over, so a campaign does not take the lines
they are ringing on. One whose end is never heard of is let go by `workers/line_truth`, which knows
no such call at Plivo.
"""

from __future__ import annotations

from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of

#: `handoff.MAX_HANDOFF_MEMBERS`, less the one the scan counts already.
_MOST: Final = 9


def _names(carrier_call_id: str, count: int = _MOST) -> list[str]:
    return [f"{carrier_call_id}/ring-{n}" for n in range(1, count + 1)]


async def hold(
    session: AsyncSession, *, tenant_id: UUID, carrier: str, carrier_call_id: str, people: int
) -> None:
    for name in _names(carrier_call_id, min(people - 1, _MOST)):
        await session.execute(
            text(
                "INSERT INTO relayed_calls (id, tenant_id, carrier, carrier_call_id, legs) "
                "VALUES (:id, :tid, :carrier, :name, 1) ON CONFLICT (carrier_call_id, carrier) "
                "DO UPDATE SET over_at = NULL, began_at = now(), updated_at = now()"
            ),
            {"id": uuid7(), "tid": tenant_id, "carrier": carrier, "name": name},
        )


async def let_go(session: AsyncSession, carrier_call_id: str | None) -> bool:
    """True when lines were held until now."""
    if carrier_call_id is None:
        return False
    done = await session.execute(
        text(
            "UPDATE relayed_calls SET over_at = now(), updated_at = now() "
            "WHERE carrier_call_id = ANY(:names) AND over_at IS NULL"
        ),
        {"names": _names(carrier_call_id)},
    )
    return bool(rowcount_of(done))


__all__ = ["hold", "let_go"]
