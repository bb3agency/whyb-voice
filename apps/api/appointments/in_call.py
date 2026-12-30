"""What somebody on the phone says about their booking (docs/APPOINTMENTS.md §4).

One tool, `answer_booking`, on every call of an account that keeps bookings here: on a reminder or
a late call it takes the answer; when a person rings in about their own booking it moves or cancels
it. The booking is the one the call was placed for, else the one held under the number they ring
from, so nobody can ask about somebody else's. One phone may hold several, a family's or a course
of visits: which is meant is asked before any is changed.

A new time is given on the call only where a calendar can say it is free. Everything the agent is
told to say comes back as `say`, and never what the visit is for.
"""

from __future__ import annotations

from contextlib import AsyncExitStack
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST, clock_words, parse_clock, parse_day, today_in_india

from apps.api.actions.execution import agent_language, calendar_turn, spoken_time
from apps.api.appointments import calls, openings, service
from apps.api.appointments import settings as own
from apps.api.appointments.settings import CalendarRef
from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis
from apps.api.db.session import tenant_session

log = get_logger(__name__)

#: How many other times are offered at once: what a person can hold in their head.
OFFERED: Final = 2
#: How long a new time waits for another booking being made in the same calendar.
TURN_WAIT_S: Final = 1.5
#: How long the booking they named is kept: longer than a call lasts.
_CHOSEN_S: Final = 3 * 3600


@dataclass(frozen=True, slots=True)
class Answer:
    status: str
    say: str


async def offered_on(session: AsyncSession, tenant_id: UUID) -> bool:
    """Whether this account's agents hold the tool: it keeps bookings here."""
    return (await own.resolve(session, tenant_id=tenant_id)).shown


async def _ref(session: AsyncSession, call_id: UUID) -> calls.CallRef | None:
    """The booking this call was placed for, as it then stood."""
    return calls.parse_key(
        await session.scalar(
            text(
                "SELECT source_execution_id FROM scheduled_callbacks WHERE last_call_id = :call "
                "AND left(source_execution_id, 12) = 'appointment:' LIMIT 1"
            ),
            {"call": call_id},
        )
    )


async def _moved_meanwhile(
    session: AsyncSession, row: service.Row, ref: calls.CallRef | None, call_id: UUID
) -> bool:
    """Whether somebody else moved it while this call was on, so that a yes was to the old time."""
    if ref is None or ref.version == row.version:
        return False
    return bool(
        await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM appointment_steps WHERE appointment_id = :id "
                "AND kind = 'moved' AND call_id IS DISTINCT FROM :call "
                "AND at > (SELECT created_at FROM calls WHERE id = :call))"
            ),
            {"id": row.id, "call": call_id},
        )
    )


async def _booking(
    session: AsyncSession,
    ref: calls.CallRef | None,
    *,
    call_id: UUID,
    phone_e164: str,
    args: dict[str, str],
    said: str,
    now: datetime,
) -> service.Row | list[service.Row]:
    """The booking they speak of, or the ones it may be, of which there may be none.

    One named on this call by its day and time is theirs until they name another, so a second
    "cancel" after the first is not of the next booking under the same number."""
    if ref is not None:
        row = await service.get(session, ref.appointment_id, lock=True)
        return [] if row.state == "cancelled" else row
    held = await service.ahead_for_phone(session, phone_e164, now=now)
    # With a new time, the day and time are the ones they want and not the ones they have.
    named = _named(held, args, now) if said != "new_time" else None
    if named is not None:
        await _remember(call_id, named.id)
        return named
    chosen = await _chosen(call_id)
    if chosen is not None:
        return await service.get(session, chosen, lock=True)
    # Two at one time are one visit to whoever asks.
    return held[0] if len({row.starts_at for row in held}) == 1 else held


def _chosen_key(call_id: UUID) -> str:
    return f"appointments:chosen:{call_id}"


async def _remember(call_id: UUID, appointment_id: UUID) -> None:
    try:
        await get_redis().set(_chosen_key(call_id), str(appointment_id), ex=_CHOSEN_S)
    except Exception as exc:
        log.warning("booking_named_not_kept", extra={"error": type(exc).__name__})


async def _chosen(call_id: UUID) -> UUID | None:
    try:
        found = await get_redis().get(_chosen_key(call_id))
    except Exception as exc:
        log.warning("booking_named_not_read", extra={"error": type(exc).__name__})
        return None
    return UUID(str(found)) if found else None


def _named(held: list[service.Row], args: dict[str, str], now: datetime) -> service.Row | None:
    """The one of these the day and time given are of, when they are of one."""
    day, clock = parse_day(args.get("day") or "", now), parse_clock(args.get("time") or "")
    if day is None and clock is None:
        return None
    found = [
        row
        for row in held
        if (at := row.starts_at.astimezone(IST))
        and (day is None or at.date() == day)
        and (clock is None or at.time().replace(second=0, microsecond=0) == clock)
    ]
    return found[0] if len({row.starts_at for row in found}) == 1 else None


def _unreadable(args: dict[str, str], now: datetime) -> bool:
    """A day or a time was given in words we cannot read. Read as left out, it would be the
    booking's own, which is a time they never asked for."""
    day, clock = (args.get("day") or "").strip(), (args.get("time") or "").strip()
    return bool((day and parse_day(day, now) is None) or (clock and parse_clock(clock) is None))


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
    async with AsyncExitStack() as turn:
        if said == "new_time" and _agreed(args):
            # Held until the change is committed, so the next caller's question sees it.
            async with tenant_session(tenant_id) as session:
                found = await _booking(
                    session,
                    await _ref(session, call_id),
                    call_id=call_id,
                    phone_e164=phone_e164,
                    args=args,
                    said=said,
                    now=now,
                )
            if isinstance(found, service.Row) and found.calendar_id is not None:
                held = await turn.enter_async_context(
                    calendar_turn(tenant_id, found.calendar_id, wait_s=TURN_WAIT_S)
                )
                if held is False:
                    return Answer(
                        "busy",
                        "Nothing has moved yet: the calendar is busy for a moment. Call this "
                        "again with the same day and time and confirmed yes.",
                    )
        return await _answer(
            tenant_id,
            agent_id=agent_id,
            call_id=call_id,
            phone_e164=phone_e164,
            args=args,
            said=said,
            now=now,
        )


def _agreed(args: dict[str, str]) -> bool:
    return (args.get("confirmed") or "").strip().lower() in {"yes", "true"}


async def _answer(
    tenant_id: UUID,
    *,
    agent_id: UUID,
    call_id: UUID,
    phone_e164: str,
    args: dict[str, str],
    said: str,
    now: datetime,
) -> Answer:
    by = service.Actor("caller", call_id=call_id)
    async with tenant_session(tenant_id) as session:
        language = await agent_language(session, agent_id)
        ref = await _ref(session, call_id)
        row = await _booking(
            session, ref, call_id=call_id, phone_e164=phone_e164, args=args, said=said, now=now
        )
        if isinstance(row, list) and row:
            return Answer("which_one", _which_one(row, language))
        if isinstance(row, list):
            return Answer(
                "none_found",
                "There is no booking under the number they are calling from. Say so plainly, and "
                "do not guess whose booking it could be.",
            )
        if row.state == "arrived":
            return Answer(
                "here", "They are already marked as here. Thank them and end the call politely."
            )
        at = spoken_time(row.starts_at, language)
        if row.state == "cancelled":
            return Answer(
                "already_cancelled",
                f"Their booking for {at} is cancelled. Tell them so. If they mean another one, "
                "call this again with the day and time of that one.",
            )
        if said not in ("cancel", "new_time") and await service.waits_for_a_time(session, row):
            return Answer(
                "ask_time",
                "The business is still choosing a new time for their booking, so no time stands. "
                "Say so, name no time, and ask which day and time suits them. Then call this "
                "again with new_time and both.",
            )
        if (
            said == "coming"
            and not _agreed(args)
            and await _moved_meanwhile(session, row, ref, call_id)
        ):
            return Answer(
                "tell_time",
                f"The business has just moved it: their booking is now {at}. Tell them, and ask if "
                "they are coming then. If yes, call this again with coming and confirmed yes.",
            )
        visit = [row, *await _with(session, row, now)]
        if said == "coming":
            for one in visit:
                await service.said_coming(session, one, tenant_id=tenant_id, by=by)
            return Answer("coming", "It is noted. Thank them and end the call politely.")
        if said == "cancel":
            for one in visit:
                await service.cancel(session, one, tenant_id=tenant_id, by=by)
            return Answer("cancelled", f"Their booking for {at} is cancelled. Tell them so once.")
        if said != "new_time":
            return Answer(
                "tell_time",
                f"Their booking is {at}. Tell them, and ask if they are coming. Then call this "
                "again with their answer.",
            )
        if _unreadable(args, now):
            return Answer(
                "unreadable_time",
                f"Nothing has changed: the day or time could not be read. {today_in_india(now)} "
                "Call this again with the day they said as YYYY-MM-DD and a clock time like "
                "4:10 PM. If they gave no clock time, ask for one once.",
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
            visit,
            starts_at,
            args,
            tenant_id=tenant_id,
            language=language,
            by=by,
        )


async def _with(session: AsyncSession, row: service.Row, now: datetime) -> list[service.Row]:
    """The other bookings of this number at the very same time: two children of one family are one
    visit to whoever answers for them, and left standing they would be rung about it again."""
    if row.phone_e164 is None:
        return []
    held = await service.ahead_for_phone(session, row.phone_e164, now=now)
    return [one for one in held if one.id != row.id and one.starts_at == row.starts_at]


def _which_one(held: list[service.Row], language: str | None) -> str:
    each = "; ".join(
        f"{spoken_time(row.starts_at, language)} (day {row.starts_at.astimezone(IST):%Y-%m-%d}, "
        f"time {clock_words(row.starts_at.astimezone(IST))})"
        for row in held
    )
    return (
        f"Nothing has changed. There is more than one booking under this number: {each}. Tell them "
        "the times and ask which one they mean. Then call this again with the day and time of that "
        "one: with cancel or coming if that is what they want, and with ask if they want another "
        "time for it, then with new_time and the day and time they want."
    )


async def _new_time(
    session: AsyncSession,
    visit: list[service.Row],
    starts_at: datetime,
    args: dict[str, str],
    *,
    tenant_id: UUID,
    language: str | None,
    by: service.Actor,
) -> Answer:
    row = visit[0]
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
            own_id=row.id,
        )
        if calendar is not None
        else None
    )
    at = spoken_time(starts_at, language)
    if found is None:
        for one in visit:
            await service.wants_time(
                session,
                one,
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
    if not _agreed(args):
        return Answer(
            "free",
            f"{at} is free. Nothing has moved yet: say it once as a question, and when they agree "
            "call this again with the same day and time and confirmed yes.",
        )
    for one in visit:
        await service.move(
            session,
            one,
            starts_at=starts_at,
            ends_at=starts_at + (one.ends_at - one.starts_at),
            tenant_id=tenant_id,
            by=by,
        )
    log.info("appointment_moved_on_a_call", extra={"appointment_id": str(row.id)})
    return Answer("moved", f"It is moved to {at}. Tell them once, thank them and say goodbye.")


__all__ = ["Answer", "answer", "offered_on"]
