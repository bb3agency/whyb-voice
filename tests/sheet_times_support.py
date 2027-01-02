"""One Google spreadsheet, answering what a booking kept in a sheet asks of it (D-1427)."""

from __future__ import annotations

import json
import re
from collections.abc import Callable
from dataclasses import dataclass
from datetime import date, datetime, time
from typing import Any
from urllib.parse import parse_qs, unquote, urlsplit

import httpx

SHEET = "1AbcdefGhijklmnopQrstuvwxyz0123456789"
HEADS = ["Date", "Time", "Villa", "Visitor", "Mobile", "Remarks"]


@dataclass(frozen=True)
class Kept:
    """A cell Google keeps as a number: a date, a time or a figure, and how it shows it."""

    number: float
    shown: str
    format: str | None


def a_date(day: date, shown: str | None = None) -> Kept:
    return Kept(float((day - date(1899, 12, 30)).days), shown or f"{day:%d %b %Y}", "DATE")


def a_time(at: time, shown: str | None = None) -> Kept:
    return Kept((at.hour * 60 + at.minute) / 1440, shown or f"{at:%I:%M %p}".lstrip("0"), "TIME")


def _column(letters: str) -> int:
    index = 0
    for letter in letters:
        index = index * 26 + ord(letter) - 64
    return index - 1


def raw(cell: Any) -> dict[str, Any]:
    if cell is None:
        return {}
    if isinstance(cell, Kept):
        out: dict[str, Any] = {
            "effectiveValue": {"numberValue": cell.number},
            "formattedValue": cell.shown,
        }
        if cell.format:
            out["effectiveFormat"] = {"numberFormat": {"type": cell.format}}
        return out
    return {"effectiveValue": {"stringValue": cell}, "formattedValue": cell}


class Google:
    """`tabs`: rows of cells, the headings first. `before_write` and `after_write` are what
    somebody else does at that moment; `fails` answers a request in Google's place."""

    def __init__(self, rows: list[list[Any]] | None = None, *, tab: str = "Site visits") -> None:
        self.tabs: dict[str, list[list[Any]]] = {tab: [list(HEADS), *(rows or [])]}
        self.tab = tab
        self.locale = "en_IN"
        self.merges: list[dict[str, int]] = []
        self.before_write: Callable[[], None] | None = None
        self.after_write: Callable[[], None] | None = None
        self.fails: Callable[[httpx.Request], httpx.Response | None] = lambda _: None
        self.writes: list[dict[str, Any]] = []
        self.made: dict[str, Any] | None = None
        self.asked: list[str] = []

    @property
    def rows(self) -> list[list[Any]]:
        return self.tabs[self.tab]

    def column(self, heading: str) -> list[Any]:
        at = self.rows[0].index(heading)
        return [row[at] if at < len(row) else None for row in self.rows[1:]]

    def transport(self) -> httpx.MockTransport:
        return httpx.MockTransport(self)

    def __call__(self, request: httpx.Request) -> httpx.Response:
        self.asked.append(f"{request.method} {unquote(str(request.url))}")
        failed = self.fails(request)
        if failed is not None:
            return failed
        url = urlsplit(str(request.url))
        path, query = unquote(url.path), parse_qs(url.query)
        if request.method == "GET":
            return self._read(path, query)
        body = json.loads(request.content)
        if path.endswith("/values:batchUpdate"):
            return self._write(body)
        if path.endswith(":batchUpdate"):
            return self._add(body)
        self.made = body
        return httpx.Response(200, json={"spreadsheetId": SHEET, "spreadsheetUrl": "https://x"})

    def _read(self, path: str, query: dict[str, list[str]]) -> httpx.Response:
        if "/values/" in path:
            tab, _, cells = path.split("/values/", 1)[1].rpartition("!")
            rows = self.tabs.get(tab.strip("'").replace("''", "'"))
            if rows is None or cells != "1:1":
                return httpx.Response(400, json={"error": {"message": "Unable to parse range"}})
            shown = [raw(cell).get("formattedValue", "") for cell in rows[0]]
            return httpx.Response(200, json={"values": [shown]})
        data = []
        for a1 in query["ranges"]:
            tab, _, cells = a1.rpartition("!")
            rows = self.tabs.get(tab.strip("'").replace("''", "'"))
            if rows is None:
                return httpx.Response(400, json={"error": {"message": "Unable to parse range"}})
            first, last = cells.split(":")
            if first.isdigit():
                start, end = int(first) - 1, int(last)
                block = [{"values": [raw(c) for c in row]} for row in rows[start:end]]
                data.append({"startRow": start, "rowData": block})
            else:
                at = _column(first)
                block = [
                    {"values": [raw(row[at])]} if at < len(row) else {"values": [{}]}
                    for row in rows
                ]
                data.append({"startColumn": at, "rowData": block})
        return httpx.Response(
            200,
            json={
                "properties": {"locale": self.locale, "timeZone": "Asia/Kolkata"},
                "sheets": [{"properties": {"sheetId": 7}, "merges": self.merges, "data": data}],
            },
        )

    def _write(self, body: dict[str, Any]) -> httpx.Response:
        assert body["valueInputOption"] == "RAW"
        if self.before_write is not None:
            hook, self.before_write = self.before_write, None
            hook()
        self.writes.append(body)
        for one in body["data"]:
            tab, _, cell = one["range"].rpartition("!")
            found = re.fullmatch(r"([A-Z]+)(\d+)", cell)
            assert found is not None
            row = self.tabs[tab.strip("'")][int(found[2]) - 1]
            at = _column(found[1])
            row.extend([None] * (at + 1 - len(row)))
            row[at] = one["values"][0][0] or None
        if self.after_write is not None:
            hook, self.after_write = self.after_write, None
            hook()
        return httpx.Response(200, json={})

    def _add(self, body: dict[str, Any]) -> httpx.Response:
        for request in body["requests"]:
            for row in request["appendCells"]["rows"]:
                self.rows.append([_kept(cell) for cell in row["values"]])
        return httpx.Response(200, json={"replies": [{}]})


def _kept(cell: dict[str, Any]) -> Any:
    held = cell.get("userEnteredValue") or {}
    if "numberValue" not in held:
        return held.get("stringValue")
    kind = cell["userEnteredFormat"]["numberFormat"]["type"]
    whole = datetime(1899, 12, 30).toordinal() + int(held["numberValue"])
    if kind == "DATE":
        return a_date(date.fromordinal(whole))
    minutes = round(held["numberValue"] * 1440)
    return a_time(time(minutes // 60, minutes % 60))


def booking_tools(account: Any, **config: Any) -> tuple[dict[str, Any], dict[str, Any]]:
    """The two halves of the booking job as the set-up form saves them, kept in `SHEET`."""
    base = {
        "kind": "calendar",
        "provider": "sheet",
        "trigger": "during_call",
        "pre_call_message": None,
        "credential_id": account,
    }
    sheet = {
        "spreadsheet_id": SHEET,
        "spreadsheet_name": "Villa visit times",
        "worksheet": "Site visits",
        "day_header": "Date",
        "time_header": "Time",
        "name_header": "Visitor",
        "phone_header": "Mobile",
        "start_param": "start",
        **config,
    }

    def ask(name: str, required: bool = True) -> dict[str, Any]:
        return {
            "name": name,
            "source": "ai",
            "type": "string",
            "required": required,
            "description": f"The {name}",
        }

    return (
        {
            **base,
            "name": "find_free_times",
            "description": "Use this to find free times before offering any to the caller.",
            "params": [ask("start"), ask("end")],
            "config": {**sheet, "operation": "check", "end_param": "end"},
        },
        {
            **base,
            "name": "book_the_time",
            "description": "Use this to book once the caller agrees to a free time.",
            "params": [ask("start"), ask("name")],
            "config": {**sheet, "operation": "book", "summary_param": "name"},
        },
    )
