"""A sheet of free times we make for a business in its own Google Drive, and the days added to it
as they come (D-1427).

A NEW SHEET has our headings and one row for each time the business's hours and the length of a
booking make, for `sheet_times_new_days` days. After that it is the owner's, like one they brought.

ADDING DAYS. Once a day the days that have come within reach are added under what is there. What the
owner did stays done:

* only whole new days are added, each once: `booking_sheets.filled_to` is the last day we ever
  wrote, so a day whose rows they deleted is not written again, and it only moves forward;
* only times later than every time in the sheet, so a week they typed themselves is not doubled;
* rows go below the last one and no cell that holds anything is written (`gsheets.add_rows`).

LEFT ALONE: a sheet we did not make, one whose headings are not all there, one no switched-on agent
books into, and one Google does not let us write in.
"""

from __future__ import annotations

from collections.abc import Collection, Mapping
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from datetime import time as clock
from typing import Any, Final, cast
from uuid import UUID

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST

from apps.api.actions import execution, jobs, sheet_booking
from apps.api.actions import sheets as gsheets
from apps.api.actions.schema import (
    BOOKING_DAYS,
    BookingDay,
    BookingWindow,
    CalendarConfig,
    PreparedRequest,
)
from apps.api.actions.service import LoadedTool, actions_enabled, kept_in_a_sheet
from apps.api.actions.sheet_booking import SheetOfTimes
from apps.api.actions.sheet_times import NEW_SHEET, PARTS, Slot, Times
from apps.api.agents.dial_through import live_line_sql
from apps.api.campaigns.job_ref import Job
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.ingest import form_sheets

#: The most rows one writing puts in a sheet. Fewer days are written where a day has very many.
MAX_ROWS_AT_ONCE: Final = 2000
#: How long a look at a sheet waits for a booking being made in it.
_TURN_WAIT_S: Final = 20.0

Week = Mapping[BookingDay, BookingWindow | None]


def times_between(
    hours: Week, minutes: int, first: date, last: date, *, closed: Collection[date] = ()
) -> list[tuple[date, list[datetime]]]:
    """Each day and the times its opening hours make, one `minutes` after another. Those of an
    opening past midnight belong to the day it began. Whole days only, up to `MAX_ROWS_AT_ONCE`."""
    step, days, rows = timedelta(minutes=minutes), list[tuple[date, list[datetime]]](), 0
    day = first
    while day <= last:
        window = None if day in closed else hours.get(BOOKING_DAYS[day.weekday()])
        made: list[datetime] = []
        for opens, closes in () if window is None else execution._sittings(window):
            at = datetime.combine(day, clock.fromisoformat(opens), IST)
            until = datetime.combine(day, execution._closing(closes), IST)
            if until <= at:
                until += timedelta(days=1)
            while at + step <= until:
                made.append(at)
                at += step
        rows += len(made)
        if rows > MAX_ROWS_AT_ONCE:
            break
        days.append((day, made))
        day += timedelta(days=1)
    return days


def _last_day() -> date:
    today = datetime.now(UTC).astimezone(IST).date()
    return today + timedelta(days=get_settings().sheet_times_new_days - 1)


# --- making one -----------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class NewSheet:
    request: PreparedRequest
    filled_to: date


async def new_sheet(
    session: AsyncSession, *, title: str, hours: Week, minutes: int, token: str
) -> NewSheet:
    """The request that makes the file with its headings and first times already in it: one
    request, so nobody is left with an empty file by a failure halfway."""
    now = datetime.now(UTC)
    closed = await execution._closed_on(session)
    today = now.astimezone(IST).date()
    days = times_between(hours, minutes, today, _last_day(), closed=closed)
    times = [at for _, made in days for at in made if at > now]
    request = gsheets.new_sheet_of_times(
        title=title,
        worksheet=NEW_SHEET["tab"],
        headings=[NEW_SHEET[part] for part in PARTS],
        times=times,
        token=token,
    )
    return NewSheet(request, days[-1][0] if days else today)


async def keep_made(
    session: AsyncSession, *, tenant_id: UUID, spreadsheet_id: str, filled_to: date
) -> None:
    await session.execute(
        text(
            "INSERT INTO booking_sheets (id, tenant_id, spreadsheet_id, worksheet, made, "
            "filled_to, next_look_at) VALUES (:id, :tid, :sheet, :tab, true, :to, now()) "
            "ON CONFLICT (tenant_id, spreadsheet_id, worksheet) DO NOTHING"
        ),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "sheet": spreadsheet_id,
            "tab": NEW_SHEET["tab"],
            "to": filled_to,
        },
    )


async def made_by_us(session: AsyncSession, *, spreadsheet_id: str, worksheet: str) -> bool:
    return bool(
        await session.scalar(
            text(
                "SELECT made FROM booking_sheets WHERE spreadsheet_id = :sheet AND worksheet = :tab"
            ),
            {"sheet": spreadsheet_id, "tab": worksheet},
        )
    )


# --- the sheets agents book into ------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Use:
    """A sheet switched-on agents book into, as the first of them is set up."""

    sheet: SheetOfTimes
    tool: LoadedTool
    config: CalendarConfig
    #: A campaign that is running or a line that is live books into it now.
    live: bool


_AGENTS: Final = (
    "SELECT id FROM agents WHERE deleted_at IS NULL AND archived_at IS NULL "
    "AND api_actions_enabled ORDER BY created_at, id"
)
_JOBS: Final = (
    "SELECT 'campaign' AS kind, id, status = 'running' AS live FROM campaigns "
    "WHERE agent_id = :agent AND archived_at IS NULL "
    "AND status NOT IN ('completed', 'cancelled') "
    f"UNION ALL SELECT 'line', l.id, {live_line_sql('l')} FROM inbound_lines l "
    "WHERE l.agent_id = :agent AND l.archived_at IS NULL"
)


async def sheets_in_use(session: AsyncSession) -> list[Use]:
    """Every sheet this business's switched-on agents book into, with each campaign's and line's
    own version, each sheet once. The tenant's session."""
    found: dict[tuple[str, str], Use] = {}
    for agent_id in (await session.execute(text(_AGENTS))).scalars().all():
        if not await actions_enabled(session, agent_id=agent_id):
            continue
        rows = (await session.execute(text(_JOBS), {"agent": agent_id})).all()
        jobs_of: list[tuple[Job | None, bool]] = [(None, False)]
        jobs_of += [(Job(row.kind, row.id), bool(row.live)) for row in rows]
        for job, live in jobs_of:
            for tool in await jobs.in_call_tools(session, agent_id=agent_id, job=job):
                if not kept_in_a_sheet(tool) or tool.config.get("operation") != "book":
                    continue
                config = CalendarConfig.model_validate(tool.config)
                sheet = SheetOfTimes.of(config)
                if sheet is None:
                    continue
                key = (sheet.spreadsheet_id, sheet.worksheet)
                held = found.get(key)
                if held is None or (live and not held.live):
                    found[key] = Use(sheet, tool, config, live)
    return list(found.values())


# --- looking at one -------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Looked:
    added: int
    times: Times


async def look(
    session: AsyncSession, use: Use, *, tenant_id: UUID, client: httpx.AsyncClient
) -> Looked | None:
    """Read this sheet and, where we made it, add the days that have come. None while a booking
    holds it. Raises what `form_sheets.ask` does for a sheet that is away or refused.

    With days to add, which is once a day, the session's transaction holds the tab from before the
    reading until they are written down. A look that only counts holds up no caller's booking."""
    now = datetime.now(UTC)
    first = await _first_to_add(session, use, now=now)
    if first is not None and not await sheet_booking.turn(session, use.sheet, wait_s=_TURN_WAIT_S):
        return None
    token = await form_sheets.token_of(
        session, tenant_id=tenant_id, credential_id=use.tool.credential_id, client=client
    )

    async def ask(request: PreparedRequest) -> Any:
        return await form_sheets.ask(request, client)

    row_one = await sheet_booking.row_one(
        use.sheet.spreadsheet_id, use.sheet.worksheet, token=token, ask=ask
    )
    columns = use.sheet.columns(row_one)
    if columns is None:
        raise form_sheets.SheetRefusedError("columns_changed")
    seen = await sheet_booking.read_times(use.sheet, columns, token=token, ask=ask, now=now)
    if seen is None:
        raise form_sheets.SheetAwayError
    new = [] if first is None else await _days_to_add(session, use, seen.times, first, now=now)
    times = [at for _, made in new for at in made]
    if times and seen.grid.sheet_id is not None:
        await ask(
            gsheets.add_rows(
                spreadsheet_id=use.sheet.spreadsheet_id,
                sheet_id=seen.grid.sheet_id,
                day=columns["day"],
                time=columns["time"],
                times=times,
                token=token,
            )
        )
    if new:
        await session.execute(
            text(
                "UPDATE booking_sheets SET filled_to = greatest(filled_to, :to), "
                "updated_at = now() WHERE spreadsheet_id = :sheet AND worksheet = :tab"
            ),
            {"to": new[-1][0], "sheet": use.sheet.spreadsheet_id, "tab": use.sheet.worksheet},
        )
    added = tuple(Slot(row=0, at=at, free=True) for at in times)
    return Looked(len(times), Times((*seen.times.slots, *added), seen.times.unread))


async def _first_to_add(session: AsyncSession, use: Use, *, now: datetime) -> date | None:
    """The first day within reach that we have not written; None where there is none, or the sheet
    is not ours to fill."""
    filled_to = await session.scalar(
        text(
            "SELECT filled_to FROM booking_sheets "
            "WHERE made AND spreadsheet_id = :sheet AND worksheet = :tab"
        ),
        {"sheet": use.sheet.spreadsheet_id, "tab": use.sheet.worksheet},
    )
    if filled_to is None or use.config.hours is None or use.config.duration_min is None:
        return None
    first = max(filled_to + timedelta(days=1), now.astimezone(IST).date())
    return first if first <= _last_day() else None


async def _days_to_add(
    session: AsyncSession, use: Use, times: Times, first: date, *, now: datetime
) -> list[tuple[date, list[datetime]]]:
    config = execution.inside_the_sittings(use.config, await execution.opening_hours(session))
    if config.hours is None or config.duration_min is None:
        return []
    latest = max((one.at for one in times.slots), default=now)
    days = times_between(
        cast("Week", config.hours),
        config.duration_min,
        first,
        _last_day(),
        closed=await execution._closed_on(session),
    )
    return [(day, [at for at in made if at > max(latest, now)]) for day, made in days]


__all__ = [
    "MAX_ROWS_AT_ONCE",
    "Looked",
    "NewSheet",
    "Use",
    "keep_made",
    "look",
    "made_by_us",
    "new_sheet",
    "sheets_in_use",
    "times_between",
]
