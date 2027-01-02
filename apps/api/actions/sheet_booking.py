"""A booking kept in the client's own Google Sheet: what the agent may offer, and putting a caller
in (D-1427). `sheet_times` reads the days and times; `execution` runs this as it runs a calendar.

ONE TIME, ONE CALLER. Google Sheets has no "write only if empty", so we make the turn ourselves:
one booking of a tab at a time holds a Postgres lock until its own record is kept, and the row is
read again just before it is written and once after. A Redis lease (what a calendar booking holds)
ends by itself and lets everybody through while Redis is away; a calendar then still refuses a
second event under one id, and a sheet refuses nothing.

A ROW IS KNOWN BY WHAT IT SAYS. Somebody at the business may sort the sheet or add a row above
while we look, so the row's own day and time are compared before and after the write. A name that
landed on another row is taken out again and the sheet is read afresh.

ASKED AGAIN on the same call, a time that holds this caller's number already is the booking asked
for, not a second one; another name under the number, as a mother gives for two children, is.

CHANGED IN OUR APP, a booking gives its row back and takes the one at its new time (`follow`,
D-1441), under the same turn. Only the name and number cells are ever emptied, and only while they
hold this person's.

WHAT LEAVES HERE. Times, never a name or a number: whoever else is in the sheet is nobody's
business but its owner's (hard rule 6).
"""

from __future__ import annotations

import asyncio
import time
from collections import Counter
from collections.abc import Awaitable, Callable, Collection, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from datetime import time as clock
from typing import Any, Final
from uuid import UUID

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST

from apps.api.actions import execution, sheet_times
from apps.api.actions import sheets as gsheets
from apps.api.actions.execution import CallFacts, ExecutionResult
from apps.api.actions.schema import CalendarConfig, PreparedRequest
from apps.api.actions.service import LoadedTool
from apps.api.actions.sheet_times import PARTS, Cell, Columns, Grid, Part, Slot, Times
from apps.api.appointments import service as appointments
from apps.api.appointments.events import NAME_MAX
from apps.api.appointments.from_call import name_held, one_person
from apps.api.appointments.rules import two_people
from apps.api.core.settings import get_settings
from apps.api.core.spreadsheet_safety import leads_a_formula
from apps.workers.google_sheets import asked_too_often

#: How long a booking waits for another in the same tab, inside the in-call budget.
TURN_WAIT_S: Final = execution.CALENDAR_LEASE_WAIT_S
_TURN_POLL_S: Final = 0.2
#: How long a booking changed in our app waits for one being made: nobody is on the line for it.
_FOLLOW_WAIT_S: Final = 20.0
#: Times a booking starts over when the sheet changed under it.
_ATTEMPTS: Final = 3


@dataclass(frozen=True, slots=True)
class SheetOfTimes:
    """Where the times are, and the heading of each column."""

    spreadsheet_id: str
    worksheet: str
    headings: dict[Part, str]

    @classmethod
    def of(cls, config: CalendarConfig) -> SheetOfTimes | None:
        heads = {
            "day": config.day_header,
            "time": config.time_header,
            "name": config.name_header,
            "phone": config.phone_header,
        }
        if config.spreadsheet_id is None or config.worksheet is None:
            return None
        return cls(
            config.spreadsheet_id, config.worksheet, {part: heads[part] or "" for part in PARTS}
        )

    def columns(self, row_one: Sequence[str]) -> Columns | None:
        """Where each heading stands now; None when one is gone."""
        found = {
            part: execution._header_index(list(row_one), self.headings[part]) for part in PARTS
        }
        return (
            None
            if any(at is None for at in found.values())
            else {part: at for part, at in found.items() if at is not None}
        )


async def turn(session: AsyncSession, sheet: SheetOfTimes, *, wait_s: float = TURN_WAIT_S) -> bool:
    """Take this tab until the session's transaction ends. False when another held it all through
    the wait."""
    deadline = time.monotonic() + wait_s
    key = f"sheet-times:{sheet.spreadsheet_id}:{sheet.worksheet}"
    while not await session.scalar(
        text("SELECT pg_try_advisory_xact_lock(hashtextextended(:key, 0))"), {"key": key}
    ):
        if time.monotonic() >= deadline:
            return False
        await asyncio.sleep(_TURN_POLL_S)
    return True


@dataclass(frozen=True, slots=True)
class Look:
    grid: Grid
    columns: Columns
    times: Times


#: One request to Google and its answer as JSON, refusing in the caller's own way.
Ask = Callable[[PreparedRequest], Awaitable[Any]]


async def row_one(sheet_id: str, worksheet: str, *, token: str, ask: Ask) -> list[str]:
    """The headings of a tab, as shown."""
    body = await ask(
        gsheets.read_range(
            spreadsheet_id=sheet_id, a1=f"{gsheets.a1_sheet(worksheet)}!1:1", token=token
        )
    )
    rows = gsheets.rows_of(body)
    return rows[0] if rows else []


async def read_times(
    sheet: SheetOfTimes, columns: Columns, *, token: str, ask: Ask, now: datetime
) -> Look | None:
    """The tab's times now, from its four columns alone; None for an answer too long to read."""
    tab = gsheets.a1_sheet(sheet.worksheet)
    letters = sorted({gsheets.column_letter(columns[part]) for part in PARTS})
    body = await ask(
        gsheets.read_cells(
            spreadsheet_id=sheet.spreadsheet_id,
            ranges=[f"{tab}!{letter}:{letter}" for letter in letters],
            token=token,
        )
    )
    grid = sheet_times.grid_of(body)
    return None if grid is None else Look(grid, columns, sheet_times.read(grid, columns, now=now))


# --- on a call ------------------------------------------------------------------------------


class _RefusedError(Exception):
    def __init__(self, result: ExecutionResult) -> None:
        super().__init__(result.status)
        self.result = result


def _asking(client: httpx.AsyncClient) -> Ask:
    async def ask(request: PreparedRequest) -> Any:
        response = await execution.send_prepared(
            request, client=client, max_bytes=execution.MAX_SHEET_BYTES
        )
        if response.status_code != 200:
            raise _RefusedError(execution._sheet_failure(response))
        return execution._json(response)

    return ask


async def _look(
    sheet: SheetOfTimes,
    *,
    token: str,
    ask: Ask,
    now: datetime,
    closed: Collection[date] | None,
) -> Look:
    """What may be offered now; with `closed` None, every time to come that the sheet has."""
    columns = sheet.columns(
        await row_one(sheet.spreadsheet_id, sheet.worksheet, token=token, ask=ask)
    )
    if columns is None:
        raise _RefusedError(execution._refused("sheet_heading_missing"))
    look = await read_times(sheet, columns, token=token, ask=ask, now=now)
    if look is None:
        raise _RefusedError(execution._refused("sheet_times_too_many"))
    if closed is None:
        return look
    until = now + timedelta(days=get_settings().sheet_times_days_ahead)
    offered = tuple(one for one in open_on(look.times.slots, closed) if one.at <= until)
    return Look(look.grid, columns, Times(offered, look.times.unread))


def open_on(slots: Sequence[Slot], closed: Collection[date]) -> tuple[Slot, ...]:
    """Without the days callers are told the business is closed."""
    return tuple(one for one in slots if one.at.date() not in closed)


def nearest(slots: Sequence[Slot], to: datetime, *, but: datetime | None = None) -> list[datetime]:
    """The free times closest to the one asked for, in the order of the day."""
    free = sorted(
        {one.at for one in slots if one.free and one.at != but},
        key=lambda at: (abs(at - to), at),
    )
    return sorted(free[: execution.FREE_SLOTS_OFFERED])


def _offered(times: Sequence[datetime], language: str | None) -> list[dict[str, str]]:
    return [{"start": at.isoformat(), "say": execution.spoken_time(at, language)} for at in times]


async def run(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    values: dict[str, Any],
    client: httpx.AsyncClient,
    call: CallFacts,
) -> ExecutionResult:
    config = CalendarConfig.model_validate(tool.config)
    sheet = SheetOfTimes.of(config)
    if sheet is None:
        return execution._refused("misconfigured")
    now = datetime.now(UTC)
    raw_start = values.get(config.start_param or "")
    if not raw_start:
        return execution._refused("no_start_time")
    start = execution._rfc3339(raw_start)
    if start is None:
        return execution._refused("unreadable_time")
    start = start.astimezone(IST).replace(second=0, microsecond=0)
    language = await execution.agent_language(session, tool.agent_id)
    closed = await execution._closed_on(session)
    try:
        if config.operation == "check":
            raw_end = values.get(config.end_param or "")
            end = execution._rfc3339(raw_end) if raw_end else _day_over(start)
            if end is None or end <= start:
                return execution._refused("unreadable_time")
            if end <= now:
                return execution._refused("time_in_past")
            token = await execution._sheets_token(session, tool, client)
            if not isinstance(token, str):
                return token
            look = await _look(sheet, token=token, ask=_asking(client), now=now, closed=closed)
            return _free(look, start, end, language)
        if start < now - timedelta(minutes=5):
            return execution._refused("time_in_past")
        name = await _whose(session, values.get(config.summary_param or ""), call)
        if name is None:
            return execution._refused("no_name")
        token = await execution._sheets_token(session, tool, client)
        if not isinstance(token, str):
            return token
        if not await turn(session, sheet):
            return execution._refused("calendar_busy")
        booking = _Booking(session, sheet, call, client, token, start, name, closed, language)
        made = await booking.make()
        if made is not None:
            return made
        await _count_soon(session, sheet)
        ends = start + timedelta(minutes=config.duration_min or await _lasts(session))
        return ExecutionResult(
            ok=True,
            payload={
                "status": "booked",
                "starts_at": start.isoformat(),
                "ends_at": ends.isoformat(),
                "say": execution.spoken_time(start, language),
            },
            status="booked",
        )
    except _RefusedError as refused:
        return refused.result


async def _count_soon(session: AsyncSession, sheet: SheetOfTimes) -> None:
    """Count the free times again at the worker's next tick: this may have been one of the last."""
    await session.execute(
        text(
            "UPDATE booking_sheets SET next_look_at = now() "
            "WHERE spreadsheet_id = :sheet AND worksheet = :tab"
        ),
        {"sheet": sheet.spreadsheet_id, "tab": sheet.worksheet},
    )


def _day_over(start: datetime) -> datetime:
    return datetime.combine(start.date() + timedelta(days=1), clock(0), IST)


def _free(look: Look, start: datetime, end: datetime, language: str | None) -> ExecutionResult:
    free = sorted({one.at for one in look.times.slots if one.free and start <= one.at < end})
    payload: dict[str, Any] = {
        "available": start in free,
        "free_slots": _offered(free[: execution.FREE_SLOTS_OFFERED], language),
    }
    if not free:
        other = nearest(look.times.slots, start)
        payload["other_times"] = _offered(other, language)
        payload["none_left"] = not other
    return ExecutionResult(ok=True, payload=payload, status="checked")


async def _lasts(session: AsyncSession) -> int:
    """How long a booking of this business takes, where its set-up does not say."""
    own = await session.scalar(text("SELECT duration_minutes FROM appointment_settings LIMIT 1"))
    return int(own or get_settings().appointment_duration_minutes)


def _written(name: object) -> str:
    """A name as it goes into a cell. What begins a formula is taken off: stored as typed it is
    text, but whoever opens the cell to correct it would have Google read it again."""
    said = " ".join(str(name or "").split())
    while said and leads_a_formula(said):
        said = said[1:].lstrip()
    return said[:NAME_MAX]


async def _whose(session: AsyncSession, said: object, call: CallFacts) -> str | None:
    """The name to write: as given on the call, else the one on this number's own record, else the
    number. Never nothing, because a row with no name in it is free."""
    if name := _written(said):
        return name
    if call.caller_e164:
        return _written(await name_held(session, call.caller_e164)) or call.caller_e164
    return None


@dataclass(frozen=True, slots=True)
class _Booking:
    """One caller and one time, while this tab is ours."""

    session: AsyncSession
    sheet: SheetOfTimes
    call: CallFacts
    client: httpx.AsyncClient
    token: str
    start: datetime
    name: str
    #: None: whatever day it is on, as somebody at the business chose it.
    closed: Collection[date] | None
    language: str | None

    async def make(self) -> ExecutionResult | None:
        """None once the caller is in the sheet, else why they are not."""
        ask = _asking(self.client)
        for _ in range(_ATTEMPTS):
            look = await self.look(ask)
            here = [one for one in look.times.slots if one.at == self.start]
            if await self._in_already(here):
                return None
            free = next((one for one in here if one.free), None)
            if free is None:
                return self._not_free(look, taken=bool(here))
            if await self._put_in(look, free.row, ask):
                return None
        return execution._refused("calendar_busy")

    async def look(self, ask: Ask) -> Look:
        now = datetime.now(UTC)
        return await _look(self.sheet, token=self.token, ask=ask, now=now, closed=self.closed)

    async def _in_already(self, here: Sequence[Slot]) -> bool:
        theirs = gsheets.digits_tail(self.call.caller_e164 or "")
        if theirs:
            return any(
                not one.free
                and gsheets.digits_tail(one.phone) == theirs
                and not two_people(one.name, self.name)
                for one in here
            )
        # No number to know them by: what this very call has booked already.
        if self.call.call_id is None:
            return False
        booked = await self.session.execute(
            text(
                "SELECT name FROM appointments WHERE source_call_id = :call "
                "AND starts_at = :start AND state <> 'cancelled'"
            ),
            {"call": self.call.call_id, "start": self.start},
        )
        return any(not two_people(held, self.name) for held in booked.scalars())

    def _not_free(self, look: Look, *, taken: bool) -> ExecutionResult:
        status = "slot_taken" if taken else "no_such_time"
        others = nearest(look.times.slots, self.start, but=self.start)
        return ExecutionResult(
            ok=False,
            payload={
                "error": status,
                "available": False,
                "free_slots": _offered(others, self.language),
                "none_left": not others,
            },
            status=status,
        )

    async def _row(self, look: Look, row: int, ask: Ask) -> tuple[Grid, Columns] | None:
        """The headings and this one row, as they are now, with the row that says the day where one
        cell is merged over several; None when a heading is gone."""
        tab = gsheets.a1_sheet(self.sheet.worksheet)
        said = {look.grid.anchor(row - 1, look.columns[part]) + 1 for part in ("day", "time")}
        grid = sheet_times.grid_of(
            await ask(
                gsheets.read_cells(
                    spreadsheet_id=self.sheet.spreadsheet_id,
                    ranges=[f"{tab}!{one}:{one}" for one in sorted({1, row, *said})],
                    token=self.token,
                )
            )
        )
        if grid is None:
            return None
        wide = max((column for _, column in grid.cells), default=-1) + 1
        columns = self.sheet.columns([grid.at(0, column).text for column in range(wide)])
        return None if columns is None else (grid, columns)

    async def _put_in(self, look: Look, row: int, ask: Ask) -> bool:
        """Write them into this row if it still says the time and nobody's name. False when the
        sheet changed meanwhile, and nothing of ours is left in it."""

        def says_the_time(now: tuple[Grid, Columns]) -> bool:
            return all(
                now[0].at(row - 1, now[1][part]) == look.grid.at(row - 1, look.columns[part])
                for part in ("day", "time")
            )

        before = await self._row(look, row, ask)
        if before is None or not says_the_time(before):
            return False
        grid, columns = before
        if any(not grid.at(row - 1, columns[part]).empty for part in ("name", "phone")):
            return False
        ours: dict[Part, str] = {"name": self.name}
        if self.call.caller_e164:
            ours["phone"] = self.call.caller_e164
        await self._write(row, columns, ours)
        try:
            after = await self._row(look, row, ask)
        except _RefusedError:
            # Google took the write; that it is too busy to be asked again undoes nothing.
            return True
        if after is None:
            return False
        held = {part: after[0].at(row - 1, after[1][part]).text for part in ours}
        if says_the_time(after):
            return held == ours
        if held == ours:
            await self._write(row, after[1], dict.fromkeys(ours, ""))
        return False

    async def take_out(self, whose: _Whose) -> ExecutionResult | None:
        """None once no row at this time holds this person, else why one still does."""
        ask = _asking(self.client)
        look = await self.look(ask)
        # Settled by the first look: with theirs emptied, a relative's row is the only one left.
        by_number = whose.only_by_number(look, self.start)
        for _ in range(_ATTEMPTS):
            held = whose.row(look, self.start, by_number=by_number)
            if held is None:
                return None
            look = await self._empty(look, held.row, ask)
        left = whose.row(look, self.start, by_number=by_number)
        return None if left is None else execution._refused("calendar_busy")

    async def _empty(self, look: Look, row: int, ask: Ask) -> Look:
        """Empty this row's name and number if it still says what it did. The sheet afterwards."""
        ours = _said(look.grid, look.columns, row)
        before = await self._row(look, row, ask)
        if before is None or _said(*before, row) != ours:
            return await self.look(ask)
        await self._write(row, before[1], {"name": "", "phone": ""})
        now = await self.look(ask)
        here, people = _said(now.grid, now.columns, row), _people(now)
        if people[ours] and here[2].empty and here[3].empty:
            # A row was added above or the sheet sorted as we wrote, and somebody else's name went:
            # whoever stood at this row's day and time and is nowhere now.
            gone = (one for one in _people(look) - people if one != ours and one[:2] == here[:2])
            if (lost := next(gone, None)) is not None:
                cells: dict[Part, str] = {
                    "name": lost[2].text,
                    "phone": sheet_times.as_number(lost[3]),
                }
                await self._write(row, now.columns, cells)
                return await self.look(ask)
        return now

    async def _write(self, row: int, columns: Columns, cells: dict[Part, str]) -> None:
        """`RAW`: "the values the user has entered will not be parsed" (…/rest/v4/ValueInputOption,
        read 2 Jan 2027), so "+91…" stays the number it is. An empty string empties a cell."""
        response = await execution.send_prepared(
            gsheets.write_cells(
                spreadsheet_id=self.sheet.spreadsheet_id,
                cells=[
                    (gsheets.cell(self.sheet.worksheet, columns[part], row), value)
                    for part, value in cells.items()
                ],
                token=self.token,
            ),
            client=self.client,
        )
        if response.status_code in (400, 403) and not asked_too_often(response):
            # It was read a moment ago, so it is there: this account may not write in it.
            raise _RefusedError(execution._refused("sheet_read_only", status_code=403))
        if response.status_code != 200:
            raise _RefusedError(execution._sheet_failure(response))


# --- after a change in our app --------------------------------------------------------------

#: A row's day, time, name and number.
_Said = tuple[Cell, Cell, Cell, Cell]


def _said(grid: Grid, columns: Columns, row: int) -> _Said:
    day, at, name, phone = (grid.at(row - 1, columns[part]) for part in PARTS)
    return day, at, name, phone


def _people(look: Look) -> Counter[_Said]:
    """Every row with somebody in it, those whose day has passed too."""
    rows = (_said(look.grid, look.columns, row + 1) for row in look.grid.rows() if row > 0)
    return Counter(one for one in rows if not (one[2].empty and one[3].empty))


@dataclass(frozen=True, slots=True)
class _Whose:
    """By what a booking of ours is known in the sheet at one time."""

    name: str | None
    #: The last digits of its number, and of the number it was made from where that was corrected.
    tails: frozenset[str]
    #: The names of the other bookings that stand at that time under these numbers.
    others: tuple[str | None, ...]
    #: Its name was changed here, so the sheet may have it as the caller was first understood.
    renamed: bool

    def row(self, look: Look, at: datetime, *, by_number: bool) -> Slot | None:
        """Its row. Under one number may also stand a brother or sister, and a name the owner wrote
        over ours is somebody they put there: neither is this booking's."""
        here = self._here(look, at)
        if by_number:
            return here[0] if len(here) == 1 else None
        return next((one for one in here if self._named(one.name)), None)

    def only_by_number(self, look: Look, at: datetime) -> bool:
        return self.renamed and self.row(look, at, by_number=False) is None

    def _here(self, look: Look, at: datetime) -> list[Slot]:
        """The rows at this time under its numbers that are no other booking's."""
        return [
            one
            for one in look.times.slots
            if one.at == at
            and gsheets.digits_tail(one.phone) in self.tails
            and not any(
                look.grid.shared(one.row - 1, look.columns[part]) for part in ("name", "phone")
            )
            and all(two_people(one.name, other) for other in self.others)
        ]

    def _named(self, written: str) -> bool:
        return not two_people(self.name, written) or one_person(self.name or "", written)


async def _whose_at(
    session: AsyncSession, row: appointments.Row, at: datetime, *, renamed: bool
) -> _Whose:
    ref = await session.scalar(
        text("SELECT engine_call_id FROM calls WHERE id = :id"), {"id": row.source_call_id}
    )
    caller = await execution.caller_of_call(session, engine_call_id=str(ref)) if ref else None
    phones = (row.phone_e164, caller.caller_e164 if caller else None)
    tails = frozenset(filter(None, (gsheets.digits_tail(phone or "") for phone in phones)))
    others = await session.execute(
        text(
            "SELECT name FROM appointments WHERE starts_at = :at AND id <> :id "
            "AND state <> 'cancelled' AND right(phone_e164, 10) = ANY(:tails)"
        ),
        {"at": at, "id": row.id, "tails": sorted(tails)},
    )
    changed = renamed or await session.scalar(
        text(
            "SELECT EXISTS (SELECT 1 FROM appointment_steps "
            "WHERE appointment_id = :id AND kind = 'edited')"
        ),
        {"id": row.id},
    )
    return _Whose(row.name, tails, tuple(others.scalars()), bool(changed))


async def follow(
    session: AsyncSession,
    *,
    tool: LoadedTool,
    appointment_id: UUID,
    was_at: datetime,
    renamed: bool,
    client: httpx.AsyncClient,
) -> ExecutionResult:
    """Make the sheet say what a booking says now: its person out of the row at `was_at` unless the
    booking stands there, and into a free row at its time, if there is one. Told by how the booking
    stands and not by what was done to it, so running it again, or late, changes nothing more."""
    sheet = SheetOfTimes.of(CalendarConfig.model_validate(tool.config))
    if sheet is None:
        return execution._refused("misconfigured")
    if not await turn(session, sheet, wait_s=_FOLLOW_WAIT_S):
        return execution._refused("calendar_busy")
    # Read only now: another change of it may have been followed while we waited.
    row = await appointments.get(session, appointment_id)
    now = datetime.now(UTC)
    stands = row.starts_at if row.state != "cancelled" else None
    token = await execution._sheets_token(session, tool, client)
    if not isinstance(token, str):
        return token

    def at(moment: datetime) -> _Booking:
        call = CallFacts(call_ref=None, caller_e164=row.phone_e164)
        name = _written(row.name) or row.phone_e164 or ""
        return _Booking(session, sheet, call, client, token, moment, name, None, None)

    try:
        if was_at != stands and was_at > now:
            whose = await _whose_at(session, row, was_at, renamed=renamed)
            left = await at(was_at).take_out(whose) if whose.tails else None
            if left is not None:
                return left
        if stands is not None and stands > now and row.phone_e164:
            there = at(stands)
            whose = await _whose_at(session, row, stands, renamed=renamed)
            look = await there.look(_asking(client))
            by_number = whose.only_by_number(look, stands)
            if whose.row(look, stands, by_number=by_number) is None:
                kept = await there.make()
                # A time the sheet does not have, or has given away, is the owner's to sort out.
                if kept is not None and kept.status not in ("slot_taken", "no_such_time"):
                    return kept
    except _RefusedError as refused:
        return refused.result
    await _count_soon(session, sheet)
    return ExecutionResult(ok=True, payload={}, status="in_step")


__all__ = [
    "Ask",
    "Look",
    "SheetOfTimes",
    "follow",
    "nearest",
    "open_on",
    "read_times",
    "row_one",
    "run",
    "turn",
]
