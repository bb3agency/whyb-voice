"""A caller who stands below the first 5,000 rows of the client's list is still found."""

from __future__ import annotations

import re
from typing import Any
from urllib.parse import unquote

import httpx
import pytest
from apps.api.actions import execution
from apps.api.actions.execution import CallFacts, ExecutionResult
from apps.api.integrations import egress_guard
from apps.workers import client_actions, google_sheets

ROWS = 10_000


def _number(row: int) -> str:
    return f"98{row:08d}"


class _Sheet:
    """A tab of `rows` rows (the first is the headings) that answers A1 ranges as Google does."""

    def __init__(self, rows: int) -> None:
        self.cells = [
            ["Name", "Mobile", "Plan"],
            *([f"Person {n}", _number(n), "Gold"] for n in range(2, rows + 1)),
        ]
        self.asked: list[str] = []

    def __call__(self, request: httpx.Request) -> httpx.Response:
        a1 = unquote(request.url.path.rsplit("/", 1)[1])
        self.asked.append(a1)
        parts = re.fullmatch(r"'List'!([A-Z]+)(\d+):([A-Z]+)(\d*)", a1)
        assert parts is not None, a1
        left, top, right, bottom = parts.groups()
        if int(top) > len(self.cells):
            return httpx.Response(400, json={"error": {"message": "exceeds grid limits"}})
        picked = self.cells[int(top) - 1 : int(bottom) if bottom else None]
        if left == right:
            picked = [[row["ABC".index(left)]] for row in picked]
        return httpx.Response(200, json={"values": picked})


@pytest.fixture(autouse=True)
def _public_dns(monkeypatch: pytest.MonkeyPatch) -> None:
    async def _public(host: str, port: int) -> tuple[str, ...]:
        return ("142.250.183.10",)

    monkeypatch.setattr(egress_guard, "resolve_addresses", _public)


async def _look(sheet: Any, caller: str) -> ExecutionResult:
    async with httpx.AsyncClient(transport=httpx.MockTransport(sheet)) as client:
        return await execution._sheet_lookup(
            spreadsheet_id="a" * 44,
            worksheet="List",
            match_header="Mobile",
            return_headers=["Name", "Plan"],
            token="t",
            client=client,
            call=CallFacts(call_ref="pc-1", caller_e164=f"+91{caller}"),
        )


async def test_a_caller_far_down_a_long_list_is_found() -> None:
    """FAILS IF: the customer on row 9,000 is greeted as somebody the business does not know."""
    sheet = _Sheet(ROWS)
    result = await _look(sheet, _number(9000))
    assert result.payload == {"found": True, "details": {"Name": "Person 9000", "Plan": "Gold"}}


async def test_the_whole_list_is_searched_before_saying_not_found() -> None:
    sheet = _Sheet(ROWS)
    assert (await _look(sheet, "7000000001")).status == "not_found"
    assert sheet.asked == ["'List'!A1:ZZ5000", "'List'!B5001:B"]


async def test_a_short_list_costs_one_read() -> None:
    sheet = _Sheet(200)
    assert (await _look(sheet, "7000000001")).status == "not_found"
    assert len(sheet.asked) == 1


async def test_a_list_that_ends_at_the_first_read_is_not_a_failure() -> None:
    assert (await _look(_Sheet(5000), "7000000001")).status == "not_found"


async def test_a_list_too_long_to_read_says_so(monkeypatch: pytest.MonkeyPatch) -> None:
    sheet = _Sheet(ROWS)

    def _dropped(request: httpx.Request) -> httpx.Response:
        if "B5001" in request.url.path:
            return httpx.Response(200, text="{ not all of it")
        return sheet(request)

    assert (await _look(_dropped, "7000000001")).status == "sheet_too_large"


# --- what Google's refusals mean ------------------------------------------------------------


def _answer(status: int, reason: str = "") -> httpx.Response:
    return httpx.Response(status, json={"error": {"code": status, "errors": [{"reason": reason}]}})


@pytest.mark.parametrize(
    ("answer", "in_call", "delivery", "again"),
    [
        (_answer(429, "rateLimitExceeded"), "sheet_error", "google_rate_limited", True),
        (_answer(403, "userRateLimitExceeded"), "sheet_error", "google_rate_limited", True),
        (_answer(403, "forbidden"), "sheet_not_shared", "sheet_not_shared", False),
        (httpx.Response(403, text="no"), "sheet_not_shared", "sheet_not_shared", False),
        (_answer(404, "notFound"), "sheet_not_shared", "spreadsheet_not_found", False),
        (_answer(400, "badRequest"), "sheet_tab_missing", "worksheet_not_found", False),
        (_answer(503), "sheet_error", "google_unavailable", True),
    ],
)
def test_a_busy_google_is_not_a_file_that_was_not_shared(
    answer: httpx.Response, in_call: str, delivery: str, again: bool
) -> None:
    """FAILS IF: "too many requests" under a 403 gives the row up and tells the owner to choose
    their sheet again, or a renamed tab reads as "could not be updated"."""
    said = execution._sheet_failure(answer)
    assert said.status == in_call
    assert client_actions.failed_in_passing(said.status, said.payload) is again
    row = google_sheets._classify(answer)
    assert (row.reason, row.retryable) == (delivery, again)
