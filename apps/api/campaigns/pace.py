"""What a campaign's page says of its pace: how many calls at once, and when it ends (D-1210)."""

from __future__ import annotations

from dataclasses import asdict
from typing import Any
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.campaigns.finish import read_finish
from apps.api.campaigns.service import holiday_today
from apps.api.campaigns.speed import campaign_speed
from apps.api.compliance import service as compliance_clock


async def pace_of(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    slider: int,
    status: str,
    hours_open: bool,
) -> dict[str, Any]:
    calling = (
        status == "running"
        and hours_open
        and not await holiday_today(session, compliance_clock.ist_now())
    )
    speed = await campaign_speed(
        session, tenant_id=tenant_id, campaign_id=campaign_id, slider=slider, calling=calling
    )
    end = await read_finish(session, campaign_id=campaign_id, status=status)
    return {"speed": asdict(speed), "finish": end.as_out()}


__all__ = ["pace_of"]
