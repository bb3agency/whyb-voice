"""What the set-up screen is told of a sheet of times (D-1427, `actions/sheet_times_routes`).

FAILS IF: anybody's name or number is in the answer, a column is matched to the wrong heading, a
row that cannot be read is not named, or one business reads another's sheet.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import date, time
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import routes as action_routes
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from tests.action_target_gone_test import _account
from tests.appointments_support import soon
from tests.shared_actions_test import _business
from tests.sheet_times_support import SHEET, Google, a_date, a_time

pytestmark = pytest.mark.rls


@pytest.fixture
def google(monkeypatch: pytest.MonkeyPatch) -> Google:
    day: date = soon().date()
    sheet, real = Google(), httpx.AsyncClient
    sheet.rows.extend(
        [
            [a_date(day), a_time(time(10, 0)), "Villa 4", "Lakshmi", "98480 12345"],
            [a_date(day), a_time(time(15, 0)), "Villa 4"],
            [a_date(day), a_time(time(15, 0)), "Villa 9"],
            [a_date(day), "evening", "Villa 9", "Ravi", "98480 99999"],
            [a_date(date(2020, 1, 1)), a_time(time(10, 0))],
        ]
    )

    async def token(*_: Any, **__: Any) -> str:
        return "token"

    monkeypatch.setattr(
        action_routes, "egress_client", lambda **_: real(transport=sheet.transport())
    )
    monkeypatch.setattr("apps.api.actions.sheet_times_routes.sheets_token", token)
    return sheet


@pytest.fixture
async def http() -> AsyncIterator[AsyncClient]:
    _, slug, bearer, _ = await _business("Varsha")
    headers = {"Authorization": f"Bearer {bearer}", "X-Org-Slug": slug}
    transport = ASGITransport(app=app)
    async with AsyncClient(transport=transport, base_url="http://api", headers=headers) as client:
        yield client


async def _times(http: AsyncClient, **params: str) -> dict[str, Any]:
    url = f"/v1/integrations/google-sheets/{UUID(int=1)}/spreadsheets/{SHEET}/times"
    answer = await http.get(url, params={"worksheet": "Site visits", **params})
    assert answer.status_code == 200, answer.text
    for private in ("Lakshmi", "Ravi", "98480"):
        assert private not in answer.text
    body: dict[str, Any] = answer.json()
    return body


async def test_the_columns_are_matched_and_the_times_say_only_free_or_taken(
    google: Google, http: AsyncClient
) -> None:
    body = await _times(http)
    assert body["headings"] == ["Date", "Time", "Villa", "Visitor", "Mobile", "Remarks"]
    assert body["columns"] == {"day": "Date", "time": "Time", "name": "Visitor", "phone": "Mobile"}
    taken, free = {"at": "10:00", "free": False}, {"at": "15:00", "free": True}
    assert body["days"] == [{"day": soon().date().isoformat(), "times": [taken, free, free]}]
    assert body["free"] == 2
    assert body["unread"] == [{"row": 5, "holds": "evening"}] and body["unread_rows"] == 1


async def test_a_column_the_owner_chose_is_the_one_used(google: Google, http: AsyncClient) -> None:
    body = await _times(http, name_heading="Remarks")
    assert body["columns"]["name"] == "Remarks" and body["columns"]["phone"] == "Mobile"
    # Two columns for one thing are not read until one is changed.
    clash = await _times(http, name_heading="Mobile")
    assert clash["days"] == [] and clash["free"] == 0
    gone = await _times(http, name_heading="Guest")
    assert gone["columns"]["name"] is None and gone["days"] == []


async def test_a_column_of_names_chosen_for_the_time_shows_nobody(
    google: Google, http: AsyncClient
) -> None:
    body = await _times(http, time_heading="Visitor", name_heading="Remarks")
    assert body["unread_rows"] >= 1 and {one["holds"] for one in body["unread"]} == {""}


async def test_a_tab_with_no_headings_shows_nobody_either(
    google: Google, http: AsyncClient
) -> None:
    google.rows.pop(0)
    body = await _times(http)
    assert body["headings"] == [] and body["days"] == []
    assert set(body["columns"].values()) == {None}


async def test_headings_in_telugu_and_hindi_are_matched(google: Google, http: AsyncClient) -> None:
    for heads in (["తేదీ", "సమయం", "పేరు", "ఫోన్"], ["तारीख", "समय", "नाम", "मोबाइल"]):
        google.tabs["Site visits"] = [heads]
        body = await _times(http)
        assert list(body["columns"].values()) == heads


async def test_a_tab_that_is_gone_says_so(google: Google, http: AsyncClient) -> None:
    url = f"/v1/integrations/google-sheets/{UUID(int=1)}/spreadsheets/{SHEET}/times"
    answer = await http.get(url, params={"worksheet": "Visits"})
    assert answer.status_code == 422 and "spreadsheet_not_opened" in answer.text


async def test_one_business_never_reads_anothers_sheet(http: AsyncClient) -> None:
    theirs, _, _, _ = await _business("Anu")
    account = await _account(theirs, "google_sheets")
    url = f"/v1/integrations/google-sheets/{account}/spreadsheets/{SHEET}/times"
    answer = await http.get(url, params={"worksheet": "Site visits"})
    assert answer.status_code == 404
