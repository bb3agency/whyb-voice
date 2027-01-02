"""The owner is told when few free times are left in a sheet an agent books into (D-1427,
`notifications/few_times`, `workers/booking_sheets`).

FAILS IF: it is told again every day or for a cancelled visit, or never again after times were
added; it is told of a sheet no live work books into or one that cannot be read; a channel its owner
switched off is used; or a name or number out of the sheet is in it.
"""

from __future__ import annotations

from collections.abc import AsyncIterator
from datetime import UTC, date, datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import execution
from apps.api.actions import routes as action_routes
from apps.api.core.settings import get_settings
from apps.api.crm import attention
from apps.api.db.session import tenant_session
from apps.api.ingest import form_sheets
from apps.api.integrations import egress_guard
from apps.api.notifications import few_times, preferences
from apps.workers import booking_sheets, push_alerts
from sqlalchemy import text
from tests.action_target_gone_test import _account
from tests.appointments_support import soon
from tests.job_integrations_test import _campaign
from tests.shared_actions_test import _add, _business
from tests.sheet_times_support import SHEET, Google, a_date, booking_tools

pytestmark = pytest.mark.rls


@pytest.fixture
def google(monkeypatch: pytest.MonkeyPatch) -> Google:
    sheet, real = Google(), httpx.AsyncClient

    async def _public(host: str, port: int) -> tuple[str, ...]:
        return ("142.250.183.10",)

    def client(**_: Any) -> httpx.AsyncClient:
        return real(transport=sheet.transport())

    monkeypatch.setattr(egress_guard, "resolve_addresses", _public)
    monkeypatch.setattr(action_routes, "egress_client", client)
    monkeypatch.setattr(form_sheets, "egress_client", client)
    execution.reset_access_cache()
    _times(sheet, 8)
    return sheet


def _times(sheet: Google, count: int, *, first: int = 2) -> None:
    """One free time a day, at 4 in the afternoon."""
    for day in range(first, first + count):
        sheet.rows.append([a_date(soon(day).date()), "4 PM", "Villa 4"])


@pytest.fixture
async def tenant(google: Google) -> AsyncIterator[UUID]:
    """A business with one running campaign whose agent books into the sheet."""
    found, _, _, (agent,) = await _business("Varsha")
    account = await _account(found, "google_sheets")
    async with tenant_session(found) as session:
        for values in booking_tools(account):
            await _add(session, found, agent, values)
        await _campaign(session, found, agent)
        await session.execute(text("UPDATE campaigns SET status = 'running'"))
        await session.execute(
            text(
                "INSERT INTO booking_sheets (id, tenant_id, spreadsheet_id, worksheet) "
                "VALUES (gen_random_uuid(), :t, :s, 'Site visits')"
            ),
            {"t": found, "s": SHEET},
        )
    yield found


async def _look(tenant: UUID) -> list[attention.AttentionItem]:
    """One look at the sheet, and what Needs attention then says of it."""
    async with tenant_session(tenant) as session:
        row_id = await session.scalar(text("SELECT id FROM booking_sheets"))
    await booking_sheets.look_at_booking_sheet(
        {}, {"tenant_id": str(tenant), "sheet_id": str(row_id)}
    )
    async with tenant_session(tenant) as session:
        return (await attention.few_times_left(session)).items


async def _emails(tenant: UUID) -> list[dict[str, Any]]:
    async with tenant_session(tenant) as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :job "
                "AND payload->>'tenant_id' = :t ORDER BY created_at"
            ),
            {"job": few_times.JOB, "t": str(tenant)},
        )
        return list(rows.scalars())


async def test_it_is_told_once_until_times_are_added_again(google: Google, tenant: UUID) -> None:
    low = get_settings().sheet_times_low
    assert await _look(tenant) == [] and await _emails(tenant) == []
    for row in google.rows[1 : 1 + 8 - low]:
        row.extend(["Lakshmi", "98480 12345"])
    [item] = await _look(tenant)
    assert item.title == f"{low} free times left in “Villa visit times”"
    assert item.opens == f"https://docs.google.com/spreadsheets/d/{SHEET}/edit"
    assert "Lakshmi" not in str(item) and "98480" not in str(item)
    # Another day, one more gone: the same warning with the new count, and no second email.
    google.rows[6].extend(["Ravi", "98480 99999"])
    [later] = await _look(tenant)
    assert later.id == item.id and later.title.startswith(f"{low - 1} free times")
    # Two cancel: enough again, and then two take them. That is no news.
    google.rows[1][3:] = []
    google.rows[2][3:] = []
    assert await _look(tenant) == []
    google.rows[1].extend(["Uma", "98480 11111"])
    google.rows[2].extend(["Sita", "98480 22222"])
    [back] = await _look(tenant)
    assert back.id == item.id and len(await _emails(tenant)) == 1
    # The owner adds a week, and it runs low once more.
    _times(google, 7, first=10)
    assert await _look(tenant) == []
    for row in google.rows[9:]:
        row.extend(["Booked", "98480 33333"])
    [again] = await _look(tenant)
    async with tenant_session(tenant) as session:
        since = await session.scalar(text("SELECT low_since FROM booking_sheets"))
    assert since > item.occurred_at and again.occurred_at == since
    assert len(await _emails(tenant)) == 2


async def test_none_left_is_said_so(google: Google, tenant: UUID) -> None:
    del google.rows[1:]
    [item] = await _look(tenant)
    assert item.title == "No free times left in “Villa visit times”"
    _times(google, 1)
    [item] = await _look(tenant)
    assert item.title.startswith("1 free time left")


async def test_only_what_live_work_books_into_is_counted(google: Google, tenant: UUID) -> None:
    del google.rows[2:]
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE campaigns SET status = 'paused'"))
    assert await _look(tenant) == [] and await _emails(tenant) == []
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE campaigns SET status = 'running'"))
    assert len(await _look(tenant)) == 1
    # Its agent stops using the sheet: the tick takes the count away.
    async with tenant_session(tenant) as session:
        await session.execute(text("UPDATE action_tools SET enabled = false"))
    await booking_sheets.booking_sheet_tick({})
    async with tenant_session(tenant) as session:
        assert (await attention.few_times_left(session)).items == []


async def test_a_sheet_that_cannot_be_read_is_not_one_running_low(
    google: Google, tenant: UUID
) -> None:
    del google.rows[2:]
    assert len(await _look(tenant)) == 1
    google.fails = lambda _: httpx.Response(404, json={})
    assert await _look(tenant) == []


async def test_it_reaches_the_queue_the_phone_and_the_email_its_owner_chose(
    google: Google, tenant: UUID, monkeypatch: pytest.MonkeyPatch
) -> None:
    del google.rows[2:]
    await _look(tenant)
    sent: list[Any] = []

    async def send(email: Any, recipients: list[str]) -> int:
        sent.append((email, recipients))
        return len(recipients)

    monkeypatch.setattr(booking_sheets, "send_to_each", send)
    now = datetime.now(UTC)
    async with tenant_session(tenant) as session:
        queue = await attention.attention_queue(session)
        on_phone = await push_alerts.candidates(session, since=now - timedelta(hours=1), now=now)
    assert queue["counts"]["few_times"] == 1
    assert [one["opens"] for one in queue["items"] if one["kind"] == "few_times"] == [
        few_times.sheet_address(SHEET)
    ]
    assert "few_times" in {one.kind for one in on_phone}
    [payload] = await _emails(tenant)
    assert await booking_sheets.notify_few_times_left({}, payload) == "sent"
    [(email, _)] = sent
    assert few_times.sheet_address(SHEET) in email.html and "1 free time left" in email.html
    # Times were added before a later one went, so it does not.
    _times(google, 9, first=10)
    await _look(tenant)
    assert await booking_sheets.notify_few_times_left({}, payload) == "no_longer_low"
    assert preferences.KIND_BY_KEY["few_times"].channels == ("bell", "computer", "phone", "email")


async def test_an_email_switched_off_stays_off(
    google: Google, tenant: UUID, monkeypatch: pytest.MonkeyPatch
) -> None:
    del google.rows[2:]
    await _look(tenant)

    async def off(*_: Any, **__: Any) -> str:
        return "off"

    monkeypatch.setattr(booking_sheets.preferences, "gate", off)
    [payload] = await _emails(tenant)
    assert await booking_sheets.notify_few_times_left({}, payload) == "email_off"


def test_the_days_a_test_sheet_holds_are_days() -> None:
    assert a_date(date(2027, 1, 5)).number == 46392
