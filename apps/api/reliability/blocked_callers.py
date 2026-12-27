"""Callers an account stopped answering, at the door (D-1288).

`blocked_callers` is the truth and is asked only for a caller somebody stopped. That is known from a
flag in Redis: a keyed digest of the caller's number, set when a number is stopped. A flag that is
missing costs one picked-up call, which our API refuses before an agent is chosen
(`worker/voice_service._answer`) and which sets it again; one that is stale costs one database read.

`apps/voice-runtime` asks this of every call that comes in, so whatever goes wrong here the call is
answered as it always was. No number is logged or kept readable in Redis (hard rule 6).
"""

from __future__ import annotations

import asyncio
import hashlib
import hmac
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis
from apps.api.db.session import dialled_number_session, tenant_session
from apps.api.reliability.engine_intake_keys import intake_ring

log = get_logger(__name__)

#: The most one caller waits on this look, database included.
BLOCKED_LOOK_S: Final = 0.5
#: Renewed by every call that finds it missing.
_FLAG_KEPT_S: Final = 90 * 24 * 3600
#: Longer than the phone company's records of a day are read (`workers/carrier_reconcile`).
_REFUSED_KEPT_S: Final = 4 * 24 * 3600


def _flag_key(phone_e164: str) -> str:
    digest = hmac.new(
        intake_ring().active.material, b"whyb/blocked-caller/v1\x00" + phone_e164.encode(), "sha256"
    )
    return f"whyb:voice:stopped-caller:{digest.hexdigest()}"


def _refused_key(carrier_call_id: str) -> str:
    named = hashlib.sha256(carrier_call_id.encode()).hexdigest()[:32]
    return f"whyb:voice:stopped-call:{named}"


async def flag(phone_e164: str) -> None:
    """Unset, the caller's next call is refused a moment later and sets it."""
    try:
        await get_redis().set(_flag_key(phone_e164), "1", ex=_FLAG_KEPT_S)
    except Exception as exc:
        log.warning("blocked_caller_unflagged", extra={"error": type(exc).__name__})


async def unflag(phones: list[str]) -> None:
    """Another account may have stopped the same person: their next call sets it again."""
    if not phones:
        return
    try:
        await get_redis().delete(*(_flag_key(phone) for phone in phones))
    except Exception as exc:
        log.warning("blocked_caller_flag_kept", extra={"error": type(exc).__name__})


#: Phones a block never holds: the account's own numbers, the one callers know that forwards to us
#: (its calls may all show it, D-746), and the people calls are put through to. Asked at every
#: refusal and not only when a number is stopped: somebody may become a colleague afterwards.
OWN_PHONES_SQL: Final = (
    "SELECT e164 AS phone, 'number' AS whose FROM phone_numbers WHERE released_at IS NULL "
    "UNION ALL SELECT e164, 'number' FROM forwarded_lines "
    "UNION ALL SELECT phone_e164, 'person' FROM business_contacts "
    "UNION ALL SELECT phone_e164, 'person' FROM heal_fallback_phones"
)
_HELD_SQL: Final = (
    f"phone_e164 = :phone AND phone_e164 NOT IN (SELECT o.phone FROM ({OWN_PHONES_SQL}) o)"
)


async def is_blocked(session: AsyncSession, phone_e164: str) -> bool:
    row = await session.execute(
        text(f"SELECT 1 FROM blocked_callers WHERE {_HELD_SQL}"), {"phone": phone_e164}
    )
    return row.first() is not None


async def _refuses(*, caller: str, number: str) -> bool:
    if not await get_redis().exists(_flag_key(caller)):
        return False
    async with dialled_number_session(number) as session:
        tenant = await session.scalar(
            text("SELECT tenant_id FROM phone_numbers WHERE e164 = :e AND released_at IS NULL"),
            {"e": number},
        )
    if tenant is None:
        return False
    async with tenant_session(UUID(str(tenant))) as session:
        return await is_blocked(session, caller)


#: Held until they end, or a look given up on could be collected half way.
_looks: Final[set[asyncio.Task[bool]]] = set()


def _looked(look: asyncio.Task[bool]) -> None:
    _looks.discard(look)
    if not look.cancelled():
        look.exception()


async def turned_away(*, caller: str, number: str, carrier_call_id: str) -> bool:
    """Is this caller one that the holder of `number` does not answer? The call is then noted, so
    that its ending makes no missed call."""
    if not (caller and number and carrier_call_id):
        return False
    look = asyncio.create_task(_refuses(caller=caller, number=number))
    _looks.add(look)
    look.add_done_callback(_looked)
    try:
        # Not `asyncio.timeout`: it waits for the cancelled look to end, and a database that has
        # stopped answering ends a statement up to five seconds later. The caller is on the line.
        done, _ = await asyncio.wait({look}, timeout=BLOCKED_LOOK_S)
        if not done:
            look.cancel()
            raise TimeoutError
        if not look.result():
            return False
    except Exception as exc:  # never a reason not to answer
        log.warning("blocked_caller_unread", extra={"error": type(exc).__name__})
        return False
    await note_turned_away(carrier_call_id)
    log.info("blocked_caller_turned_away")
    return True


async def note_turned_away(carrier_call_id: str) -> None:
    try:
        async with asyncio.timeout(BLOCKED_LOOK_S):
            await get_redis().set(_refused_key(carrier_call_id), "1", ex=_REFUSED_KEPT_S)
    except Exception as exc:  # the row still says it when the call's ending is read
        log.warning("blocked_call_unnoted", extra={"error": type(exc).__name__})


async def was_turned_away(carrier_call_id: str) -> bool:
    try:
        async with asyncio.timeout(BLOCKED_LOOK_S):
            return bool(await get_redis().exists(_refused_key(carrier_call_id)))
    except Exception as exc:
        log.warning("blocked_call_unread", extra={"error": type(exc).__name__})
        return False


async def count_ring(session: AsyncSession, *, caller: str, carrier_call_id: str) -> bool:
    """One more call from a stopped number, once however often its ending is told. False when the
    number is not on this account's list."""
    row = await session.execute(
        text(
            f"UPDATE blocked_callers SET updated_at = now(), "
            "rang = rang + (last_carrier_call_id IS DISTINCT FROM :call)::int, "
            "last_rang_at = now(), last_carrier_call_id = :call "
            f"WHERE {_HELD_SQL} RETURNING 1"
        ),
        {"phone": caller, "call": carrier_call_id[:200]},
    )
    return row.first() is not None


__all__ = [
    "BLOCKED_LOOK_S",
    "OWN_PHONES_SQL",
    "count_ring",
    "flag",
    "is_blocked",
    "note_turned_away",
    "turned_away",
    "unflag",
    "was_turned_away",
]
