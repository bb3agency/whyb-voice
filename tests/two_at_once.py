"""Two transactions on one row, in a known order: the second is started while the first still
holds the row, and the first commits only once the second waits for it (or has finished)."""

from __future__ import annotations

import asyncio
import uuid
from collections.abc import Awaitable, Callable, Coroutine
from typing import Any

from apps.api.db.session import tenant_session, untenanted_session
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

#: Under the ten seconds a statement may wait for a lock (`db_statement_timeout_ms`).
_GIVE_UP_S = 8.0


async def _waits_for(pid: int) -> bool:
    async with untenanted_session() as session:
        return bool(
            await session.scalar(
                text(
                    "SELECT EXISTS (SELECT 1 FROM pg_stat_activity "
                    "WHERE :pid = ANY(pg_blocking_pids(pid)))"
                ),
                {"pid": pid},
            )
        )


async def held_until_it_waits[T](
    holder: AsyncSession, second: Callable[[], Coroutine[Any, Any, T]]
) -> asyncio.Task[T]:
    """`second`, begun now, and given back once it waits for what `holder` holds or has ended."""
    pid = int((await holder.execute(text("SELECT pg_backend_pid()"))).scalar_one())
    task = asyncio.create_task(second())
    async with asyncio.timeout(_GIVE_UP_S):
        # Only Postgres knows that one backend waits for another, so it is asked.
        while not task.done():
            if await _waits_for(pid):
                break
            await asyncio.sleep(0.01)
    return task


async def beside[T](
    tenant_id: uuid.UUID,
    first: Callable[[AsyncSession], Awaitable[object]],
    second: Callable[[], Awaitable[T]],
    *,
    then: Callable[[AsyncSession], Awaitable[object]] | None = None,
) -> T:
    """`second`, begun while `first`'s writes are held and not yet committed. `then` is what the
    first goes on to do once the second waits for it."""

    async def run() -> T:
        return await second()

    async with asyncio.timeout(_GIVE_UP_S + 20):
        async with tenant_session(tenant_id) as holder:
            await first(holder)
            task = await held_until_it_waits(holder, run)
            if then is not None:
                await then(holder)
        return await task


__all__ = ["beside", "held_until_it_waits"]
