"""Whether the phone company said that no phone has a number we rang.

Its own word, read from our loop's record of the call (`voice_calls.cause`), so business code asks a
question and never reads a carrier's vocabulary (hard rule 2). A call on another engine has no such
record and answers no: its number is tried again like any other nobody picked up on.
"""

from __future__ import annotations

from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.engine.carriers import no_such_number

_CALL_SQL: Final = text("SELECT carrier, cause FROM voice_calls WHERE id = :call")


async def met_no_such_number(session: AsyncSession, call_id: UUID) -> bool:
    """Did this call end because its number does not exist? In the client's own session."""
    row = (await session.execute(_CALL_SQL, {"call": call_id})).first()
    return row is not None and no_such_number(row[0], row[1])


__all__ = ["met_no_such_number"]
