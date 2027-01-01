"""The Google Sheet a Google Form saves its answers to, read for new answers (D-1416).

WHY THE SHEET. Google Forms tells nobody when a form is filled in, short of a scope this app does
not ask for. The sheet a form is linked to is one file the owner picks with the connection we have
(`drive.file`, `actions/sheets`), and a worker looks at it every `form_sheet_minutes`.

EACH ANSWER ONCE. Google stamps the time of every answer in the sheet's first column, so that time
is what a row is known by: sorting the sheet, correcting an answer, adding a column or deleting
rows brings nobody back. It is read as Google keeps it and not as it is shown, or choosing another
date format would make every row new. Two answers of the same instant are the first and the second
of it. The rows that were there when the form was linked are written down then, so only later
answers are taken; what came while the sheet could not be read is taken when it can.

WHEN IT CANNOT BE READ the form's row says why, in `PROBLEMS`' words, and the looks grow further
apart until it can.
"""

from __future__ import annotations

import json
import math
from collections import Counter
from collections.abc import Sequence
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

import httpx
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.actions import execution
from apps.api.actions import sheets as gsheets
from apps.api.actions.credentials import CredentialUnusableError, resolve_credential
from apps.api.actions.schema import PreparedRequest
from apps.api.campaigns import forms
from apps.api.campaigns.list_table import MAX_COLUMNS, MAX_ROWS
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.base import uuid7
from apps.api.ingest import form_entries
from apps.api.ingest.service import create_lead_source, set_active, validate_mapping
from apps.api.integrations.egress_guard import EgressRefusedError, egress_client
from apps.workers.google_sheets import asked_too_often

SOURCE: Final = "google_form"
READ_JOB: Final = "read_form_sheet"
#: One sheet of `MAX_ROWS` rows is far larger than an action's answer.
_MAX_BYTES: Final = 16 * 1024 * 1024
_TIMEOUT_S: Final = 20.0
#: How long one look may hold a sheet: longer than a job may run, so the one that held it is gone.
_HELD_FOR: Final = timedelta(minutes=6)
_LOOKS_APART_AT_MOST: Final = timedelta(hours=1)
#: Looks Google did not answer before the owner is told.
_AWAY_AFTER: Final = 5
#: Tabs looked at for a form's answers, and rows of each read to suggest what its columns are.
_TABS: Final = 10
_SAMPLE_ROWS: Final = 20
#: Ranges named in one request: its address must stay a length every server takes.
_RANGES_AT_ONCE: Final = 40
#: Day 0 of a kept date, and a day no answer is earlier than (1 Jan 2000).
_DAY_ZERO: Final = datetime(1899, 12, 30)
_FIRST_DAY: Final = 36526

#: Why a sheet cannot be read, as its form's row says it.
PROBLEMS: Final[dict[str, str]] = {
    "reconnect": "Google asks you to sign in again. Connect your Google account on Integrations.",
    "disconnected": "Its Google account is no longer connected. Link the form again.",
    "not_shared": "Google no longer lets us open its sheet. Link the form again.",
    "not_found": "Its sheet was deleted. Link the form to a sheet again, then link it here.",
    "tab_missing": "The tab with its answers is gone or was renamed. Link the form again.",
    "columns_changed": "Its time or phone column is gone or was renamed. Link the form again.",
    "too_long": f"Its sheet has over {MAX_ROWS:,} rows. Save the form to a new sheet and link it.",
    "away": "Google is not answering. We keep trying.",
}


class SheetAwayError(Exception):
    """Google could not answer now; tried again later."""


class SheetRefusedError(Exception):
    """It cannot be read until somebody does something: a code of `PROBLEMS`."""

    def __init__(self, problem: str) -> None:
        super().__init__(problem)
        self.problem = problem


_NOT_REACHED: Final = (httpx.HTTPError, TimeoutError, EgressRefusedError)


async def ask(request: PreparedRequest, client: httpx.AsyncClient) -> Any:
    """One request to Google Sheets, its answer as JSON."""
    try:
        response = await execution.send_prepared(request, client=client, max_bytes=_MAX_BYTES)
    except _NOT_REACHED as exc:
        raise SheetAwayError from exc
    if response.status_code == 200:
        try:
            return response.json()
        except ValueError as exc:
            raise SheetAwayError from exc
    if response.status_code == 429 or response.status_code >= 500 or asked_too_often(response):
        raise SheetAwayError
    raise SheetRefusedError(
        # 400 is "Unable to parse range": the named tab is not in the file.
        {401: "reconnect", 403: "not_shared", 404: "not_found"}.get(
            response.status_code, "tab_missing"
        )
    )


async def token_of(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    credential_id: UUID | None,
    client: httpx.AsyncClient,
) -> str:
    if credential_id is None:
        raise SheetRefusedError("disconnected")
    try:
        cred = await resolve_credential(session, tenant_id=tenant_id, credential_id=credential_id)
    except CredentialUnusableError as exc:
        raise SheetRefusedError("reconnect") from exc
    if cred is None:
        raise SheetRefusedError("disconnected")
    try:
        token = await execution.access_token_for(
            cred, credential_id=credential_id, client=client, raise_unavailable=True
        )
    except (execution.TokenRefreshUnavailableError, *_NOT_REACHED) as exc:
        raise SheetAwayError from exc
    if not token:
        raise SheetRefusedError("reconnect")
    return token


# --- a sheet of answers ---------------------------------------------------------------------


def _cells(body: object) -> list[list[Any]]:
    values = body.get("values") if isinstance(body, dict) else None
    return [row for row in values if isinstance(row, list)] if isinstance(values, list) else []


def _headers(row: Sequence[Any]) -> list[str]:
    """Each column's name once: a second question of the same words is told apart by its place."""
    names: list[str] = []
    for index, cell in enumerate(row[:MAX_COLUMNS]):
        name = " ".join(str(cell).split())[: form_entries.MAX_NAME]
        names.append(f"{name} ({index + 1})" if name and name in names else name)
    return names


def _time(cell: Any) -> float | None:
    if isinstance(cell, bool) or not isinstance(cell, (int, float)):
        return None
    return float(cell) if math.isfinite(cell) and cell >= _FIRST_DAY else None


def _range(worksheet: str, first: int, last: int) -> str:
    right = gsheets.column_letter(MAX_COLUMNS - 1)
    return f"{gsheets.a1_sheet(worksheet)}!A{first}:{right}{last}"


@dataclass(frozen=True, slots=True)
class Row:
    #: 1-based, as Google counts.
    number: int
    key: str
    time: float
    cells: list[Any]


def rows_by_time(grid: Sequence[Sequence[Any]]) -> list[Row]:
    """The answers under the header row, in the order they were given. A row Google put no time on
    was typed by hand, and is nobody's answer."""
    met: Counter[float] = Counter()
    rows: list[Row] = []
    for offset, cells in enumerate(grid[1:]):
        at = _time(cells[0]) if cells else None
        if at is None:
            continue
        met[at] += 1
        key = repr(at) if met[at] == 1 else f"{at!r}#{met[at]}"
        rows.append(Row(offset + 2, key, at, list(cells)))
    return sorted(rows, key=lambda row: (row.time, row.number))


def answered_at(time: float, zone: str | None) -> datetime | None:
    """A kept time as an instant, in the file's zone; None when we do not know the zone."""
    try:
        where = ZoneInfo(zone) if zone else None
    except (ZoneInfoNotFoundError, ValueError):
        where = None
    if where is None:
        return None
    return (_DAY_ZERO + timedelta(days=time)).replace(tzinfo=where).astimezone(UTC)


# --- linking one ----------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Tab:
    name: str
    #: The form's questions, without the column of times.
    columns: list[str]
    suggestion: dict[str, str]


@dataclass(frozen=True, slots=True)
class Found:
    tabs: list[Tab]


NOT_A_FORMS_SHEET: Final = (
    "We found no answers of a Google Form in that spreadsheet. In your form, open Responses, press "
    "Link to Sheets, and choose that spreadsheet here."
)


async def zone_of(*, spreadsheet_id: str, token: str, client: httpx.AsyncClient) -> str | None:
    request = gsheets.read_tabs_and_zone(spreadsheet_id=spreadsheet_id, token=token)
    return _zone(await ask(request, client))


def _zone(about: object) -> str | None:
    properties = about.get("properties") if isinstance(about, dict) else None
    zone = properties.get("timeZone") if isinstance(properties, dict) else None
    return zone if isinstance(zone, str) else None


async def look(*, spreadsheet_id: str, token: str, client: httpx.AsyncClient) -> Found:
    """The tabs of this file that hold a form's answers, and what each column seems to be."""
    about = await ask(
        gsheets.read_tabs_and_zone(spreadsheet_id=spreadsheet_id, token=token), client
    )
    tabs: list[Tab] = []
    for name in gsheets.tabs_of(about, shown_only=True)[:_TABS]:
        a1 = _range(name, 1, _SAMPLE_ROWS + 1)
        request = gsheets.read_as_kept(spreadsheet_id=spreadsheet_id, a1=a1, token=token)
        tab = _tab(name, _cells(await ask(request, client)))
        if tab is not None:
            tabs.append(tab)
    return Found(tabs)


def _tab(name: str, grid: Sequence[Sequence[Any]]) -> Tab | None:
    """The tab as a form's answers, or None when its first column holds no times."""
    headers = _headers(grid[0]) if grid else []
    if len(headers) < 2 or not headers[0]:
        return None
    filled = [row for row in grid[1:] if row and str(row[0]).strip()]
    if any(_time(row[0]) is None for row in filled):
        return None
    columns = [header for header in headers[1:] if header]
    sample: dict[str, str] = {}
    for row in filled:
        for header, cell in zip(headers, row, strict=False):
            if header and header not in sample and str(cell).strip():
                sample[header] = str(cell)
    return Tab(name, columns, form_entries.suggest(columns, sample))


async def link(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    campaign_id: UUID,
    credential_id: UUID,
    spreadsheet_id: str,
    worksheet: str,
    name: str,
    mapping: dict[str, str],
    time_zone: str | None,
    grid: Sequence[Sequence[Any]],
) -> UUID:
    """Link the form that saves to this tab, its answers so far written down as read.

    The same sheet linked again is the same form: it keeps what was read before, so answers that
    came while it could not be opened are taken now, and nobody is taken twice."""
    headers = _headers(grid[0]) if grid else []
    tab = _tab(worksheet, grid)
    if tab is None:
        raise ProblemError.business_rule("not_a_forms_sheet", NOT_A_FORMS_SHEET)
    columns = tab.columns[: form_entries.MAX_FIELDS]
    if len(grid) > MAX_ROWS:
        raise ProblemError.business_rule("form_sheet_too_long", PROBLEMS["too_long"])
    unknown = [theirs for theirs in mapping.values() if theirs not in headers[1:]]
    if unknown or "phone" not in mapping:
        raise ProblemError.business_rule(
            "form_columns_unmatched", "Choose the column that holds the phone number."
        )
    cleaned = validate_mapping(mapping)
    held = (
        await session.execute(
            text(
                "SELECT f.id, f.webhook_id, w.campaign_id, c.name, w.active FROM form_sheets f "
                "JOIN inbound_webhooks w ON w.id = f.webhook_id "
                "LEFT JOIN campaigns c ON c.id = w.campaign_id "
                "WHERE f.spreadsheet_id = :sheet "
                "AND (f.worksheet = :tab OR f.problem = 'tab_missing') "
                "ORDER BY f.worksheet = :tab DESC, f.created_at DESC LIMIT 1 FOR UPDATE OF f"
            ),
            {"sheet": spreadsheet_id, "tab": worksheet},
        )
    ).first()
    where = {
        "cred": credential_id,
        "sheet": spreadsheet_id,
        "tab": worksheet,
        "time": headers[0],
        "zone": time_zone,
    }
    if held is not None:
        source_id = UUID(str(held.webhook_id))
        if held.campaign_id is not None and held.campaign_id != campaign_id and held.active:
            raise ProblemError.business_rule(
                "form_linked_elsewhere",
                f"This form is linked to “{held.name}”. Move it here from Connected.",
            )
        if not held.active:
            await set_active(session, webhook_id=source_id, active=True)
        await forms.link(session, source_id=source_id, campaign_id=campaign_id)
        await session.execute(
            text(
                "UPDATE inbound_webhooks SET mapping = CAST(:mapping AS jsonb), name = :name, "
                "seen_fields = CAST(:fields AS jsonb), updated_at = now() WHERE id = :id"
            ),
            {
                "id": source_id,
                "mapping": form_entries.as_json(cleaned),
                "name": name,
                "fields": json.dumps(columns),
            },
        )
        await session.execute(
            text(
                "UPDATE form_sheets SET credential_id = :cred, worksheet = :tab, "
                "time_column = :time, time_zone = :zone, next_read_at = now(), failures = 0, "
                "problem = NULL, updated_at = now() WHERE id = :id AND spreadsheet_id = :sheet"
            ),
            {**where, "id": held.id},
        )
        return source_id
    source_id, _secret = await create_lead_source(
        session,
        tenant_id=tenant_id,
        source=SOURCE,
        mapping=cleaned,
        supplied_secret=None,
        name=name,
        entry_kind="sheet",
    )
    await forms.link(session, source_id=source_id, campaign_id=campaign_id)
    await session.execute(
        text("UPDATE inbound_webhooks SET seen_fields = CAST(:fields AS jsonb) WHERE id = :id"),
        {"id": source_id, "fields": json.dumps(columns)},
    )
    await session.execute(
        text(
            "INSERT INTO form_sheets (id, tenant_id, webhook_id, credential_id, spreadsheet_id, "
            "worksheet, time_column, time_zone, last_read_at, created_at, updated_at) VALUES "
            "(:id, :tid, :wid, :cred, :sheet, :tab, :time, :zone, now(), now(), now())"
        ),
        {**where, "id": uuid7(), "tid": tenant_id, "wid": source_id},
    )
    rows = rows_by_time(grid)
    if rows:
        await session.execute(
            text(
                "INSERT INTO form_sheet_rows (id, tenant_id, webhook_id, row_key) "
                "SELECT u.id, :tid, :wid, u.key FROM unnest(CAST(:ids AS uuid[]), "
                "CAST(:keys AS text[])) AS u(id, key)"
            ),
            {
                "tid": tenant_id,
                "wid": source_id,
                "ids": [uuid7() for _ in rows],
                "keys": [row.key for row in rows],
            },
        )
    return source_id


async def whole_tab(
    *, spreadsheet_id: str, worksheet: str, token: str, client: httpx.AsyncClient
) -> list[list[Any]]:
    """The tab as Google keeps it, one row past the most we read so that a longer one is seen."""
    a1 = _range(worksheet, 1, MAX_ROWS + 1)
    request = gsheets.read_as_kept(spreadsheet_id=spreadsheet_id, a1=a1, token=token)
    return _cells(await ask(request, client))


# --- looking at one -------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Held:
    """A sheet this worker holds, and what it needs to read it."""

    sheet_id: UUID
    webhook_id: UUID
    credential_id: UUID | None
    spreadsheet_id: str
    worksheet: str
    time_column: str
    time_zone: str | None
    last_read_at: datetime | None


async def hold(session: AsyncSession, webhook_id: UUID) -> Held | None:
    """Take a sheet whose turn has come, unless somebody else is reading it."""
    row = (
        await session.execute(
            text(
                "UPDATE form_sheets f SET held_until = now() + CAST(:held AS interval) "
                "FROM inbound_webhooks w WHERE w.id = f.webhook_id AND w.active "
                "AND f.webhook_id = :wid AND f.next_read_at <= now() "
                "AND (f.held_until IS NULL OR f.held_until < now()) "
                "RETURNING f.id, f.webhook_id, f.credential_id, f.spreadsheet_id, f.worksheet, "
                "f.time_column, f.time_zone, f.last_read_at"
            ),
            {"wid": webhook_id, "held": _HELD_FOR},
        )
    ).first()
    return Held(*row) if row is not None else None


async def let_go(session: AsyncSession, held: Held, *, more: bool) -> None:
    await session.execute(
        text(
            "UPDATE form_sheets SET held_until = NULL, last_read_at = now(), failures = 0, "
            "problem = NULL, next_read_at = now() + CAST(:wait AS interval), updated_at = now() "
            "WHERE id = :id"
        ),
        {
            "id": held.sheet_id,
            "wait": timedelta(0) if more else timedelta(minutes=get_settings().form_sheet_minutes),
        },
    )


async def could_not_read(session: AsyncSession, held: Held, problem: str | None) -> None:
    """Look again later, further apart each time. `problem` None: Google did not answer, which is
    told only once it has gone on."""
    failures = int(
        await session.scalar(
            text("SELECT failures FROM form_sheets WHERE id = :id FOR UPDATE"),
            {"id": held.sheet_id},
        )
        or 0
    )
    wait = timedelta(minutes=get_settings().form_sheet_minutes) * 2 ** min(failures, 10)
    await session.execute(
        text(
            "UPDATE form_sheets SET held_until = NULL, failures = failures + 1, "
            "problem = COALESCE(CAST(:problem AS text), "
            "  CASE WHEN failures + 1 >= :away THEN 'away' ELSE problem END), "
            "next_read_at = now() + CAST(:wait AS interval), updated_at = now() WHERE id = :id"
        ),
        {
            "id": held.sheet_id,
            "problem": problem,
            "away": _AWAY_AFTER,
            "wait": min(wait, _LOOKS_APART_AT_MOST),
        },
    )


@dataclass(frozen=True, slots=True)
class Answer:
    key: str
    fields: dict[str, str]
    answered_at: datetime | None


def checked(held: Held, grid: Sequence[Sequence[Any]], phone_column: str | None) -> list[str]:
    """The sheet's columns, or the refusal of one whose answers we could no longer tell apart."""
    headers = _headers(grid[0]) if grid else []
    if not headers or headers[0] != held.time_column or phone_column not in headers[1:]:
        raise SheetRefusedError("columns_changed")
    if len(grid) > MAX_ROWS:
        raise SheetRefusedError("too_long")
    return headers


async def not_taken(session: AsyncSession, webhook_id: UUID, rows: Sequence[Row]) -> list[Row]:
    if not rows:
        return []
    known = set(
        (
            await session.execute(
                text(
                    "SELECT row_key FROM form_sheet_rows WHERE webhook_id = :wid "
                    "AND row_key = ANY(CAST(:keys AS text[]))"
                ),
                {"wid": webhook_id, "keys": [row.key for row in rows]},
            )
        ).scalars()
    )
    return [row for row in rows if row.key not in known]


async def as_shown(
    held: Held,
    headers: Sequence[str],
    rows: Sequence[Row],
    *,
    token: str,
    client: httpx.AsyncClient,
) -> list[Answer]:
    """These answers as their owner sees them: a date as a date, an amount as an amount.

    A second request, for these rows alone. One the sheet was sorted under meanwhile no longer
    agrees with what was read first, and is left for the next look."""
    runs = _runs([row.number for row in rows])
    shown: dict[int, list[str]] = {}
    for start in range(0, len(runs), _RANGES_AT_ONCE):
        part = runs[start : start + _RANGES_AT_ONCE]
        request = gsheets.read_ranges(
            spreadsheet_id=held.spreadsheet_id,
            ranges=[_range(held.worksheet, first, last) for first, last in part],
            token=token,
        )
        for (first, _last), grid in zip(
            part, gsheets.ranges_of(await ask(request, client)), strict=False
        ):
            shown.update(enumerate(grid, start=first))
    answers: list[Answer] = []
    for row in rows:
        cells = shown.get(row.number, [])
        if not _same(row.cells, cells):
            continue
        said = {
            header: cells[index] if index < len(cells) else ""
            for index, header in enumerate(headers)
            if index and header
        }
        # Without the zone, the last look before it: never later than the answer was.
        at = answered_at(row.time, held.time_zone) or held.last_read_at
        answers.append(Answer(row.key, form_entries.tidy(said), at))
    return answers


def _runs(numbers: Sequence[int]) -> list[tuple[int, int]]:
    """Row numbers as unbroken runs: new answers are most often one run at the bottom."""
    runs: list[tuple[int, int]] = []
    for number in sorted(numbers):
        if runs and number == runs[-1][1] + 1:
            runs[-1] = (runs[-1][0], number)
        else:
            runs.append((number, number))
    return runs


def _same(kept: Sequence[Any], shown: Sequence[str]) -> bool:
    """Every cell that is text, and every whole number shown as plain digits, reads the same."""
    for index, cell in enumerate(kept[1:], start=1):
        seen = shown[index] if index < len(shown) else ""
        if isinstance(cell, str) and cell != seen:
            return False
        if type(cell) is int and seen.isdigit() and str(cell) != seen:
            return False
    return True


async def write_down(session: AsyncSession, *, tenant_id: UUID, webhook_id: UUID, key: str) -> bool:
    """True for a row not taken before."""
    new = await session.scalar(
        text(
            "INSERT INTO form_sheet_rows (id, tenant_id, webhook_id, row_key) "
            "VALUES (:id, :tid, :wid, :key) ON CONFLICT (webhook_id, row_key) DO NOTHING "
            "RETURNING id"
        ),
        {"id": uuid7(), "tid": tenant_id, "wid": webhook_id, "key": key},
    )
    return new is not None


def google() -> httpx.AsyncClient:
    return egress_client(timeout=_TIMEOUT_S)


__all__ = [
    "NOT_A_FORMS_SHEET",
    "PROBLEMS",
    "READ_JOB",
    "SOURCE",
    "Answer",
    "Found",
    "Held",
    "Row",
    "SheetAwayError",
    "SheetRefusedError",
    "Tab",
    "answered_at",
    "as_shown",
    "ask",
    "checked",
    "could_not_read",
    "google",
    "hold",
    "let_go",
    "link",
    "look",
    "not_taken",
    "rows_by_time",
    "token_of",
    "whole_tab",
    "write_down",
    "zone_of",
]
