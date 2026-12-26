"""How fast a campaign is calling, and what holds it there (D-1210)."""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final, Literal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.where_it_works import acting_where_it_works
from apps.api.engine.dial_lines import outbound_line_pool
from apps.api.engine.line_pool import LinePool, read_pool

#: Why it cannot have more calls at once than `up_to`: the owner's own setting for it; the most
#: its account may have, its other campaigns and callers included; other businesses calling at the
#: same time; fewer people due than that; or it is calling nobody now.
LimitedBy = Literal[
    "campaign_setting", "client_limit", "lines_shared", "people_left", "not_calling"
]

LIMITS: Final = ("campaign_setting", "client_limit", "lines_shared", "people_left", "not_calling")


@dataclass(frozen=True, slots=True)
class Speed:
    #: Its calls on now.
    now: int
    #: The most it can have now. It moves as other businesses begin and end.
    up_to: int
    #: What it is given before any business is given more.
    floor: int
    limited_by: LimitedBy


def speed_in(
    pool: LinePool, *, tenant_id: UUID, campaign_id: UUID, slider: int, calling: bool
) -> Speed:
    """Pure over the pool. A campaign that is not calling is answered as if it began now."""
    client = pool.clients[tenant_id]
    own = next((c for c in client.campaigns if c.id == campaign_id), None)
    on = own.on if own is not None else 0
    # The oldest campaign is given the client's lines first (`campaign_dispatch._plan_tenant`).
    before = 0
    for campaign in client.campaigns:
        if campaign.id == campaign_id:
            break
        before += campaign.on + campaign.wants
    share = pool.share_of(tenant_id, wanting=before + slider)
    up_to = max(on, min(slider, share - before))
    account = max(0, client.most - client.inbound - before)
    limited_by: LimitedBy
    if not calling:
        limited_by = "not_calling"
    elif own is not None and on + own.wants < up_to:
        limited_by = "people_left"
    elif up_to >= slider:
        limited_by = "campaign_setting"
    elif up_to >= account:
        limited_by = "client_limit"
    else:
        limited_by = "lines_shared"
    return Speed(on, up_to, min(pool.guaranteed, slider, client.most), limited_by)


async def campaign_speed(
    session: AsyncSession, *, tenant_id: UUID, campaign_id: UUID, slider: int, calling: bool
) -> Speed:
    with await acting_where_it_works(session, campaign_id=campaign_id):
        pool = await read_pool(session, outbound=outbound_line_pool(), dialling=tenant_id)
    return speed_in(
        pool, tenant_id=tenant_id, campaign_id=campaign_id, slider=slider, calling=calling
    )


__all__ = ["LIMITS", "LimitedBy", "Speed", "campaign_speed", "speed_in"]
