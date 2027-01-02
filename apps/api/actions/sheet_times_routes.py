"""What the set-up screen asks of a sheet of free times (D-1427): a new one made, and of any its
headings, which column is which, the times to come and the rows we could not read.

NO NAME OR NUMBER LEAVES HERE: a time is free or taken, and nothing is said of whose it is. A row
we could not read is shown by what stands in its day and time cells, which its owner must find; that
too is left out where the column chosen looks like the one of names or numbers.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from datetime import UTC, date, datetime, timedelta
from itertools import groupby
from typing import Annotated, Final
from uuid import UUID

from fastapi import APIRouter, Path, Query, Request
from pydantic import Field
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.calling_window import IST

from apps.api.actions import oauth, sheet_booking, sheet_filling, sheet_times
from apps.api.actions.routes import (
    CredentialOwner,
    Session,
    ask_sheets,
    sheets_token,
    vendor_unreachable,
)
from apps.api.actions.schema import SPREADSHEET_ID_PATTERN, BookingDay, BookingWindow
from apps.api.actions.sheet_times import NEW_SHEET, PARTS, Part, Slot, Times
from apps.api.appointments import lists
from apps.api.campaigns.list_numbers import whole_numbers
from apps.api.campaigns.list_table import PeopleTable
from apps.api.compliance.audit import write_audit
from apps.api.core.auth import client_request_ip
from apps.api.core.errors import ProblemError
from apps.api.core.rbac import permission_meta
from apps.api.core.schemas import Strict
from apps.api.core.settings import get_settings
from apps.api.db.session import session_tenant
from apps.api.tenancy.closed_days import closed_on
from apps.api.tenancy.own_words import words_here
from apps.workers.redaction import redact

router = APIRouter(prefix="/v1", tags=["actions"])

#: The most times, unreadable rows and headings one answer carries; the counts are of all.
MAX_TIMES: Final = 1000
MAX_UNREAD: Final = 20
MAX_HEADINGS: Final = 100
_HEADING_MAX: Final = 100


class SheetColumnsOut(Strict):
    """The heading of each column; null where none is chosen or none seems to be it."""

    day: str | None
    time: str | None
    name: str | None
    phone: str | None


class SheetTimeOut(Strict):
    #: `HH:MM`, India time.
    at: str
    free: bool


class SheetDayOut(Strict):
    day: date
    times: list[SheetTimeOut]


class SheetUnreadOut(Strict):
    row: int
    holds: str


class SheetTimesOut(Strict):
    #: Empty for a tab whose first row holds no headings.
    headings: list[str]
    columns: SheetColumnsOut
    #: Every free time of the days an agent offers, whether or not its day is in `days`.
    free: int
    days: list[SheetDayOut]
    unread: list[SheetUnreadOut]
    unread_rows: int
    #: We made this sheet, so the days to come are added to it.
    made: bool


class NewSheetOfTimesIn(Strict):
    title: str = Field(min_length=1, max_length=120)
    #: The hours a booking may be in, by weekday, as a booking kept in a calendar has them.
    hours: dict[BookingDay, BookingWindow | None]
    duration_min: int = Field(ge=5, le=1440)


class NewSheetOfTimesOut(Strict):
    spreadsheet_id: str
    url: str
    worksheet: str
    columns: SheetColumnsOut


def _headings(row_one: Sequence[str]) -> list[str]:
    """Each heading once, or none at all where the first row is somebody's visit already: then it
    would show that person's name."""
    if any(
        whole_numbers(cell)
        or sheet_times.written_day(cell, today=date.min.replace(year=2000), order="day_first")
        or sheet_times.written_time(cell, all_day_clock=True)
        for cell in row_one
    ):
        return []
    found = dict.fromkeys(" ".join(cell.split()) for cell in row_one)
    return [one for one in found if one and len(one) <= _HEADING_MAX][:MAX_HEADINGS]


def _matched(headings: Sequence[str], person: str | None) -> dict[Part, str | None]:
    """The column each heading seems to be, as a list of bookings is read (`appointments/lists`)."""
    where = lists.guess(PeopleTable(columns=list(headings)), person=person)
    return {
        part: None if (at := where[part]) is None else headings[at]
        for part in ("day", "time", "name", "phone")
    }


def _days(slots: Sequence[Slot]) -> list[SheetDayOut]:
    return [
        SheetDayOut(
            day=day,
            times=[SheetTimeOut(at=f"{one.at:%H:%M}", free=one.free) for one in of_day],
        )
        for day, of_day in groupby(slots, key=lambda one: one.at.date())
    ]


async def _times(
    session: AsyncSession, sheet: sheet_booking.SheetOfTimes, row_one: Sequence[str], token: str
) -> Times | None:
    """The times the sheet holds now, within the days an agent offers."""
    columns = sheet.columns(row_one)
    if columns is None or len({columns["name"], columns["phone"]}) < 2:
        return None
    if {columns["name"], columns["phone"]} & {columns["day"], columns["time"]}:
        return None
    now = datetime.now(UTC)
    look = await sheet_booking.read_times(sheet, columns, token=token, ask=ask_sheets, now=now)
    if look is None:
        raise ProblemError.business_rule(
            "sheet_times_too_many",
            "That tab has too many rows to read.",
            remediation="Move the days that are over to another tab.",
        )
    until = now.astimezone(IST) + timedelta(days=get_settings().sheet_times_days_ahead)
    slots = sheet_booking.open_on(look.times.slots, await closed_on(session))
    return Times(tuple(one for one in slots if one.at <= until), look.times.unread)


@router.get(
    "/integrations/google-sheets/{credential_id}/spreadsheets/{spreadsheet_id}/times",
    response_model=SheetTimesOut,
    openapi_extra=permission_meta("org:manage"),
    summary="The free and taken times kept in a tab of the account's own Google Sheet",
)
async def read_sheet_times(
    credential_id: UUID,
    spreadsheet_id: Annotated[str, Path(pattern=SPREADSHEET_ID_PATTERN)],
    worksheet: Annotated[str, Query(min_length=1, max_length=100)],
    session: Session,
    principal: CredentialOwner,
    day_heading: Annotated[str | None, Query(max_length=_HEADING_MAX)] = None,
    time_heading: Annotated[str | None, Query(max_length=_HEADING_MAX)] = None,
    name_heading: Annotated[str | None, Query(max_length=_HEADING_MAX)] = None,
    phone_heading: Annotated[str | None, Query(max_length=_HEADING_MAX)] = None,
) -> SheetTimesOut:
    """The four headings are the ones the owner chose, never what stands under them. One left out is
    matched from the headings themselves."""
    token = await sheets_token(session, principal, credential_id)
    row_one = await sheet_booking.row_one(spreadsheet_id, worksheet, token=token, ask=ask_sheets)
    headings = _headings(row_one)
    matched = _matched(headings, (await words_here(session)).person)
    asked: Mapping[Part, str | None] = {
        "day": day_heading,
        "time": time_heading,
        "name": name_heading,
        "phone": phone_heading,
    }
    chosen = {
        part: matched[part] if asked[part] is None else _held(headings, asked[part])
        for part in PARTS
    }
    whole = {part: heading for part, heading in chosen.items() if heading is not None}
    found = None
    if len(whole) == len(PARTS):
        sheet = sheet_booking.SheetOfTimes(spreadsheet_id, worksheet, whole)
        found = await _times(session, sheet, row_one, token)
    slots, unread = (found.slots, found.unread) if found is not None else ((), ())
    # The column of names chosen for the day, by a slip: its cells say who people are.
    who = {matched["name"], matched["phone"]} - {None}
    private = bool(who & {chosen["day"], chosen["time"]})
    return SheetTimesOut(
        headings=headings,
        columns=SheetColumnsOut(**chosen),
        free=sum(one.free for one in slots),
        days=_days(slots[:MAX_TIMES]),
        unread=[
            SheetUnreadOut(row=one.row, holds="" if private else redact(one.holds).text)
            for one in unread[:MAX_UNREAD]
        ],
        unread_rows=len(unread),
        made=await sheet_filling.made_by_us(
            session, spreadsheet_id=spreadsheet_id, worksheet=worksheet
        ),
    )


@router.post(
    "/integrations/google-sheets/{credential_id}/times-sheets",
    response_model=NewSheetOfTimesOut,
    status_code=201,
    openapi_extra=permission_meta("org:manage"),
    summary="Make a sheet of free times in the connected Google account's own Drive",
)
async def make_sheet_of_times(
    credential_id: UUID,
    payload: NewSheetOfTimesIn,
    session: Session,
    request: Request,
    principal: CredentialOwner,
) -> NewSheetOfTimesOut:
    token = await sheets_token(session, principal, credential_id)
    title = payload.title.strip()
    if not title:
        raise ProblemError(
            kind="validation",
            code="spreadsheet_name_required",
            title="Give the spreadsheet a name",
            detail="A new spreadsheet needs a name.",
        )
    if not any(payload.hours.values()):
        raise ProblemError(
            kind="validation",
            code="booking_hours_required",
            title="Pick at least one day",
            detail="A sheet of free times needs the days and hours you take bookings.",
        )
    new = await sheet_filling.new_sheet(
        session, title=title, hours=payload.hours, minutes=payload.duration_min, token=token
    )
    made = await ask_sheets(new.request)
    if not isinstance(made, dict) or not made.get("spreadsheetId"):
        raise vendor_unreachable(oauth.label("google_sheets"))
    spreadsheet_id = str(made["spreadsheetId"])
    tenant_id = await session_tenant(session)
    await sheet_filling.keep_made(
        session, tenant_id=tenant_id, spreadsheet_id=spreadsheet_id, filled_to=new.filled_to
    )
    await write_audit(
        session,
        action="integration.spreadsheet_created",
        actor=principal,
        tenant_id=tenant_id,
        object_type="integration_credential",
        object_id=str(credential_id),
        ip=client_request_ip(request),
        summary={"spreadsheet_id": spreadsheet_id},
    )
    return NewSheetOfTimesOut(
        spreadsheet_id=spreadsheet_id,
        url=str(made.get("spreadsheetUrl") or ""),
        worksheet=NEW_SHEET["tab"],
        columns=SheetColumnsOut(**{part: NEW_SHEET[part] for part in PARTS}),
    )


def _held(headings: Sequence[str], wanted: str | None) -> str | None:
    """The heading as the sheet has it now, or None once it is gone."""
    said = " ".join((wanted or "").split()).casefold()
    return next((one for one in headings if one.casefold() == said), None)


__all__ = ["router"]
