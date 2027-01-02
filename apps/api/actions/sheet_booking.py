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

WHAT LEAVES HERE. Times, never a name or a number: whoever else is in the sheet is nobody's
business but its owner's (hard rule 6).
"""

from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable, Callable, Collection, Sequence
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from datetime import time as clock
from typing import Any, Final

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST

from apps.api.actions import execution, sheet_times
from apps.api.actions import sheets as gsheets
from apps.api.actions.execution import CallFacts, ExecutionResult
from apps.api.actions.schema import CalendarConfig, PreparedRequest
from apps.api.actions.service import LoadedTool
from apps.api.actions.sheet_times import PARTS, Columns, Grid, Part, Slot, Times
from apps.api.appointments.events import NAME_MAX
from apps.api.appointments.from_call import name_held
from apps.api.appointments.rules import two_people
from apps.api.core.settings import get_settings
from apps.api.core.spreadsheet_safety import leads_a_formula
from apps.workers.google_sheets import asked_too_often

#: How long a booking waits for another in the same tab, inside the in-call budget.
TURN_WAIT_S: Final = execution.CALENDAR_LEASE_WAIT_S
_TURN_POLL_S: Final = 0.2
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
    sheet: SheetOfTimes, *, token: str, ask: Ask, now: datetime, closed: Collection[date]
) -> Look:
    columns = sheet.columns(
        await row_one(sheet.spreadsheet_id, sheet.worksheet, token=token, ask=ask)
    )
    if columns is None:
        raise _RefusedError(execution._refused("sheet_heading_missing"))
    look = await read_times(sheet, columns, token=token, ask=ask, now=now)
    if look is None:
        raise _RefusedError(execution._refused("sheet_times_too_many"))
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
        # Counted again at the worker's next tick: this may have been one of the last.
        await session.execute(
            text(
                "UPDATE booking_sheets SET next_look_at = now() "
                "WHERE spreadsheet_id = :sheet AND worksheet = :tab"
            ),
            {"sheet": sheet.spreadsheet_id, "tab": sheet.worksheet},
        )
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
    closed: Collection[date]
    language: str | None

    async def make(self) -> ExecutionResult | None:
        """None once the caller is in the sheet, else why they are not."""
        ask = _asking(self.client)
        for _ in range(_ATTEMPTS):
            now = datetime.now(UTC)
            look = await _look(self.sheet, token=self.token, ask=ask, now=now, closed=self.closed)
            here = [one for one in look.times.slots if one.at == self.start]
            if await self._in_already(here):
                return None
            free = next((one for one in here if one.free), None)
            if free is None:
                return self._not_free(look, taken=bool(here))
            if await self._put_in(look, free.row, ask):
                return None
        return execution._refused("calendar_busy")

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


__all__ = [
    "Ask",
    "Look",
    "SheetOfTimes",
    "nearest",
    "open_on",
    "read_times",
    "row_one",
    "run",
    "turn",
]
