"""Google Sheets actions: write the call into the client's sheet, or answer from it (D-700).

THE CLIENT'S OWN GOOGLE ACCOUNT, scope `drive.file` (D-703, founder 9 Oct 2026, replacing
D-700's shared service account). The owner connects Google Sheets on the same Google account
they sign in with and picks each spreadsheet in Google's Picker; `drive.file` then reaches
exactly those files and nothing else in their Drive, and it is a NON-SENSITIVE scope
(developers.google.com/workspace/drive/api/guides/api-specific-auth, read 10 Oct 2026). The
full `spreadsheets` scope is never asked for: it is sensitive and reaches every sheet the
person owns. The access token comes from the action's `google_sheets` connection
(`execution.access_token_for`).

VERIFIED-VENDOR-DOCS, read 9 Oct 2026 (developers.google.com/workspace/sheets/api/reference/
rest/v4/spreadsheets.values/…):

* `GET …/spreadsheets/{id}/values/{range}` answers a ValueRange `{range, majorDimension,
  values}` (…/get).
* `POST …/values/{range}:append?valueInputOption=&insertDataOption=INSERT_ROWS` (…/append).
* `POST …/values:batchUpdate` with `{valueInputOption, data: [ValueRange]}` (…/batchUpdate).
* `valueInputOption=RAW` stores values as typed; `USER_ENTERED` would parse a caller's
  `=IMPORTXML(…)` as a formula (…/ValueInputOption), which is why RAW is pinned, as the
  lead sheets pin it (`sheets_sync.VALUE_INPUT_OPTION`).
* Limits: 60 reads and 60 writes a minute per user per project; a 429 asks for backoff
  (…/sheets/api/limits). An in-call lookup is one read.
"""

from __future__ import annotations

from datetime import datetime
from typing import Final
from urllib.parse import quote

from whyb_shared.extraction import ascii_digits

from apps.api.actions import oauth
from apps.api.actions.schema import PreparedRequest
from apps.api.actions.sheet_times import DAY_ZERO
from apps.api.core.settings import get_settings
from apps.workers.google_sheets import SHEETS_BASE, a1_sheet, column_letter
from apps.workers.sheets_sync import VALUE_INPUT_OPTION

#: The column of OUR call reference, the key a second write on the same call updates by.
CALL_COLUMN_HEADER: Final = "WHYB Voice call"
#: The same column in a sheet connected before the rename. It stays the key there: a second
#: key column would leave every earlier row unmatched and write the next call twice.
LEGACY_CALL_COLUMN_HEADER: Final = "Calevate call"

#: How many rows a lookup reads whole. Past them only the column of numbers is read, and then
#: the caller's own row (`execution._row_further_down`).
LOOKUP_MAX_ROWS: Final = 5000


def picker_configured() -> bool:
    """Whether a client can connect Google Sheets here: the OAuth app, plus the browser key
    and project number Google's Picker needs to show their files."""
    settings = get_settings()
    return bool(
        oauth.configured("google_sheets")
        and settings.google_picker_api_key
        and settings.google_cloud_project_number
    )


def _url(spreadsheet_id: str, a1: str, suffix: str = "") -> str:
    return f"{SHEETS_BASE}/{quote(spreadsheet_id, safe='')}/values/{quote(a1, safe='')}{suffix}"


def read_range(*, spreadsheet_id: str, a1: str, token: str) -> PreparedRequest:
    return PreparedRequest(
        method="GET",
        url=_url(spreadsheet_id, a1),
        headers={"Authorization": f"Bearer {token}"},
    )


#: Cells as they are kept, a date or time as days since 30 Dec 1899 in the file's own time zone
#: (…/rest/v4/DateTimeRenderOption and …/ValueRenderOption, read 1 Jan 2027): the same whatever
#: format or language the owner shows them in.
_AS_KEPT: Final = "valueRenderOption=UNFORMATTED_VALUE&dateTimeRenderOption=SERIAL_NUMBER"


def read_as_kept(*, spreadsheet_id: str, a1: str, token: str) -> PreparedRequest:
    return PreparedRequest(
        method="GET",
        url=_url(spreadsheet_id, a1, f"?{_AS_KEPT}"),
        headers={"Authorization": f"Bearer {token}"},
    )


def read_tabs_and_zone(*, spreadsheet_id: str, token: str) -> PreparedRequest:
    """`read_tabs`, and the time zone the file's times are in (`SpreadsheetProperties.timeZone`)."""
    fields = "properties.timeZone,sheets.properties(title,hidden)"
    return PreparedRequest(
        method="GET",
        url=f"{SHEETS_BASE}/{quote(spreadsheet_id, safe='')}?fields={fields}",
        headers={"Authorization": f"Bearer {token}"},
    )


#: The cells of a tab with what is kept in each, how it is shown and as what, in one request: a
#: field mask that names grid data answers it (…/rest/v4/spreadsheets/get, read 2 Jan 2027).
_CELL_FIELDS: Final = (
    "properties.locale,sheets(properties.sheetId,merges,data(startRow,startColumn,"
    "rowData.values(effectiveValue,formattedValue,effectiveFormat.numberFormat.type)))"
)


def read_cells(*, spreadsheet_id: str, ranges: list[str], token: str) -> PreparedRequest:
    """Cells of ONE tab, for `sheet_times.grid_of`."""
    query = "&".join(f"ranges={quote(a1, safe='')}" for a1 in ranges)
    return PreparedRequest(
        method="GET",
        url=(
            f"{SHEETS_BASE}/{quote(spreadsheet_id, safe='')}?{query}"
            f"&fields={quote(_CELL_FIELDS, safe='(),.')}"
        ),
        headers={"Authorization": f"Bearer {token}"},
    )


def read_ranges(*, spreadsheet_id: str, ranges: list[str], token: str) -> PreparedRequest:
    """Several ranges in one request, which counts as one against the client's quota
    (…/sheets/api/limits, read 19 Dec 2026)."""
    query = "&".join(f"ranges={quote(a1, safe='')}" for a1 in ranges)
    return PreparedRequest(
        method="GET",
        url=f"{SHEETS_BASE}/{quote(spreadsheet_id, safe='')}/values:batchGet?{query}",
        headers={"Authorization": f"Bearer {token}"},
    )


#: Where a save last found our call column, by (spreadsheet, worksheet). Checked against row 1
#: every time it is used, so a client moving their columns costs one more read, not a wrong row.
_CALL_COLUMNS: dict[tuple[str, str], int] = {}


def call_column(spreadsheet_id: str, worksheet: str) -> int | None:
    return _CALL_COLUMNS.get((spreadsheet_id, worksheet))


def remember_call_column(spreadsheet_id: str, worksheet: str, column: int) -> None:
    _CALL_COLUMNS[(spreadsheet_id, worksheet)] = column


def forget_call_columns(spreadsheet_id: str = "", worksheet: str = "") -> None:
    """One sheet's column, or every one when none is named."""
    if spreadsheet_id:
        _CALL_COLUMNS.pop((spreadsheet_id, worksheet), None)
    else:
        _CALL_COLUMNS.clear()


def append_row(
    *, spreadsheet_id: str, worksheet: str, row: list[str], token: str
) -> PreparedRequest:
    return PreparedRequest(
        method="POST",
        url=_url(
            spreadsheet_id,
            a1_sheet(worksheet),
            f":append?valueInputOption={VALUE_INPUT_OPTION}&insertDataOption=INSERT_ROWS",
        ),
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        json_body={"majorDimension": "ROWS", "values": [row]},
    )


def write_cells(
    *, spreadsheet_id: str, cells: list[tuple[str, str]], token: str
) -> PreparedRequest:
    """Write individual cells (`(a1, value)`), leaving every other cell of the row alone."""
    return PreparedRequest(
        method="POST",
        url=f"{SHEETS_BASE}/{quote(spreadsheet_id, safe='')}/values:batchUpdate",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        json_body={
            "valueInputOption": VALUE_INPUT_OPTION,
            "data": [
                {"range": a1, "majorDimension": "ROWS", "values": [[value]]} for a1, value in cells
            ],
        },
    )


def cell(worksheet: str, column: int, row: int) -> str:
    """A1 of one cell; `column` 0-based, `row` 1-based."""
    return f"{a1_sheet(worksheet)}!{column_letter(column)}{row}"


def new_spreadsheet(*, title: str, worksheet: str, token: str) -> PreparedRequest:
    """A spreadsheet in the root of the client's own Drive, holding one tab. `drive.file` is
    enough to make one, and reaches it from then on (…/rest/v4/spreadsheets/create, read 22
    Dec 2026)."""
    return PreparedRequest(
        method="POST",
        url=f"{SHEETS_BASE}?fields=spreadsheetId,spreadsheetUrl",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        json_body={
            "properties": {"title": title},
            "sheets": [{"properties": {"title": worksheet}}],
        },
    )


def _text(value: str, *, bold: bool = False) -> dict[str, object]:
    cell: dict[str, object] = {"userEnteredValue": {"stringValue": value}}
    return cell | ({"userEnteredFormat": {"textFormat": {"bold": True}}} if bold else {})


def _day_and_time(at: datetime) -> tuple[dict[str, object], dict[str, object]]:
    """A day and a time as two cells Google keeps as such, so the owner may sort by them: days
    since 30 December 1899, and a part of one (`sheet_times.DAY_ZERO`). The patterns are those of
    …/sheets/api/guides/formats (read 2 Jan 2027)."""
    wall = at.replace(tzinfo=None) - DAY_ZERO

    def kept(number: float, kind: str, pattern: str) -> dict[str, object]:
        return {
            "userEnteredValue": {"numberValue": number},
            "userEnteredFormat": {"numberFormat": {"type": kind, "pattern": pattern}},
        }

    return (
        kept(float(wall.days), "DATE", "ddd d mmm yyyy"),
        kept(wall.seconds / 86_400, "TIME", "h:mm am/pm"),
    )


def new_sheet_of_times(
    *, title: str, worksheet: str, headings: list[str], times: list[datetime], token: str
) -> PreparedRequest:
    """A spreadsheet in the client's own Drive with these headings and a row for each time, in the
    one request that makes it. In India's language and time zone, so a day its owner types as
    05/01 is read as the fifth of January."""
    rows = [{"values": [_text(heading, bold=True) for heading in headings]}]
    rows += [{"values": list(_day_and_time(at))} for at in times]
    return PreparedRequest(
        method="POST",
        url=f"{SHEETS_BASE}?fields=spreadsheetId,spreadsheetUrl",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        json_body={
            "properties": {"title": title, "locale": "en_IN", "timeZone": "Asia/Kolkata"},
            "sheets": [
                {
                    "properties": {"title": worksheet, "gridProperties": {"frozenRowCount": 1}},
                    "data": [{"startRow": 0, "startColumn": 0, "rowData": rows}],
                }
            ],
        },
    )


def add_rows(
    *, spreadsheet_id: str, sheet_id: int, day: int, time: int, times: list[datetime], token: str
) -> PreparedRequest:
    """New rows with a day and a time in their columns, "after the last row with data in a sheet,
    inserting new rows into the sheet if necessary" (`AppendCellsRequest`, the Sheets v4 discovery
    document, revision 20261216), so no cell that holds anything is written."""
    rows = []
    for at in times:
        values: list[dict[str, object]] = [{} for _ in range(max(day, time) + 1)]
        values[day], values[time] = _day_and_time(at)
        rows.append({"values": values})
    return PreparedRequest(
        method="POST",
        url=f"{SHEETS_BASE}/{quote(spreadsheet_id, safe='')}:batchUpdate",
        headers={"Authorization": f"Bearer {token}", "Content-Type": "application/json"},
        json_body={
            "requests": [
                {
                    "appendCells": {
                        "sheetId": sheet_id,
                        "rows": rows,
                        "fields": "userEnteredValue,userEnteredFormat.numberFormat",
                    }
                }
            ]
        },
    )


def read_tabs(*, spreadsheet_id: str, token: str) -> PreparedRequest:
    return PreparedRequest(
        method="GET",
        url=(
            f"{SHEETS_BASE}/{quote(spreadsheet_id, safe='')}?fields=sheets.properties(title,hidden)"
        ),
        headers={"Authorization": f"Bearer {token}"},
    )


def tabs_of(body: object, *, shown_only: bool = False) -> list[str]:
    """The tab names of a `read_tabs` answer, in the order the file shows them. `shown_only`: not
    the ones its owner hid (`SheetProperties.hidden`, the Sheets v4 discovery document, read 29 Dec
    2026)."""
    held = body.get("sheets") if isinstance(body, dict) else None
    names: list[str] = []
    for sheet in held if isinstance(held, list) else []:
        properties = sheet.get("properties") if isinstance(sheet, dict) else None
        if not isinstance(properties, dict) or (shown_only and properties.get("hidden") is True):
            continue
        title = properties.get("title")
        if isinstance(title, str) and title:
            names.append(title)
    return names


def rows_of(body: object) -> list[list[str]]:
    """The `values` of a ValueRange as strings; anything else is no rows."""
    values = body.get("values") if isinstance(body, dict) else None
    if not isinstance(values, list):
        return []
    return [[str(v) for v in row] if isinstance(row, list) else [] for row in values]


def ranges_of(body: object) -> list[list[list[str]]]:
    """Each range of a `read_ranges` answer, in the order they were asked for."""
    parts = body.get("valueRanges") if isinstance(body, dict) else None
    return [rows_of(part) for part in parts] if isinstance(parts, list) else []


def digits_tail(raw: str, n: int = 10) -> str:
    """The last `n` digits of a phone number as typed in a sheet (`098765 43210`,
    `+91-98765-43210`), so two spellings of one Indian mobile compare equal."""
    digits = ascii_digits(raw)
    return digits[-n:] if len(digits) >= n else ""


def find_row(rows: list[list[str]], *, column: int, phone_e164: str) -> int | None:
    """The 0-based index of the first data row (after the header) whose `column` holds the
    caller's number, or None."""
    found = find_number(rows[1:], column=column, phone_e164=phone_e164)
    return None if found is None else found + 1


def find_number(rows: list[list[str]], *, column: int, phone_e164: str) -> int | None:
    """The 0-based index of the first row whose `column` holds the number, or None."""
    wanted = digits_tail(phone_e164)
    if not wanted:
        return None
    for index, row in enumerate(rows):
        if column < len(row) and digits_tail(row[column]) == wanted:
            return index
    return None


__all__ = [
    "CALL_COLUMN_HEADER",
    "LEGACY_CALL_COLUMN_HEADER",
    "LOOKUP_MAX_ROWS",
    "a1_sheet",
    "add_rows",
    "append_row",
    "call_column",
    "cell",
    "column_letter",
    "digits_tail",
    "find_number",
    "find_row",
    "forget_call_columns",
    "new_sheet_of_times",
    "new_spreadsheet",
    "picker_configured",
    "ranges_of",
    "read_as_kept",
    "read_cells",
    "read_range",
    "read_ranges",
    "read_tabs",
    "read_tabs_and_zone",
    "remember_call_column",
    "rows_of",
    "tabs_of",
    "write_cells",
]
