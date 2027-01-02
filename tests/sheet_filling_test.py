"""A sheet of free times we make for a business, and the days added to it (D-1427,
`actions/sheet_filling`, `workers/booking_sheets`).

FAILS IF: a row the owner has is changed, a day they deleted comes back, a week they typed is
doubled, a sheet that is not ours or that nobody books into is written in, or a new sheet offers a
time that is over, on a closed day or outside the hours asked for.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import execution, sheet_booking, sheet_filling
from apps.api.actions import routes as action_routes
from apps.api.actions.schema import BookingWindow
from apps.api.actions.sheet_times import NEW_SHEET
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.ingest import form_sheets
from apps.api.integrations import egress_guard
from apps.api.main import app
from apps.workers import booking_sheets
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.action_target_gone_test import _account
from tests.job_integrations_test import _campaign, _change
from tests.shared_actions_test import _add, _business
from tests.sheet_times_support import SHEET, Google, a_date, booking_tools
from whyb_shared.calling_window import IST

pytestmark = pytest.mark.rls

EVERY_DAY: dict[str, Any] = {
    day: {"opens": "10:00", "closes": "12:00"}
    for day in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
}
OURS: dict[str, Any] = {
    "worksheet": NEW_SHEET["tab"],
    "day_header": NEW_SHEET["day"],
    "time_header": NEW_SHEET["time"],
    "name_header": NEW_SHEET["name"],
    "phone_header": NEW_SHEET["phone"],
    "hours": EVERY_DAY,
    "duration_min": 60,
}


def _today() -> date:
    return datetime.now(UTC).astimezone(IST).date()


@pytest.fixture
def google(monkeypatch: pytest.MonkeyPatch) -> Google:
    sheet, real = Google(tab=NEW_SHEET["tab"]), httpx.AsyncClient
    sheet.rows[0] = [NEW_SHEET[part] for part in ("day", "time", "name", "phone")]

    async def _public(host: str, port: int) -> tuple[str, ...]:
        return ("142.250.183.10",)

    def client(**_: Any) -> httpx.AsyncClient:
        return real(transport=sheet.transport())

    monkeypatch.setattr(egress_guard, "resolve_addresses", _public)
    monkeypatch.setattr(action_routes, "egress_client", client)
    monkeypatch.setattr(form_sheets, "egress_client", client)
    execution.reset_access_cache()
    return sheet


@pytest.fixture
async def desk(google: Google) -> AsyncIterator[tuple[UUID, UUID]]:
    """A business whose agent books into the sheet we made for it, filled to yesterday."""
    tenant, _, _, (agent,) = await _business("Varsha")
    account = await _account(tenant, "google_sheets")
    async with tenant_session(tenant) as session:
        for values in booking_tools(account, **OURS):
            await _add(session, tenant, agent, values)
        await sheet_filling.keep_made(
            session, tenant_id=tenant, spreadsheet_id=SHEET, filled_to=_today() - timedelta(days=1)
        )
    yield tenant, agent


async def _look(tenant: UUID) -> str:
    """One look at the business's only sheet."""
    async with tenant_session(tenant) as session:
        row_id = await session.scalar(text("SELECT id FROM booking_sheets"))
    return await booking_sheets.look_at_booking_sheet(
        {}, {"tenant_id": str(tenant), "sheet_id": str(row_id)}
    )


async def _filled_to(tenant: UUID, set_to: date | None = None) -> date | None:
    async with tenant_session(tenant) as session:
        if set_to is not None:
            await session.execute(text("UPDATE booking_sheets SET filled_to = :to"), {"to": set_to})
        found: date | None = await session.scalar(text("SELECT filled_to FROM booking_sheets"))
        return found


def _days(google: Google) -> list[str]:
    return list(dict.fromkeys(row[0].shown for row in google.rows[1:]))


def test_the_times_an_opening_makes() -> None:
    monday = date(2027, 1, 4)
    hours = {
        "mon": BookingWindow(opens="10:00", closes="18:00", shut_from="12:00", opens_again="17:00"),
        "tue": BookingWindow(opens="23:00", closes="01:00"),
        "wed": None,
    }
    found = sheet_filling.times_between(
        hours, 45, monday, date(2027, 1, 12), closed={date(2027, 1, 11)}
    )
    said = {day.day: [f"{at:%d %H:%M}" for at in made] for day, made in found}
    assert said[4] == ["04 10:00", "04 10:45", "04 17:00"]
    assert said[5] == ["05 23:00", "05 23:45"]
    # A day it is shut is passed over, and so is one callers are told is closed.
    assert said[6] == [] and said[11] == []
    most = sheet_filling.times_between(
        {day: BookingWindow(opens="00:00", closes="00:00") for day in EVERY_DAY},  # type: ignore[misc]
        5,
        monday,
        monday + timedelta(days=60),
    )
    assert sum(len(made) for _, made in most) <= sheet_filling.MAX_ROWS_AT_ONCE
    assert all(len(made) == 288 for _, made in most)


async def test_a_new_sheet_is_made_with_its_times_in_it(
    google: Google, monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant, slug, bearer, _ = await _business("Varsha")
    account = await _account(tenant, "google_sheets")
    monkeypatch.setattr(action_routes.gsheets, "picker_configured", lambda: True)
    headers = {"Authorization": f"Bearer {bearer}", "X-Org-Slug": slug}
    body = {"title": " Visit times ", "hours": EVERY_DAY, "duration_min": 60}
    url = f"/v1/integrations/google-sheets/{account}/times-sheets"
    async with AsyncClient(
        transport=ASGITransport(app=app), base_url="http://api", headers=headers
    ) as http:
        answer = await http.post(url, json=body)
        no_days = await http.post(url, json={**body, "hours": {"mon": None}})
    assert answer.status_code == 201, answer.text
    assert answer.json()["spreadsheet_id"] == SHEET and answer.json()["worksheet"] == "Times"
    assert answer.json()["columns"]["name"] == "Name"
    assert no_days.status_code == 422 and "booking_hours_required" in no_days.text
    assert google.made is not None
    assert google.made["properties"] == {
        "title": "Visit times",
        "locale": "en_IN",
        "timeZone": "Asia/Kolkata",
    }
    rows = google.made["sheets"][0]["data"][0]["rowData"]
    assert [c["userEnteredValue"]["stringValue"] for c in rows[0]["values"]] == [
        "Day",
        "Time",
        "Name",
        "Phone",
    ]
    days = get_settings().sheet_times_new_days
    # Two an hour apart on each day, less what is over today.
    assert 2 * (days - 1) <= len(rows) - 1 <= 2 * days
    last = rows[-1]["values"]
    until = _today() + timedelta(days=days - 1)
    assert last[0]["userEnteredValue"]["numberValue"] == (until - date(1899, 12, 30)).days
    assert last[1]["userEnteredValue"]["numberValue"] == 11 / 24
    assert await _filled_to(tenant) == until


async def test_new_days_are_added_once_and_what_was_deleted_stays_so(
    google: Google, desk: tuple[UUID, UUID]
) -> None:
    tenant, _ = desk
    days = get_settings().sheet_times_new_days
    added = await _look(tenant)
    assert added.startswith("added=") and len(google.rows) > 2 * (days - 1)
    assert await _filled_to(tenant) == _today() + timedelta(days=days - 1)
    rows = list(google.rows)
    assert await _look(tenant) == "added=0" and google.rows == rows
    # The owner takes the last three days off, and writes a name further up.
    gone = _days(google)[-3:]
    google.rows[:] = [row for row in google.rows if getattr(row[0], "shown", "") not in gone]
    google.rows[3][2:] = ["Lakshmi", "98480 12345"]
    kept = [list(row) for row in google.rows]
    assert await _look(tenant) == "added=0"
    assert google.rows == kept
    # Tomorrow one more day has come, and only that one is added, under the rest.
    await _filled_to(tenant, _today() + timedelta(days=days - 2))
    assert await _look(tenant) == "added=2"
    assert google.rows[:-2] == kept and google.writes == []
    assert _days(google)[-1] == a_date(_today() + timedelta(days=days - 1)).shown


async def test_days_the_owner_typed_are_not_doubled(
    google: Google, desk: tuple[UUID, UUID]
) -> None:
    tenant, _ = desk
    until = _today() + timedelta(days=get_settings().sheet_times_new_days - 1)
    google.rows.append([a_date(until), "5 PM"])
    assert await _look(tenant) == "added=0"
    assert len(google.rows) == 2


async def test_a_sheet_that_is_not_ours_to_fill_is_left_alone(
    google: Google, desk: tuple[UUID, UUID]
) -> None:
    tenant, _ = desk
    before = list(google.rows)
    google.rows[0] = ["Day", "Time", "Guest", "Phone"]
    assert await _look(tenant) == "columns_changed"
    google.rows[0] = before[0]
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE booking_sheets SET made = false"))
    assert await _look(tenant) == "added=0"
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE booking_sheets SET made = true"))
        await session.execute(text("UPDATE action_tools SET enabled = false"))
    assert await _look(tenant) == "not_used"
    assert google.rows == before


async def test_days_wait_for_a_booking_and_a_count_holds_nobody_up(
    google: Google, desk: tuple[UUID, UUID], monkeypatch: pytest.MonkeyPatch
) -> None:
    """FAILS IF: rows are added while a caller is being written in, or a look that only counts
    keeps a caller's booking waiting."""
    tenant, _ = desk
    monkeypatch.setattr(sheet_filling, "_TURN_WAIT_S", 0.0)
    async with tenant_session(tenant) as booking:
        [use] = await sheet_filling.sheets_in_use(booking)
        assert await sheet_booking.turn(booking, use.sheet)
        assert await _look(tenant) == "being_booked" and len(google.rows) == 1
    assert (await _look(tenant)).startswith("added=")
    async with tenant_session(tenant) as booking:
        assert await sheet_booking.turn(booking, use.sheet)
        assert await _look(tenant) == "added=0"


async def test_google_away_changes_nothing(google: Google, desk: tuple[UUID, UUID]) -> None:
    tenant, _ = desk
    google.fails = lambda request: (
        httpx.Response(503, json={}) if request.method == "POST" else None
    )
    assert await _look(tenant) == "google_away"
    assert await _filled_to(tenant) == _today() - timedelta(days=1) and len(google.rows) == 1


async def test_a_tick_asks_for_each_sheet_once_in_its_turn(
    google: Google, desk: tuple[UUID, UUID], monkeypatch: pytest.MonkeyPatch
) -> None:
    tenant, _ = desk
    asked: list[dict[str, Any]] = []

    async def enqueue(job: str, payload: dict[str, Any], **_: Any) -> None:
        if payload["tenant_id"] == str(tenant):
            asked.append(payload)

    monkeypatch.setattr(booking_sheets, "enqueue", enqueue)
    await booking_sheets.booking_sheet_tick({})
    await booking_sheets.booking_sheet_tick({})
    assert len(asked) == 1


async def test_a_campaigns_own_sheet_is_one_its_agent_books_into(
    google: Google, desk: tuple[UUID, UUID]
) -> None:
    """A campaign that keeps its visits in another tab is looked at there too, and is live only
    while it runs."""
    tenant, agent = desk
    async with tenant_session(tenant) as session:
        campaign = await _campaign(session, tenant, agent)
        [(_, book)] = [
            (row.id, row)
            for row in await session.execute(
                text("SELECT id, credential_id FROM action_tools WHERE name = 'book_the_time'")
            )
        ]
        values = booking_tools(book.credential_id, **{**OURS, "worksheet": "Diwali"})[1]
        await _change(session, campaign, book.id, values)
        await session.execute(text("UPDATE campaigns SET status = 'draft'"))
        drafted = {u.sheet.worksheet: u.live for u in await sheet_filling.sheets_in_use(session)}
        await session.execute(text("UPDATE campaigns SET status = 'running'"))
        running = {u.sheet.worksheet: u.live for u in await sheet_filling.sheets_in_use(session)}
    assert drafted == {"Times": False, "Diwali": False}
    assert running == {"Times": False, "Diwali": True}


async def test_one_business_never_sees_anothers_sheets(
    google: Google, desk: tuple[UUID, UUID]
) -> None:
    tenant, _ = desk
    other, _, _, _ = await _business("Anu")
    async with tenant_session(other) as session:
        assert await session.scalar(text("SELECT count(*) FROM booking_sheets")) == 0
        assert not await sheet_filling.made_by_us(
            session, spreadsheet_id=SHEET, worksheet=NEW_SHEET["tab"]
        )
    async with tenant_session(tenant) as session:
        assert await session.scalar(text("SELECT count(*) FROM booking_sheets")) == 1
