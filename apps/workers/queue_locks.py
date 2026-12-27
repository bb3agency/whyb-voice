"""Jobs a worker that is gone still holds are given back when the next one starts.

arq locks a job before it runs it (`arq:in-progress:<id>`) for the longest job timeout and ten
seconds, 310 s, and only the process that took the lock removes it. Two stops leave one behind:
a killed worker (out of memory, `docker kill`) keeps every job it ran, and a worker told to stop
while Redis is answering the lock of its first job counts no job as running, so it does not wait
and never starts that one (arq 0.28, `Worker._sleep_until_tasks_complete`, `Worker.start_jobs`).
The next worker then passes the job over until the lock runs out.

Freed only while no OTHER worker of the queue is connected. Each worker keeps one connection to
Redis under its queue's name, and Redis drops a connection with its process: a killed worker is
known to be gone at once, which a key with a lifetime would say only when it runs out.
"""

from __future__ import annotations

import asyncio
import time
from contextlib import suppress
from typing import Any, Final

from arq.constants import in_progress_key_prefix
from redis.asyncio import Redis

from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings

log = get_logger(__name__)

#: The name a worker's connection carries, with its queue behind it.
WORKER_NAME_PREFIX: Final = "whyb-worker:"

#: How often the connection is used, so that one Redis dropped is made again, under its name.
KEEP_S: Final = 20.0

_FREED_AT_ONCE: Final = 500

#: A worker process reads one queue.
_queue = ""
#: What a job of that queue holds in Redis so that it runs alone, for longer than any job lasts.
_leases: tuple[str, ...] = ()
_connection: Redis | None = None
_keeper: asyncio.Task[None] | None = None


def _is(one: dict[str, Any], other: dict[str, Any]) -> bool:
    return int(one["id"]) == int(other["id"])


async def _free(connection: Redis, queue: str) -> int:
    """Unlock the due jobs of `queue`, unless another worker of it is there. How many it was."""
    # The list is the whole server's: a worker of another database serves another queue.
    me = await connection.client_info()
    seen = await connection.client_list()
    if any(c["name"] == me["name"] and c["db"] == str(me["db"]) for c in seen if not _is(c, me)):
        return 0
    due = await connection.zrangebyscore(queue, "-inf", int(time.time() * 1000))
    freed = 0
    for at in range(0, len(due), _FREED_AT_ONCE):
        freed += int(
            await connection.delete(
                *(in_progress_key_prefix + job_id for job_id in due[at : at + _FREED_AT_ONCE])
            )
        )
    if _leases:
        freed += int(await connection.delete(*_leases))
    if freed:
        log.info("queue_locks_freed", extra={"queue": queue, "jobs": freed})
    return freed


async def _keep(connection: Redis) -> None:
    while True:
        await asyncio.sleep(KEEP_S)
        with suppress(Exception):
            await connection.ping()


async def take_queue(queue: str, *, leases: tuple[str, ...] = ()) -> None:
    """At start-up, before the first job is taken. Never raises: without it a job waits for its
    lock to run out, and a worker that did not start would leave them all waiting.

    `leases` are freed with the locks: a job killed while it held one runs again at once and
    would find it taken, by nobody."""
    global _queue, _leases, _connection, _keeper
    await _let_go()
    _queue, _leases = queue, leases
    _connection = Redis.from_url(
        get_settings().redis_url,
        client_name=WORKER_NAME_PREFIX + queue,
        single_connection_client=True,
        decode_responses=True,
        socket_connect_timeout=2,
        socket_timeout=2,
    )
    try:
        await _free(_connection, queue)
    except Exception as exc:
        log.warning("queue_locks_not_freed", extra={"queue": queue, "error": type(exc).__name__})
    _keeper = asyncio.create_task(_keep(_connection))


async def leave_queue() -> None:
    """At shutdown, when this worker's own jobs have ended: the job it locked and never started is
    free at once, also for a release that does not free it at its start."""
    if _connection is None:
        return
    try:
        await _free(_connection, _queue)
    except Exception as exc:
        log.warning("queue_locks_not_freed", extra={"queue": _queue, "error": type(exc).__name__})
    await _let_go()


async def _let_go() -> None:
    global _connection, _keeper
    if _keeper is not None:
        _keeper.cancel()
        _keeper = None
    if _connection is not None:
        with suppress(Exception):
            await _connection.aclose()
        _connection = None


__all__ = ["KEEP_S", "WORKER_NAME_PREFIX", "leave_queue", "take_queue"]
