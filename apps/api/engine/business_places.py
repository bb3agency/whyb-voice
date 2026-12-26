"""How many of our own loop's places one business may hold (D-1120, amended by D-1210).

The loop is shared, and a place nobody of one business holds is one the next business's caller
needs. A business's callers get `own_loop_places_per_business_pct` of the places, and so do its
calls out; neither uses up the other's, so a campaign at full speed never turns the business's own
callers away. With both together it has at most `client_lines_most` calls, or the number an
operator gave it when that is higher. A lower number of its own limits its calls out
(`engine/line_pool`) and turns no caller away: it was given for calls the business places.

Whether a dial may go out at all is the line check's to say, before this (`agents/service`). This
one is for callers, whom nothing else stops, and holds a dial to the share a second time.

Bolna needs none of this: "inbound calls are never restricted or queued"
(`bolna-findings/snapshots/2026-12-02/pages/docs/pricing/outbound-calling-concurrency.md`).
"""

from __future__ import annotations

from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.config import Settings

from apps.api.billing.plans import NOW_SQL, plan_in_effect_sql

#: A caller talking to a person has left the loop, and so has a call it has reported; a call the
#: phone company has ended has too, whatever became of its report.
_HELD_SQL: Final = text(
    "SELECT count(*) FILTER (WHERE direction = 'inbound' AND status = 'in_progress'), "
    "count(*) FILTER (WHERE direction = 'outbound') FROM voice_calls "
    "WHERE settled_at IS NULL AND reported_at IS NULL AND carrier_over_at IS NULL "
    "AND handed_over_at IS NULL "
    "AND status IN ('queued', 'ringing', 'in_progress')"
)
_LIMITS_SQL: Final = text(
    f"SELECT ({plan_in_effect_sql('concurrency_ceiling', at=NOW_SQL)}), "
    "(SELECT call_lines FROM organizations WHERE id = :tid)"
)


def share_of_loop(cfg: Settings) -> int:
    """At least one: a business with a number answers it."""
    return max(1, cfg.pipecat_max_concurrent_calls * cfg.own_loop_places_per_business_pct // 100)


def places_of(cfg: Settings, ceiling: int | None) -> int:
    """At least one, whatever the plan says."""
    share = share_of_loop(cfg)
    return max(1, share if ceiling is None else min(share, ceiling))


async def has_room(session: AsyncSession, cfg: Settings, *, tenant_id: UUID, caller: bool) -> bool:
    """May the call just written in this transaction stay? It is counted with the rest, under a
    lock, so two at once cannot both be the last. `caller`: somebody rang in."""
    await session.execute(
        text("SELECT pg_advisory_xact_lock(hashtextextended(:key, 0))"),
        {"key": f"voice-places:{tenant_id}"},
    )
    callers, dials = (int(n) for n in (await session.execute(_HELD_SQL)).one())
    plan, own = (await session.execute(_LIMITS_SQL, {"tid": tenant_id})).one()
    together = max(cfg.client_lines_most, int(own or 0))
    return (callers if caller else dials) <= places_of(cfg, plan) and callers + dials <= together


__all__ = ["has_room", "places_of", "share_of_loop"]
