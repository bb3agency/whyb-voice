"""Put an account where the jobs that walk every client can find it.

`retention._due_tenants` and `dispatch_scan()` find accounts through `engine_agent_routes` and
`retention_worklist`. An agent holds no engine agent of its own (D-1019), so an account that has
never put a line live or started a campaign has no route, and may still book a call for later or
upload a list. Unregistered, its booked call is never placed and never refused, and the people on
its list are kept past the retention period.
"""

from __future__ import annotations

from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

#: The reason `dispatch_scan()` walks as well as the retention sweep.
_PLANNED: Final = "planned_campaign"


async def register_planned_work(session: AsyncSession, *, tenant_id: UUID) -> None:
    """Call it where a call is booked or a person to be called is stored. Once per account."""
    await session.execute(
        text(
            "INSERT INTO retention_worklist (tenant_id, reason) VALUES (:tid, :reason) "
            "ON CONFLICT (tenant_id, reason) DO NOTHING"
        ),
        {"tid": tenant_id, "reason": _PLANNED},
    )


__all__ = ["register_planned_work"]
