"""One lazily-built async Redis client per process.

Redis is used for: the health PING, the load-shed mode cache, the webhook fast-path
dedupe (SETNX), and ARQ's queue. It is never a system of record — every durable truth
is in Postgres (BACKEND-PATTERNS §4).

It is explicitly NOT used to serialize the audit chain or to cache its head; that used
to be listed here and the listing outlived the code. A lease with a TTL cannot bound a
database transaction, and a cached head is erased by the ROLLBACK that erases the row it
names — so both live in Postgres now, as `pg_advisory_xact_lock` and as the last row of
`audit_log`. See `apps/api/compliance/audit.py` and D-59.
"""

from __future__ import annotations

import time
from typing import Any, Final

from redis.asyncio import Redis
from redis.asyncio.connection import AbstractConnection, Connection, ConnectionPool
from redis.exceptions import ResponseError
from redis.exceptions import TimeoutError as RedisSilent

from apps.api.core.settings import get_settings

#: How long nobody asks a Redis that let a command run into its time limit; then one caller does.
SILENT_FOR_S: Final = 2.0


class RedisNotAskedError(RedisSilent):
    """The command never left: no connection was opened for it, so nothing it was to do is half
    done, and a job it ended may run again (`workers/job_failure`)."""


class _Silence:
    """Whether Redis is taking connections and answering nothing.

    One that refuses costs nobody anything. A silent one costs its two seconds to every command, and
    a page asks four to ten one after the other. So the first that runs out of time spares the rest:
    until `SILENT_FOR_S` is over they fail at once, as they would have two seconds later."""

    def __init__(self) -> None:
        self._ask_from = 0.0

    def noticed(self) -> None:
        self._ask_from = time.monotonic() + SILENT_FOR_S

    def answered(self) -> None:
        self._ask_from = 0.0

    def may_ask(self) -> bool:
        if not self._ask_from:
            return True
        if time.monotonic() < self._ask_from:
            return False
        # This caller finds out for everybody; the others wait for what it finds.
        self.noticed()
        return True


_silence = _Silence()


class _Heard(Connection):
    """A connection that says whether it was answered. A `rediss://` address brings its own class
    instead (`parse_url`), and then a silence is not noticed, only waited out."""

    async def connect(self) -> None:
        try:
            await super().connect()  # type: ignore[no-untyped-call]
        except RedisSilent as exc:
            _silence.noticed()
            raise RedisNotAskedError(str(exc)) from exc

    async def read_response(self, *args: Any, **kwargs: Any) -> Any:
        try:
            said = await super().read_response(*args, **kwargs)
        except RedisSilent:
            _silence.noticed()
            raise
        except ResponseError:
            _silence.answered()
            raise
        _silence.answered()
        return said


class _Pool(ConnectionPool):
    """redis-py 5 opens a connection while it holds the pool's lock, so with a silent Redis every
    command of the process waited its two seconds in one queue: 30 people at once, minutes. Taking
    a connection from the pool awaits nothing, so it needs no lock; opening it is done outside."""

    async def get_connection(
        self, command_name: Any = None, *keys: Any, **options: Any
    ) -> AbstractConnection:
        if not _silence.may_ask():
            raise RedisNotAskedError("Redis did not answer a moment ago")
        connection: AbstractConnection = self.get_available_connection()  # type: ignore[no-untyped-call]
        try:
            await self.ensure_connection(connection)
        except BaseException:
            await self.release(connection)
            raise
        return connection


_client: Redis | None = None


def get_redis() -> Redis:
    global _client
    if _client is None:
        pool = _Pool.from_url(
            get_settings().redis_url,
            connection_class=_Heard,
            decode_responses=True,
            socket_connect_timeout=2,
            socket_timeout=2,
            health_check_interval=30,
        )
        _client = Redis.from_pool(pool)
    return _client


_RELEASE_LUA = (
    "if redis.call('get', KEYS[1]) == ARGV[1] then "
    "return redis.call('del', KEYS[1]) else return 0 end"
)


async def release_lease(redis: Redis, key: str, token: str) -> bool:
    """Delete a `SET NX` lease only while it still holds `token`: a holder whose lease
    expired and was taken by another must not free the new holder's. True if it was ours."""
    return bool(await redis.eval(_RELEASE_LUA, 1, key, token))  # type: ignore[misc]


async def close_redis() -> None:
    global _client
    if _client is not None:
        await _client.aclose()
        _client = None
    _silence.answered()


__all__ = ["RedisNotAskedError", "close_redis", "get_redis", "release_lease"]
