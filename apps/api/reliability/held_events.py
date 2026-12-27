"""A phone company's word about a call, kept while the database cannot take it in.

Each callback is claimed in the inbox before it is worked on (`voice-runtime/webhook_routes`), so
with the database away it was answered 503. Plivo asks once more and gives up within a minute
(its callback configurations page: one retry, 55 seconds in all; read through a search, 27 Dec
2026), and for a caller our loop never took that callback is the only word of the call: whoever
rang a client during an outage was on nobody's list. So the job it would have queued waits in Redis
and is queued by `workers/held_events` once the database answers.

Only the jobs that have no poller behind them are kept, and each may be run twice, as the inbox
already allows. The delivery inside is sealed by whoever made it.
"""

from __future__ import annotations

import json
from collections.abc import Mapping
from typing import Any, Final, cast

from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis

log = get_logger(__name__)

KEY: Final = "whyb:intake:held"
KEPT_S: Final = 3 * 24 * 3600


async def hold(job: str, payload: Mapping[str, Any], *, job_id: str) -> bool:
    """True once it is kept. The same event again takes the place of the first."""
    try:
        async with get_redis().pipeline(transaction=True) as pipe:
            pipe.hset(KEY, job_id, json.dumps({"job": job, "payload": dict(payload)}))
            pipe.expire(KEY, KEPT_S)
            await pipe.execute()
    except Exception as exc:
        log.warning("event_not_held", extra={"job": job, "error": type(exc).__name__})
        return False
    log.warning("event_held", extra={"job": job, "job_id": job_id})
    return True


async def held() -> dict[str, tuple[str, dict[str, Any]]]:
    """job id -> (job, payload) of everything that waits."""
    kept = await cast("Any", get_redis().hgetall(KEY))
    read = {str(job_id): json.loads(raw) for job_id, raw in kept.items()}
    return {job_id: (str(one["job"]), dict(one["payload"])) for job_id, one in read.items()}


async def let_go(job_id: str) -> None:
    await cast("Any", get_redis().hdel(KEY, job_id))


__all__ = ["KEPT_S", "KEY", "held", "hold", "let_go"]
