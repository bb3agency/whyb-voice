"""The calls an appointment places, through the call-back tick (docs/APPOINTMENTS.md §3).

No second dial path. A due call becomes a `scheduled_callbacks` row keyed
`appointment:<id>:<version>:<kind>:<attempt>`; `workers/callbacks` puts it through the gate and
dials it, and asks `still_wanted` first. `settle` then reads what became of it off that row and
its call.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST, clock_words, ist_wall_clock
from whyb_shared.spoken_numbers import said_at, said_when
from whyb_shared.spoken_style import booking_line_in

from apps.api.actions.execution import agent_language
from apps.api.appointments import rules, service
from apps.api.appointments import settings as own
from apps.api.appointments.models import CALL_KINDS, CallKind
from apps.api.callbacks import service as callbacks
from apps.api.compliance.service import PERSON_LEVEL_REFUSALS
from apps.api.core.logging import get_logger
from apps.api.crm.outcomes import unserved_sql
from apps.api.db.base import uuid7
from apps.api.tenancy.own_words import words_for

log = get_logger(__name__)

KEY_PREFIX: Final = "appointment:"
#: At most this many of one account's calls are booked per tick; the next takes the rest.
BOOKED_PER_TICK: Final = 50
#: What the client reads on a call that was stood down before it was dialled.
STALE_REASON: Final = "The booking changed, so this call was not needed."
#: A late call booked but not dialled within this long of its moment is no longer worth placing:
#: they have come, or are not coming.
LATE_CALL_LASTS: Final = timedelta(minutes=30)


@dataclass(frozen=True, slots=True)
class CallRef:
    appointment_id: UUID
    version: int
    kind: CallKind
    attempt: int


def key_of(ref: CallRef) -> str:
    return f"{KEY_PREFIX}{ref.appointment_id}:{ref.version}:{ref.kind}:{ref.attempt}"


def parse_key(key: str | None) -> CallRef | None:
    if not key or not key.startswith(KEY_PREFIX):
        return None
    parts = key.removeprefix(KEY_PREFIX).split(":")
    if len(parts) != 4 or parts[2] not in CALL_KINDS:
        return None
    try:
        return CallRef(UUID(parts[0]), int(parts[1]), parts[2], int(parts[3]))
    except ValueError:
        return None


# --- booking what is due -------------------------------------------------------------------


async def _somebody_arrived(session: AsyncSession, now: datetime) -> bool:
    """Has anybody been marked as arrived today? A desk that marks nobody would have everyone in
    its waiting room rung to ask where they are."""
    start, end = service.day_bounds(ist_wall_clock(now).date())
    return bool(
        await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM appointments WHERE arrived_at >= :start "
                "AND arrived_at < :end)"
            ),
            {"start": start, "end": end},
        )
    )


async def book_due(session: AsyncSession, *, tenant_id: UUID, now: datetime) -> int:
    rows = (
        await session.execute(
            text(
                "SELECT id FROM appointments WHERE next_call_at <= :now AND call_booked_at IS NULL "
                "ORDER BY next_call_at, id LIMIT :n FOR UPDATE SKIP LOCKED"
            ),
            {"now": now, "n": BOOKED_PER_TICK},
        )
    ).scalars()
    due = [UUID(str(row)) for row in rows]
    if not due:
        return 0
    resolved = await own.resolve(session, tenant_id=tenant_id)
    marks_arrivals = await _somebody_arrived(session, now)
    booked = 0
    for appointment_id in due:
        row = await service.get(session, appointment_id)
        kind = row.call_kind
        assert kind is not None and row.phone_e164 is not None
        if kind == "late" and not (marks_arrivals or row.call_by_person):
            await _no_call(session, appointment_id, "off")
            continue
        if resolved.agent_id is None:
            await _no_call(session, appointment_id, "no_agent")
            continue
        ref = CallRef(row.id, row.version, kind, row.call_attempt)
        await callbacks.book(
            session,
            callback_id=uuid7(),
            tenant_id=tenant_id,
            agent_id=resolved.agent_id,
            source_call_id=None,
            source_execution_id=key_of(ref),
            lead_id=row.lead_id,
            phone_e164=row.phone_e164,
            requested_at=now,
            booked_at=now,
            note=None,
            language=None,
        )
        await session.execute(
            text(
                "UPDATE appointments SET next_call_at = NULL, call_booked_at = :now, "
                "calls_made = calls_made + 1 WHERE id = :id"
            ),
            {"id": appointment_id, "now": now},
        )
        booked += 1
    return booked


async def _no_call(session: AsyncSession, appointment_id: UUID, why: rules.NoCall) -> None:
    await session.execute(
        text(
            "UPDATE appointments SET next_call_at = NULL, call_booked_at = NULL, call_kind = NULL, "
            "no_call_reason = :why WHERE id = :id"
        ),
        {"id": appointment_id, "why": why},
    )


# --- before the dial -----------------------------------------------------------------------


async def still_wanted(session: AsyncSession, ref: CallRef, *, now: datetime | None = None) -> bool:
    """Asked at the moment of dialling: the booking is as it was when this call was planned, its
    question is still open, and a reminder still comes before the time."""
    moment = now or datetime.now(UTC)
    found = (
        await session.execute(
            text(
                "SELECT version, state, starts_at, call_booked_at FROM appointments WHERE id = :id"
            ),
            {"id": ref.appointment_id},
        )
    ).first()
    if found is None or found[0] != ref.version or found[1] in rules.OVER or found[3] is None:
        return False
    if ref.kind == "reminder":
        return bool(found[1] == "booked" and moment < found[2])
    return bool(found[1] != "wants_time" and moment - found[3] <= LATE_CALL_LASTS)


async def what_for(session: AsyncSession, ref: CallRef, *, agent_id: UUID) -> str:
    """What the agent is told this call is for: the day and time, and nothing of what the visit is
    about, because whoever picks up may not be the person."""
    row = await service.get(session, ref.appointment_id)
    language = await agent_language(session, agent_id)
    now, tenant_id = datetime.now(UTC), await _tenant(session)
    line = await line_for(
        session, ref.kind, row.starts_at, tenant_id=tenant_id, language=language, now=now
    )
    booking = (await words_for(session, tenant_id)).booking
    return brief(row, ref.kind, booking=booking, line=line, now=now)


async def _tenant(session: AsyncSession) -> UUID:
    return UUID(str(await session.scalar(text("SELECT current_setting('app.tenant_id')"))))


async def line_for(
    session: AsyncSession,
    kind: CallKind,
    at: datetime,
    *,
    tenant_id: UUID,
    language: str | None,
    now: datetime,
) -> str:
    """The approved line of this call with the business's own words in it, or ""."""
    when = said_when(at, language, now=now) or _when(at, now)
    local = ist_wall_clock(at)
    today = local.date() == ist_wall_clock(now).date()
    business = await session.scalar(
        text("SELECT name FROM organizations WHERE id = :id"), {"id": tenant_id}
    )
    return booking_line_in(
        language,
        kind,
        booking=(await words_for(session, tenant_id)).booking,
        business=str(business or ""),
        when=when,
        # The time alone means today's.
        time=said_at(local, language) if today else when,
    )


def _when(at: datetime, now: datetime) -> str:
    local = at.astimezone(IST)
    days = (local.date() - ist_wall_clock(now).date()).days
    day = {0: "today", 1: "tomorrow"}.get(days, f"on {local:%A} {local.day} {local:%B}")
    return f"{day} at {clock_words(local).lower()}"


def brief(row: service.Row, kind: CallKind, *, booking: str, line: str, now: datetime) -> str:
    when = _when(row.starts_at, now)
    whom = f" It is with {row.with_whom}." if row.with_whom else ""
    asks = (
        f"Their {booking} is {when}.{whom} Remind them and ask only if they are coming."
        if kind == "reminder"
        else f"Their {booking} was {when} and they have not come.{whom} Ask only if they are still "
        "coming or want another time."
    )
    said = f' Say it like this: "{line}"' if line else ""
    return (
        f"First make sure it is them. {asks}{said} Record their answer with answer_booking. To "
        f"anyone else say only that you will call again, and never what the {booking} is for. "
        "Nothing else from your script."
    )


# --- after it ------------------------------------------------------------------------------

Ended = Literal["answered", "missed", "refused", "failed"]

_ENDED_SQL: Final = text(
    "SELECT s.status, s.last_refusal_rule, c.id AS call_id, "
    f"(c.status = 'completed' AND coalesce(c.outcome_tag, '') <> 'missed' AND NOT "
    f"{unserved_sql('c')}) AS spoke, c.ended_at IS NOT NULL AS over "
    "FROM scheduled_callbacks s LEFT JOIN calls c ON c.id = s.last_call_id "
    "WHERE s.source_execution_id = :key"
)


async def settle(session: AsyncSession, *, tenant_id: UUID, now: datetime) -> int:
    """Read back every call booked and not yet read, and plan what follows."""
    rows = (
        await session.execute(
            text(
                "SELECT id FROM appointments WHERE call_booked_at IS NOT NULL ORDER BY id "
                "LIMIT :n FOR UPDATE SKIP LOCKED"
            ),
            {"n": BOOKED_PER_TICK * 4},
        )
    ).scalars()
    waiting = [UUID(str(row)) for row in rows]
    if not waiting:
        return 0
    resolved = await own.resolve(session, tenant_id=tenant_id)
    done = 0
    for appointment_id in waiting:
        row = await service.get(session, appointment_id)
        assert row.call_kind is not None and row.call_booked_at is not None
        ref = CallRef(row.id, row.version, row.call_kind, row.call_attempt)
        found = (await session.execute(_ENDED_SQL, {"key": key_of(ref)})).first()
        if found is not None and found.status in callbacks.LIVE_STATUSES:
            continue
        call_id = UUID(str(found.call_id)) if found is not None and found.call_id else None
        ended: Ended
        if found is None or found.status in ("failed", "missed"):
            ended = "failed"
        elif found.status == "refused":
            ended = "refused"
        elif found.status == "cancelled":
            # Stood down before it was dialled: planned again as the booking stands now.
            await _read_back(session, row, calls=-1)
            fresh = await service.get(session, row.id)
            await service.replan(session, fresh, resolved, now=now)
            continue
        else:
            ended = "answered" if found.spoke else "missed"
        await _record(
            session,
            row,
            ref,
            ended,
            rule=found.last_refusal_rule if found is not None else None,
            call_id=call_id,
            resolved=resolved,
            tenant_id=tenant_id,
            now=now,
        )
        done += 1
    return done


async def _read_back(session: AsyncSession, row: service.Row, *, calls: int = 0) -> None:
    await session.execute(
        text(
            "UPDATE appointments SET call_booked_at = NULL, "
            "calls_made = greatest(calls_made + :calls, 0) WHERE id = :id"
        ),
        {"id": row.id, "calls": calls},
    )


async def _record(
    session: AsyncSession,
    row: service.Row,
    ref: CallRef,
    ended: Ended,
    *,
    rule: str | None,
    call_id: UUID | None,
    resolved: own.Resolved,
    tenant_id: UUID,
    now: datetime,
) -> None:
    by = service.Actor("agent", call_id=call_id)
    await _read_back(session, row)
    if ended == "answered":
        await session.execute(
            text("UPDATE appointments SET asked_at = :now WHERE id = :id"),
            {"id": row.id, "now": now},
        )
    if ended in ("missed", "failed"):
        planned = rules.Planned(ref.kind, row.call_booked_at or now, ref.attempt)
        again = rules.next_try(planned, starts_at=row.starts_at, figures=resolved.figures, now=now)
        if again is not None and row.state == "booked":
            await service.note(session, row.id, f"{ref.kind}_tried", by, tenant_id=tenant_id)
            await session.execute(
                text(
                    "UPDATE appointments SET call_kind = :kind, call_attempt = :attempt, "
                    "next_call_at = :at, no_call_reason = NULL WHERE id = :id"
                ),
                {
                    "id": row.id,
                    "kind": again.kind,
                    "attempt": again.attempt,
                    "at": again.at,
                },
            )
            return
    kind = {"answered": "answered", "refused": "refused"}.get(ended, "missed")
    await service.note(session, row.id, f"{ref.kind}_{kind}", by, tenant_id=tenant_id)
    if ref.kind == "reminder" and ended in ("missed", "failed") and row.state == "booked":
        await session.execute(
            text("UPDATE appointments SET state = 'no_answer', updated_at = now() WHERE id = :id"),
            {"id": row.id},
        )
    fresh = await service.get(session, row.id)
    await service.replan(session, fresh, resolved, now=now)
    if ended == "refused":
        # A person who may not be called is not planned again; an account that cannot call is.
        why: rules.NoCall = "refused" if rule in PERSON_LEVEL_REFUSALS else "account"
        await _no_call(session, row.id, why)
    log.info(
        "appointment_call_ended",
        extra={"appointment_id": str(row.id), "kind": ref.kind, "ended": ended},
    )


__all__ = [
    "KEY_PREFIX",
    "STALE_REASON",
    "CallRef",
    "book_due",
    "brief",
    "key_of",
    "line_for",
    "parse_key",
    "settle",
    "still_wanted",
    "what_for",
]
