"""Telling a business's own people about a caller who is being put through to them (D-1380).

The line calls these three in the transaction that writes what happened: `tell_ringing` when phones
begin to ring, `tell_taken` when somebody has the caller, `tell_missed` when nobody had. Each
decides itself whether anything is sent, and only writes rows of ids to the outbox: the caller is on
the line meanwhile, and no name, number or reason is stored a second time. The sending is
`workers/handoff_messages`.

HOW FAST. The commit wakes the outbox (`reliability/outbox_wake`) and every job here is on the
default queue, which holds no document reads or other slow work (`core/queue.BULK_JOBS`): normally
one or two seconds. A wake that is missed waits for the ten-second tick, still inside the ringing. A
"ringing" message later than `hand_over_message_late_seconds` is dropped.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime
from typing import Any, Final, Literal, get_args
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.config import Settings

from apps.api.core.settings import get_settings
from apps.api.reliability.service import enqueue_outbox_once

Kind = Literal["ringing", "taken", "missed"]
KINDS: Final[tuple[Kind, ...]] = get_args(Kind)

WHATSAPP_JOB: Final = "send_hand_over_whatsapp"
PHONE_JOB: Final = "push_hand_over"
MISSED_JOB: Final = "tell_urgent_missed"


@dataclass(frozen=True, slots=True)
class _Attempt:
    tenant_id: UUID
    agent_id: UUID
    urgent: bool
    whatsapp_on: bool
    rang: tuple[UUID, ...]
    taken_by: UUID | None


_ATTEMPT_SQL: Final = text(
    "SELECT h.tenant_id, h.agent_id, h.urgent, a.handoff_whatsapp, h.rang_member_ids, h.member_id "
    "FROM handoff_attempts h JOIN agents a ON a.id = h.agent_id WHERE h.id = :id"
)
_TAKES_URGENT_SQL: Final = text(
    "SELECT id FROM agent_handoff_members WHERE agent_id = :aid AND active AND takes_urgent "
    "ORDER BY position"
)


async def _read(session: AsyncSession, attempt_id: UUID) -> _Attempt | None:
    row = (await session.execute(_ATTEMPT_SQL, {"id": attempt_id})).first()
    if row is None:
        return None
    taken_by = None if row[5] is None else UUID(str(row[5]))
    rang = tuple(UUID(str(m)) for m in row[4] or [])
    return _Attempt(
        tenant_id=UUID(str(row[0])),
        agent_id=UUID(str(row[1])),
        urgent=bool(row[2]),
        whatsapp_on=bool(row[3]),
        rang=rang or ((taken_by,) if taken_by else ()),
        taken_by=taken_by,
    )


def template_for(kind: Kind, *, urgent: bool, settings: Settings) -> str | None:
    """The approved template for this message, or None where nothing goes on WhatsApp: an ordinary
    hand-over is told of while the phone rings and not after."""
    name: str | None = None
    if kind == "ringing":
        name = (
            settings.whatsapp_template_urgent_ringing
            if urgent
            else settings.whatsapp_template_caller_ringing
        )
    elif urgent:
        name = (
            settings.whatsapp_template_urgent_taken
            if kind == "taken"
            else settings.whatsapp_template_urgent_missed
        )
    return ((name or "").strip() or None) if settings.whatsapp_enabled else None


async def _queue(
    session: AsyncSession,
    attempt: _Attempt,
    attempt_id: UUID,
    kind: Kind,
    people: tuple[UUID, ...],
) -> None:
    common: dict[str, Any] = {
        "tenant_id": str(attempt.tenant_id),
        "attempt_id": str(attempt_id),
        "kind": kind,
        "at": datetime.now(UTC).isoformat(),
        # Who had the caller when this was said: somebody taking them later makes a "missed" untrue.
        "taken_by": str(attempt.taken_by) if attempt.taken_by else None,
    }
    if attempt.whatsapp_on and template_for(kind, urgent=attempt.urgent, settings=get_settings()):
        for member_id in people:
            await enqueue_outbox_once(
                session,
                job=WHATSAPP_JOB,
                payload={**common, "member_id": str(member_id)},
                dedupe_key=f"hand-over:{kind}:whatsapp:{attempt_id}:{member_id}",
            )
    # Per person as well: an ordinary caller rings one person after another, on one attempt.
    for member_id in people if kind != "missed" else ():
        await enqueue_outbox_once(
            session,
            job=PHONE_JOB,
            payload={**common, "member_id": str(member_id)},
            dedupe_key=f"hand-over:{kind}:phone:{attempt_id}:{member_id}",
        )


async def tell_ringing(session: AsyncSession, *, attempt_id: UUID) -> None:
    """Their phones are ringing: who is calling, on what number, and why. Asked again for the same
    hand-over it tells only the people rung since."""
    attempt = await _read(session, attempt_id)
    if attempt is not None:
        await _queue(session, attempt, attempt_id, "ringing", attempt.rang)


async def tell_taken(session: AsyncSession, *, attempt_id: UUID) -> None:
    """Somebody has the urgent caller: the others who were rung need do nothing."""
    attempt = await _read(session, attempt_id)
    if attempt is None or not attempt.urgent or attempt.taken_by is None:
        return
    others = tuple(m for m in attempt.rang if m != attempt.taken_by)
    await _queue(session, attempt, attempt_id, "taken", others)


async def tell_missed(session: AsyncSession, *, attempt_id: UUID) -> None:
    """Nobody had the urgent caller, or for so short a talk that it may have been a voicemail: ring
    them now. On WhatsApp to everybody rung, or to everybody who takes urgent calls when no phone
    could be rung; and always by the bell, the app and email, so that it never passes in silence."""
    attempt = await _read(session, attempt_id)
    if attempt is None or not attempt.urgent:
        return
    people = attempt.rang
    if not people:
        rows = await session.execute(_TAKES_URGENT_SQL, {"aid": attempt.agent_id})
        people = tuple(UUID(str(m)) for m in rows.scalars())
    await _queue(session, attempt, attempt_id, "missed", people)
    await enqueue_outbox_once(
        session,
        job=MISSED_JOB,
        payload={
            "tenant_id": str(attempt.tenant_id),
            "attempt_id": str(attempt_id),
            "taken_by": str(attempt.taken_by) if attempt.taken_by else None,
        },
        dedupe_key=f"hand-over:missed:{attempt_id}",
    )


__all__ = [
    "KINDS",
    "MISSED_JOB",
    "PHONE_JOB",
    "WHATSAPP_JOB",
    "Kind",
    "tell_missed",
    "tell_ringing",
    "tell_taken",
    "template_for",
]
