"""Whether Redis is close to its memory limit, said while there is still room.

Production's Redis evicts nothing (`compose.prod.yml`, `noeviction`), so at its limit it refuses
every write. A worker must write to begin a job, so it can neither run the queue nor empty it: it
stops, starts and stops again until a person gives Redis more room. The api looks, beside its look
at the workers (`workers_beat`), because by then the workers cannot say it.
"""

from __future__ import annotations

from typing import Final

from apps.api.core.alerting import alert, resolve_alert
from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis

log = get_logger(__name__)

ALARM: Final = "redis_nearly_full"
#: Told at this share of the limit, and over again below the other, so a reading that goes up and
#: down around one line is one alarm.
FULL_FROM: Final = 0.8
ROOM_BELOW: Final = 0.7


async def look_at_room(told: bool | None) -> bool | None:
    """Tell the operator when Redis is nearly full and when it has room again. `told` is the last
    answer, None for a process that has none yet; it stands while Redis cannot be asked."""
    try:
        memory = await get_redis().info("memory")
        used, limit = int(memory["used_memory"]), int(memory["maxmemory"])
    except Exception as exc:
        log.warning("redis_room_unread", extra={"error": type(exc).__name__})
        return told
    share = used / limit if limit else 0.0
    if share >= FULL_FROM:
        alert(
            "WORKER_STALL",
            ALARM,
            detail=f"Redis uses {used // 2**20} of the {limit // 2**20} MB it may have "
            f"({share:.0%}). At its limit all background work stops",
        )
        return True
    if share < ROOM_BELOW:
        if told is not False:
            resolve_alert("WORKER_STALL", ALARM)
        return False
    return told


__all__ = ["ALARM", "FULL_FROM", "ROOM_BELOW", "look_at_room"]
