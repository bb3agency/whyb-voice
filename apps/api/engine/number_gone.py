"""Whether the phone company said that no phone has a number we rang.

Its own word, read from our loop's record of the call (`voice_calls.cause`), so business code asks a
question and never reads a carrier's vocabulary (hard rule 2). A call on another engine has no such
record and answers no: its number is tried again like any other nobody picked up on.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.engine.carriers import no_such_number

_CALLS_SQL: Final = text(
    "SELECT id, carrier, cause FROM voice_calls WHERE id = ANY(CAST(:calls AS uuid[]))"
)


async def met_no_such_number(session: AsyncSession, call_id: UUID) -> bool:
    """Did this call end because its number does not exist? In the client's own session."""
    return call_id in await those_with_no_such_number(session, [call_id])


async def those_with_no_such_number(session: AsyncSession, call_ids: Sequence[UUID]) -> set[UUID]:
    """Which of these calls ended because the number does not exist, for a page of people."""
    if not call_ids:
        return set()
    rows = await session.execute(_CALLS_SQL, {"calls": list(call_ids)})
    return {row[0] for row in rows if no_such_number(row[1], row[2])}


__all__ = ["met_no_such_number", "those_with_no_such_number"]
