"""What somebody on the phone says about their booking (docs/APPOINTMENTS.md §4).

One tool, `answer_booking`, on every call of an account that keeps bookings here: on a reminder or
a late call it takes the answer; when a person rings in about their own booking it moves or cancels
it. The booking is the one the call was placed for, else the one held under the number they ring
from, so nobody can ask about somebody else's.

One phone may hold several, a family's or a course of visits (D-1370). A yes is for every one of
them close together, unless they name one; to cancel or move, which one or all of them is asked
first. Every answer says which bookings it changed and which still stand.

A new time is given on the call only where a calendar can say it is free. Everything the agent is
told to say comes back as `say`, and never what the visit is for.
"""

from __future__ import annotations

import re
from collections import Counter
from contextlib import AsyncExitStack
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST, clock_words, parse_clock, parse_day, today_in_india

from apps.api.actions.execution import agent_language, calendar_turn, spoken_time
from apps.api.appointments import calls, openings, rules, service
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
    session: AsyncSession, rows: list[service.Row], ref: calls.CallRef | None, call_id: UUID
) -> bool:
    """Whether somebody else moved one while this call was on, so that a yes was to the old time."""
    if ref is None:
        return False
    return bool(
        await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM appointment_steps WHERE appointment_id = ANY(:ids) "
                "AND kind = 'moved' AND call_id IS DISTINCT FROM :call "
                "AND at > (SELECT created_at FROM calls WHERE id = :call))"
            ),
            {"ids": [row.id for row in rows], "call": call_id},
        )
    )


@dataclass(frozen=True, slots=True)
class _Meant:
    """Which bookings an answer is for."""

    rows: list[service.Row]
    #: The others close to them, still standing.
    others: list[service.Row]
    #: Several it may be, and one or all must be said first: `rows` are those it may be.
    which: bool = False


async def _meant(
    session: AsyncSession,
    ref: calls.CallRef | None,
    *,
    call_id: UUID,
    phone_e164: str,
    args: dict[str, str],
    said: str,
    now: datetime,
    within: timedelta,
) -> _Meant:
    """The bookings somebody speaks of: those this call was placed for, else those held under the
    number they ring from (D-1370).

    Named on this call by name, day or time, they are the ones meant until others are named, so a
    second "cancel" after the first is not of the next booking under the same number. Named by
    nothing, a yes is for every one close together, and to cancel or move asks first which."""
    if ref is not None:
        held = await service.of_call(session, calls.key_of(ref), lock=True) or [
            await service.get(session, ref.appointment_id, lock=True)
        ]
        if len(held) == 1:
            return _Meant([] if held[0].state == "cancelled" else held, [])
    else:
        held = await service.ahead_for_phone(session, phone_e164, now=now)
    named = _named(held, args, now, new_time=said == "new_time")
    if named.rows and (named.settled or len(named.rows) == 1):
        await _remember(call_id, [row.id for row in named.rows])
        return _Meant(named.rows, _rest(held, named.rows, within))
    if not named.rows and not named.unknown and (chosen := await _chosen(call_id)):
        kept = [await service.get(session, one, lock=True) for one in chosen]
        if said != "coming" or any(row.state != "cancelled" for row in kept):
            return _Meant(kept, _rest(held, kept, within))
    standing = named.rows or [row for row in held if row.state not in rules.OVER]
    if len(standing) <= 1:
        return _Meant(standing or held, _rest(held, standing, within))
    if named.unknown or not _together(standing, within) or said in ("cancel", "new_time"):
        return _Meant(standing, [], which=True)
    return _Meant(standing, _rest(held, standing, within))


def _together(rows: list[service.Row], within: timedelta) -> bool:
    at = [row.starts_at for row in rows]
    return max(at) - min(at) <= within


def _rest(
    held: list[service.Row], meant: list[service.Row], within: timedelta
) -> list[service.Row]:
    ids = {row.id for row in meant}
    return [
        row
        for row in held
        if row.id not in ids
        and row.state not in rules.OVER
        and any(abs(row.starts_at - one.starts_at) <= within for one in meant)
    ]


_ALL: Final = frozenset({"all", "both"})
_ISO_DAY: Final = re.compile(r"\d{4}-\d{2}-\d{2}")
_CLOCK: Final = re.compile(
    r"\b\d{1,2}:\d{2}(?:\s*[ap]\.?\s?m\b\.?)?|\b\d{1,2}\s*[ap]\.?\s?m\b\.?", re.IGNORECASE
)
#: What may stand around a name or a time copied from an answer of ours.
_AROUND: Final = re.compile(r"\b(?:day|time|for|at|on|the|one|with)\b|[(),;]", re.IGNORECASE)


@dataclass(frozen=True, slots=True)
class _Named:
    rows: list[service.Row]
    #: They said all of them.
    settled: bool = False
    #: They named somebody, or a time, that is none of these.
    unknown: bool = False


def _named(
    held: list[service.Row], args: dict[str, str], now: datetime, *, new_time: bool
) -> _Named:
    """Those of `held` that were named. With a new time, the day and time are the ones they want
    and not the ones they have."""
    which = " ".join((args.get("which") or "").split())
    if which.casefold() in _ALL:
        return _Named([row for row in held if row.state not in rules.OVER], settled=True)
    if not which:
        day = None if new_time else parse_day(args.get("day") or "", now)
        clock = None if new_time else parse_clock(args.get("time") or "")
        return _Named(_at(held, day, clock) if day or clock else [])
    iso, at = _ISO_DAY.search(which), _CLOCK.search(which)
    rest = " ".join(_AROUND.sub(" ", _CLOCK.sub(" ", _ISO_DAY.sub(" ", which))).split())
    day = parse_day(iso[0] if iso else rest, now)
    clock = parse_clock(at[0]) if at else None
    found = _at(held, day, clock) if day or clock else held
    called = [row for row in found if row.name and rest and not rules.two_people(row.name, rest)]
    if called:
        found = called
    elif not (day or clock):
        found = []
    return _Named(found, unknown=not found)


def _at(held: list[service.Row], day: date | None, clock: time | None) -> list[service.Row]:
    return [
        row
        for row in held
        if (at := row.starts_at.astimezone(IST))
        and (day is None or at.date() == day)
        and (clock is None or at.time().replace(second=0, microsecond=0) == clock)
    ]


def _chosen_key(call_id: UUID) -> str:
    return f"appointments:chosen:{call_id}"


async def _remember(call_id: UUID, named: list[UUID]) -> None:
    try:
        await get_redis().set(_chosen_key(call_id), ",".join(map(str, named)), ex=_CHOSEN_S)
    except Exception as exc:
        log.warning("booking_named_not_kept", extra={"error": type(exc).__name__})


async def _chosen(call_id: UUID) -> list[UUID]:
    try:
        found = await get_redis().get(_chosen_key(call_id))
    except Exception as exc:
        log.warning("booking_named_not_read", extra={"error": type(exc).__name__})
        return []
    return [UUID(one) for one in str(found).split(",")] if found else []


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
                meant = await _meant(
                    session,
                    await _ref(session, call_id),
                    call_id=call_id,
                    phone_e164=phone_e164,
                    args=args,
                    said=said,
                    now=now,
                    within=(await own.resolve(session, tenant_id=tenant_id)).one_call,
                )
            calendar_id = meant.rows[0].calendar_id if meant.rows and not meant.which else None
            if calendar_id is not None:
                held = await turn.enter_async_context(
                    calendar_turn(tenant_id, calendar_id, wait_s=TURN_WAIT_S)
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
        within = (await own.resolve(session, tenant_id=tenant_id)).one_call
        meant = await _meant(
            session,
            ref,
            call_id=call_id,
            phone_e164=phone_e164,
            args=args,
            said=said,
            now=now,
            within=within,
        )
        tell = await _teller(session, [*meant.rows, *meant.others], language)
        if meant.which:
            return Answer("which_one", _which_one(meant.rows, tell))
        if not meant.rows:
            return Answer(
                "none_found",
                "There is no booking under the number they are calling from. Say so plainly, and "
                "do not guess whose booking it could be.",
            )
        if all(row.state in rules.OVER for row in meant.rows):
            if any(row.state == "arrived" for row in meant.rows):
                return Answer(
                    "here", "They are already marked as here. Thank them and end the call politely."
                )
            return Answer(
                "already_cancelled",
                f"{tell.bookings(meant.rows)} cancelled. Tell them so. If they mean another one, "
                "call this again with the day and time of that one.",
            )
        rows = [row for row in meant.rows if row.state not in rules.OVER]
        if said not in ("cancel", "new_time"):
            timed = [row for row in rows if not await service.waits_for_a_time(session, row)]
            if not timed:
                return Answer(
                    "ask_time",
                    "The business is still choosing a new time for their booking, so no time "
                    "stands. Say so, name no time, and ask which day and time suits them. Then "
                    "call this again with new_time and both.",
                )
            rows = timed
        them = tell.bookings(rows)
        rest = tell.rest(meant.others)
        if (
            said == "coming"
            and not _agreed(args)
            and await _moved_meanwhile(session, rows, ref, call_id)
        ):
            return Answer(
                "tell_time",
                f"The business has just moved it. {tell.when(rows)} now. Tell them, and ask if "
                "they are coming then. If yes, call this again with coming and confirmed yes.",
            )
        if said == "coming":
            for one in rows:
                await service.said_coming(session, one, tenant_id=tenant_id, by=by)
            open_ = [row for row in meant.others if row.state != "coming"]
            if open_:
                return Answer(
                    "coming",
                    f"It is noted for {tell.times(rows)} only. Not answered yet: "
                    f"{tell.listed(open_)}. Ask if they are coming then too, and call this again "
                    "with their answer and which.",
                )
            noted = "It is noted" if len(rows) == 1 else f"It is noted for all: {tell.times(rows)}"
            return Answer("coming", f"{noted}. Thank them and end the call politely.")
        if said == "cancel":
            for one in rows:
                await service.cancel(session, one, tenant_id=tenant_id, by=by)
            return Answer("cancelled", f"{them} cancelled. Tell them so once.{rest}")
        if said != "new_time":
            return Answer(
                "tell_time",
                f"{tell.when(rows)}. Tell them, and ask if they are coming. Then call this again "
                f"with their answer.{rest}",
            )
        if not _together(rows, within):
            return Answer(
                "which_one",
                "Nothing has changed. These are too far apart to move as one: "
                f"{tell.listed(rows[:_TOLD_AT_ONCE])}. Ask which one to move first, then call this "
                "again with which: the day and time of that one.",
            )
        if _unreadable(args, now):
            return Answer(
                "unreadable_time",
                f"Nothing has changed: the day or time could not be read. {today_in_india(now)} "
                "Call this again with the day they said as YYYY-MM-DD and a clock time like "
                "4:10 PM. If they gave no clock time, ask for one once.",
            )
        wanted = _wanted(args, rows[0], now)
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
            rows,
            starts_at,
            args,
            tenant_id=tenant_id,
            language=language,
            by=by,
            rest=rest,
        )


@dataclass(frozen=True, slots=True)
class _Teller:
    """Bookings as the agent may tell them: by their times, and by name only where two stand at one
    minute under this number and a person typed the names, as nothing else tells them apart."""

    language: str | None
    names: dict[UUID, str]

    def one(self, row: service.Row) -> str:
        name = self.names.get(row.id)
        return spoken_time(row.starts_at, self.language) + (f" for {name}" if name else "")

    def times(self, rows: list[service.Row]) -> str:
        return "; ".join(dict.fromkeys(self.one(row) for row in rows))

    def bookings(self, rows: list[service.Row]) -> str:
        """ "Their booking for ... is"."""
        if len(rows) == 1:
            return f"Their booking for {self.one(rows[0])} is"
        return f"Their {len(rows)} bookings for {self.times(rows)} are"

    def when(self, rows: list[service.Row]) -> str:
        if len(rows) == 1:
            return f"Their booking is {self.one(rows[0])}"
        return f"Their {len(rows)} bookings are {self.times(rows)}"

    def listed(self, rows: list[service.Row]) -> str:
        """Each as they are to be named back to us."""
        return "; ".join(
            f"{self.one(row)} (day {row.starts_at.astimezone(IST):%Y-%m-%d}, "
            f"time {clock_words(row.starts_at.astimezone(IST))})"
            for row in rows
        )

    def rest(self, others: list[service.Row]) -> str:
        if not others:
            return ""
        return f" Nothing else has changed, and still booked: {self.times(others)}. Say so."


async def _teller(session: AsyncSession, rows: list[service.Row], language: str | None) -> _Teller:
    at = Counter(row.starts_at for row in rows)
    names = {
        row.id: name
        for row in rows
        if at[row.starts_at] > 1 and (name := await calls.name_to_say(session, row))
    }
    return _Teller(language, names)


#: As many as are told at once for somebody to say which they mean.
_TOLD_AT_ONCE: Final = 4


def _which_one(rows: list[service.Row], tell: _Teller) -> str:
    shown = rows[:_TOLD_AT_ONCE]
    more = f"; and {len(rows) - len(shown)} later ones" if len(rows) > len(shown) else ""
    unnamed = [row for row in rows if row.id not in tell.names]
    whose = (
        " Two of these are at the same time: ask whose they mean, and give the name they say."
        if len({row.starts_at for row in unnamed}) < len(unnamed)
        else ""
    )
    return (
        f"Nothing has changed. There is more than one booking under this number: "
        f"{tell.listed(shown)}{more}. Tell them the times and ask which one they mean, or if they "
        f"mean them all.{whose} Then call this again with the same answer and which: the day and "
        "time of that one or its name, or all. For another time, day and time are the new ones."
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
    rest: str,
) -> Answer:
    """Several move as one visit: the first to the time asked for, the others as long after it as
    they were."""
    row = visit[0]
    first, last = min(one.starts_at for one in visit), max(one.ends_at for one in visit)
    lasts: timedelta = last - first
    to = {one.id: starts_at + (one.starts_at - first) for one in visit}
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
            # Google may answer with one block for bookings that touch.
            own=[(first, last), *((one.starts_at, one.ends_at) for one in visit)],
            own_ids=[one.id for one in visit],
        )
        if calendar is not None
        else None
    )
    at = "; ".join(dict.fromkeys(spoken_time(one, language) for one in to.values()))
    if found is None:
        for one in visit:
            await service.wants_time(
                session,
                one,
                wanted_at=to[one.id],
                words=args.get("said_when"),
                tenant_id=tenant_id,
                by=by,
            )
        return Answer(
            "asked",
            f"It is noted that they want {at}. Nothing has moved yet: tell them the business will "
            f"confirm it, and do not promise the time.{rest}",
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
            f"{at} is free{'' if len(visit) == 1 else f' for all {len(visit)}'}. Nothing has moved "
            "yet: say it once as a question, and when they agree call this again with the same day "
            "and time and confirmed yes.",
        )
    for one in visit:
        await service.move(
            session,
            one,
            starts_at=to[one.id],
            ends_at=to[one.id] + (one.ends_at - one.starts_at),
            tenant_id=tenant_id,
            by=by,
        )
    log.info("appointment_moved_on_a_call", extra={"appointment_id": str(row.id)})
    moved = "It is" if len(visit) == 1 else f"All {len(visit)} are"
    return Answer(
        "moved", f"{moved} moved to {at}. Tell them once, thank them and say goodbye.{rest}"
    )


__all__ = ["Answer", "answer", "offered_on"]
