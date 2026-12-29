"""What somebody on the phone says about their booking (docs/APPOINTMENTS.md §4).

One tool, `answer_booking`, on every call of an account that keeps bookings here: on a reminder or
a late call it takes the answer; when a person rings in about their own booking it moves or cancels
it. The booking is the one the call was placed for, else the next one held under the number they
ring from, so nobody can ask about somebody else's.

A new time is given on the call only where a calendar can say it is free. Everything the agent is
told to say comes back as `say`, and never what the visit is for.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST, clock_words, parse_clock, parse_day, today_in_india

from apps.api.actions.execution import agent_language, spoken_time
from apps.api.appointments import calls, openings, service
from apps.api.appointments import settings as own
from apps.api.appointments.settings import CalendarRef
from apps.api.core.logging import get_logger
from apps.api.db.session import tenant_session

log = get_logger(__name__)

TOOL_NAME: Final = "answer_booking"
#: How many other times are offered at once: what a person can hold in their head.
OFFERED: Final = 2


@dataclass(frozen=True, slots=True)
class Answer:
    status: str
    say: str


async def offered_on(session: AsyncSession, tenant_id: UUID) -> bool:
    """Whether this account's agents hold the tool: it keeps bookings here."""
    return (await own.resolve(session, tenant_id=tenant_id)).shown


async def _booking(
    session: AsyncSession, *, call_id: UUID, phone_e164: str, now: datetime
) -> service.Row | None:
    placed_for = await session.scalar(
        text(
            "SELECT source_execution_id FROM scheduled_callbacks WHERE last_call_id = :call "
            "AND left(source_execution_id, 12) = 'appointment:' LIMIT 1"
        ),
        {"call": call_id},
    )
    ref = calls.parse_key(placed_for)
    if ref is not None:
        row = await service.get(session, ref.appointment_id, lock=True)
        return None if row.state == "cancelled" else row
    return await service.next_for_phone(session, phone_e164, now=now, lock=True)


def _wanted(args: dict[str, str], row: service.Row, now: datetime) -> tuple[date, time] | None:
    """The day and time asked for; a time alone is on the booking's own day, a day alone at its
    own time."""
    day = parse_day(args.get("day") or "", now)
    clock = parse_clock(args.get("time") or "")
    if day is None and clock is None:
        return None
    held = row.starts_at.astimezone(IST)
    return day or held.date(), clock or held.time()


async def answer(
    tenant_id: UUID,
    *,
    agent_id: UUID,
    call_id: UUID,
    phone_e164: str,
    args: dict[str, str],
) -> Answer:
    now = datetime.now(UTC)
    said = (args.get("answer") or "").strip().lower()
    by = service.Actor("caller", call_id=call_id)
    async with tenant_session(tenant_id) as session:
        language = await agent_language(session, agent_id)
        row = await _booking(session, call_id=call_id, phone_e164=phone_e164, now=now)
        if row is None:
            return Answer(
                "none_found",
                "There is no booking under the number they are calling from. Say so plainly, and "
                "do not guess whose booking it could be.",
            )
        at = spoken_time(row.starts_at, language)
        if said == "coming":
            await service.said_coming(session, row, tenant_id=tenant_id, by=by)
            return Answer("coming", "It is noted. Thank them and end the call politely.")
        if said == "cancel":
            await service.cancel(session, row, tenant_id=tenant_id, by=by)
            return Answer("cancelled", f"Their booking for {at} is cancelled. Tell them so once.")
        if said != "new_time":
            return Answer(
                "tell_time",
                f"Their booking is {at}. Tell them, and ask if they are coming. Then call this "
                "again with their answer.",
            )
        wanted = _wanted(args, row, now)
        if wanted is None:
            return Answer(
                "no_time",
                f"{today_in_india(now)} Ask once which day and time suits them, then call this "
                "again with both.",
            )
        starts_at = datetime.combine(wanted[0], wanted[1], IST).astimezone(UTC)
        if starts_at <= now:
            return Answer(
                "time_in_past",
                f"{today_in_india(now)} That time has passed. Ask for a later one.",
            )
        return await _new_time(
            session,
            row,
            starts_at,
            args,
            tenant_id=tenant_id,
            language=language,
            by=by,
        )


async def _new_time(
    session: AsyncSession,
    row: service.Row,
    starts_at: datetime,
    args: dict[str, str],
    *,
    tenant_id: UUID,
    language: str | None,
    by: service.Actor,
) -> Answer:
    lasts: timedelta = row.ends_at - row.starts_at
    calendar = (
        CalendarRef(row.credential_id, row.calendar_id)
        if row.credential_id is not None and row.calendar_id is not None
        else None
    )
    found = (
        await openings.look(
            session,
            tenant_id=tenant_id,
            calendar=calendar,
            starts_at=starts_at,
            lasts=lasts,
            own=(row.starts_at, row.ends_at),
        )
        if calendar is not None
        else None
    )
    at = spoken_time(starts_at, language)
    if found is None:
        await service.wants_time(
            session,
            row,
            wanted_at=starts_at,
            words=args.get("said_when"),
            tenant_id=tenant_id,
            by=by,
        )
        return Answer(
            "asked",
            f"It is noted that they want {at}. Nothing has moved yet: tell them the business will "
            "confirm it, and do not promise the time.",
        )
    if not found.free:
        others = " or ".join(
            f"{spoken_time(offer, language)} (day {offer.astimezone(IST):%Y-%m-%d}, time "
            f"{clock_words(offer.astimezone(IST))})"
            for offer in found.offers[:OFFERED]
        )
        if not others:
            return Answer(
                "taken",
                "That time cannot be given, and nothing else is free that day. Ask for another "
                "day, then call this again.",
            )
        return Answer(
            "taken", f"That time cannot be given. Offer {others}. Then call this again with theirs."
        )
    if (args.get("confirmed") or "").strip().lower() not in {"yes", "true"}:
        return Answer(
            "free",
            f"{at} is free. Nothing has moved yet: say it once as a question, and when they agree "
            "call this again with the same day and time and confirmed yes.",
        )
    await service.move(
        session,
        row,
        starts_at=starts_at,
        ends_at=starts_at + lasts,
        tenant_id=tenant_id,
        by=by,
    )
    log.info("appointment_moved_on_a_call", extra={"appointment_id": str(row.id)})
    return Answer("moved", f"It is moved to {at}. Tell them once, thank them and say goodbye.")


__all__ = ["TOOL_NAME", "Answer", "answer", "offered_on"]
