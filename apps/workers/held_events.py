"""Queue what the phone company told us while the database was away (`reliability/held_events`)."""

from __future__ import annotations

from typing import Any, Final

from sqlalchemy import text

from apps.api.core.logging import get_logger
from apps.api.core.queue import enqueue
from apps.api.db.session import untenanted_session
from apps.api.reliability.held_events import held, let_go

log = get_logger(__name__)

#: Every minute, at this second.
HELD_SECOND: Final = 37


async def queue_held_events(ctx: dict[str, Any]) -> str:
    """Nothing is let go before it is queued, so one queued twice is refused by its job id."""
    del ctx
    waiting = await held()
    if not waiting:
        return "none"
    # Each of these jobs is tried for some minutes and then given up, so none is started before
    # the database answers; until then this raises and the next minute asks again.
    async with untenanted_session() as session:
        await session.execute(text("SELECT 1"))
    for job_id, (job, payload) in waiting.items():
        await enqueue(job, payload, job_id=job_id)
        await let_go(job_id)
    log.info("held_events_queued", extra={"count": len(waiting)})
    return f"queued={len(waiting)}"


__all__ = ["HELD_SECOND", "queue_held_events"]
