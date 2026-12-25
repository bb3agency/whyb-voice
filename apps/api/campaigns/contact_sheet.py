"""The first sheet of an Excel file as CSV text, for a contact list.

Read in a process of its own (`apps.workers.read_apart`), so it stands apart from the routes:
that process imports this and nothing of the api.
"""

from __future__ import annotations

import csv
import io
from typing import Final

import openpyxl

from apps.api.core.errors import ProblemError
from apps.workers.document_text import open_ooxml

CONTACT_SHEET_MAX_ROWS: Final = 20_000
#: Read across: far past any contact list, and a bound on a sheet with one stray far cell.
CONTACT_SHEET_MAX_COLUMNS: Final = 256
#: The last row an .xlsx can hold.
EXCEL_MAX_ROWS: Final = 1_048_576


def _cell(value: object) -> str:
    """A cell as text. A phone number typed into Excel is often stored as a number
    (9876543210.0); it is written back without the decimal so it reads as the number."""
    if value is None:
        return ""
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def sheet_as_csv(data: bytes) -> tuple[str, int]:
    """The first sheet's rows with anything in them, as CSV text, and how many there are."""
    # A few MB of .xlsx can expand to gigabytes, and openpyxl reads the shared text whole, so
    # what the file says it holds is checked first, as for a knowledge document.
    open_ooxml(data, what="spreadsheet").close()
    book = openpyxl.load_workbook(io.BytesIO(data), read_only=True, data_only=True)
    out = io.StringIO()
    writer = csv.writer(out)
    rows = width = 0
    try:
        sheet = book.worksheets[0] if book.worksheets else None
        if sheet is not None:
            # The size a sheet declares is a note its exporter wrote, sometimes only "A1";
            # read by it, everybody below the first row would be dropped without a word.
            sheet.reset_dimensions()
            for row in sheet.iter_rows(
                max_row=EXCEL_MAX_ROWS, max_col=CONTACT_SHEET_MAX_COLUMNS, values_only=True
            ):
                if row.count(None) == len(row):
                    continue
                cells = [_cell(v) for v in row]
                while cells and not cells[-1]:
                    cells.pop()
                if not cells:
                    continue
                if rows >= CONTACT_SHEET_MAX_ROWS:
                    raise ProblemError(
                        kind="validation",
                        code="contact_sheet_too_long",
                        title="That sheet is too long",
                        detail=f"Keep a list to {CONTACT_SHEET_MAX_ROWS:,} rows; split the rest.",
                    )
                width = width or len(cells)
                writer.writerow(cells + [""] * (width - len(cells)))
                rows += 1
    finally:
        book.close()
    return out.getvalue(), rows


__all__ = [
    "CONTACT_SHEET_MAX_COLUMNS",
    "CONTACT_SHEET_MAX_ROWS",
    "EXCEL_MAX_ROWS",
    "sheet_as_csv",
]
