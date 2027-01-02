"""A booking kept in the client's own Google Sheet, on a call (D-1427, `actions/sheet_booking`).

FAILS IF: two callers are given one time, or one caller two for asking twice; anything is written
over a name, a number or the wrong row; a time that is taken, over or not in the sheet is offered or
said to be booked; a sheet that cannot be read sends a caller away or is not told to its owner; or a
name or number out of the sheet reaches the agent or a log.
"""

from __future__ import annotations

import asyncio
import time
from collections.abc import Iterator
from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import execution, service
from apps.api.actions.execution import CallFacts
from apps.api.actions.in_call import TEAM_CONFIRMS_SAY, InCallAnswer, run_in_call_action
from apps.api.appointments import calendar_sync
from apps.api.appointments import settings as own
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.crm.attention import broken_actions, stopped_actions
from apps.api.db.session import tenant_session
from apps.api.integrations import egress_guard
from apps.workers.action_audit import record_action_invocation
from sqlalchemy import text
from tests.action_target_gone_test import _account
from tests.appointments_support import soon
from tests.shared_actions_test import _add, _business
from tests.sheet_times_support import SHEET, Google, a_date, a_time, booking_tools

pytestmark = pytest.mark.rls

UMA, RAVI = "+919876500001", "+919876500002"


@pytest.fixture
def sheet(monkeypatch: pytest.MonkeyPatch) -> Iterator[Google]:
    """Tomorrow but one at 10, 11:30 (taken), 3 and 4:30, as Google keeps a date and a time."""
    day = soon().date()

    def at(clock: str, name: str | None = None, phone: str | None = None) -> list[Any]:
        hours = datetime.strptime(clock, "%H:%M").time()
        return [a_date(day), a_time(hours), "Villa 4", name, phone, "ring first"]

    google, real = Google([at("10:00"), at("11:30", "Lakshmi", "98480 12345")]), httpx.AsyncClient
    google.rows.extend([at("15:00"), at("16:30")])

    async def _public(host: str, port: int) -> tuple[str, ...]:
        return ("142.250.183.10",)

    async def _log(job: str, payload: dict[str, Any], **_: Any) -> None:
        await record_action_invocation({}, payload)

    monkeypatch.setattr(egress_guard, "resolve_addresses", _public)
    monkeypatch.setattr(execution, "enqueue", _log)
    monkeypatch.setattr(execution, "egress_client", lambda **_: real(transport=google.transport()))
    execution.reset_access_cache()
    yield google


class Desk:
    """One business whose agent books into the sheet."""

    def __init__(self, tenant: UUID, agent: UUID, tools: dict[str, UUID]) -> None:
        self.tenant, self.agent, self.tools = tenant, agent, tools
        self.calls = 0

    async def asks(
        self, tool: str, caller: str | None = UMA, *, call: str | None = None, **args: Any
    ) -> InCallAnswer:
        self.calls += 1
        return await run_in_call_action(
            tenant_id=self.tenant,
            agent_id=self.agent,
            name=tool,
            args=args,
            call=CallFacts(
                call_ref=call or f"pc-{self.tenant}-{self.calls}",
                caller_e164=caller,
                direction="inbound",
            ),
            job=None,
        )

    async def books(self, at: datetime, name: str = "Uma", **how: Any) -> InCallAnswer:
        return await self.asks("book_the_time", start=f"{at:%Y-%m-%dT%H:%M}", name=name, **how)

    async def checks(self, start: datetime, end: datetime, **how: Any) -> InCallAnswer:
        args = {"start": f"{start:%Y-%m-%dT%H:%M}", "end": f"{end:%Y-%m-%dT%H:%M}"}
        return await self.asks("find_free_times", **args, **how)

    async def appointments(self) -> list[Any]:
        async with tenant_session(self.tenant) as session:
            rows = await session.execute(
                text(
                    "SELECT name, phone_e164, starts_at, ends_at, source, credential_id "
                    "FROM appointments ORDER BY starts_at, created_at"
                )
            )
            return list(rows.all())


async def _desk(**config: Any) -> Desk:
    tenant, _, _, (agent,) = await _business("Varsha")
    account = await _account(tenant, "google_sheets")
    async with tenant_session(tenant) as session:
        tools = {
            values["name"]: (await _add(session, tenant, agent, values)).id
            for values in booking_tools(account, **config)
        }
    return Desk(tenant, agent, tools)


async def test_only_times_free_in_the_sheet_now_are_offered(sheet: Google) -> None:
    desk = await _desk()
    day = soon(clock="00:00")
    found = await desk.checks(day, day + timedelta(days=1))
    assert [one["start"][11:16] for one in found.data["free_slots"]] == ["10:00", "15:00", "16:30"]
    sheet.rows[1][3] = "Ravi"
    again = await desk.checks(day, day + timedelta(days=1))
    assert [one["start"][11:16] for one in again.data["free_slots"]] == ["15:00", "16:30"]
    # Another day has none: the nearest are offered instead of a question with no answer.
    none = await desk.checks(soon(5, "09:00"), soon(5, "18:00"))
    assert none.data["free_slots"] == [] and "other_times" in none.say
    assert [one["start"][11:16] for one in none.data["other_times"]] == ["15:00", "16:30"]


async def test_a_booking_is_written_in_the_sheet_and_kept_here(sheet: Google) -> None:
    desk = await _desk(duration_min=45)
    answer = await desk.books(soon())
    assert answer.status == "booked"
    assert sheet.rows[4][3:] == ["Uma", UMA, "ring first"]
    # Nothing else in the sheet was touched.
    assert [len(write["data"]) for write in sheet.writes] == [2]
    [kept] = await desk.appointments()
    assert (kept.name, kept.phone_e164, kept.starts_at, kept.source) == ("Uma", UMA, soon(), "call")
    assert kept.ends_at - kept.starts_at == timedelta(minutes=45) and kept.credential_id is None


@pytest.mark.parametrize("language", ["te-IN", "hi-IN", "en-IN"])
async def test_the_times_are_said_in_the_language_of_the_call(sheet: Google, language: str) -> None:
    desk = await _desk()
    async with tenant_session(desk.tenant) as session:
        await session.execute(text("UPDATE agents SET language_primary = :tag"), {"tag": language})
    day = soon(clock="00:00")
    found = await desk.checks(day, day + timedelta(days=1))
    assert found.data["free_slots"][2]["say"] == execution.spoken_time(soon(), language)
    assert (await desk.books(soon())).say == execution.spoken_time(soon(), language)


async def test_asking_again_on_the_call_is_the_same_booking(sheet: Google) -> None:
    """FAILS IF: one caller takes both places at one time by being asked twice."""
    sheet.rows.append(list(sheet.rows[4]))
    desk = await _desk()
    first = await desk.books(soon(), call="pc-1")
    again = await desk.books(soon(), "uma devi", call="pc-1")
    assert first.status == again.status == "booked"
    assert sheet.column("Visitor")[3:] == ["Uma", None] and len(await desk.appointments()) == 1


async def test_two_rows_at_one_time_are_two_places(sheet: Google) -> None:
    sheet.rows.append(list(sheet.rows[4]))
    desk = await _desk()
    assert (await desk.books(soon(), caller=UMA)).status == "booked"
    # A mother's other child under her number, and then nobody else.
    assert (await desk.books(soon(), "Kiran", caller=UMA)).status == "booked"
    assert (await desk.books(soon(), "Ravi", caller=RAVI)).status == "slot_taken"
    assert sheet.column("Visitor")[3:] == ["Uma", "Kiran"]


async def test_two_callers_at_the_same_moment_are_not_given_one_time(sheet: Google) -> None:
    desk = await _desk()
    answers = await asyncio.gather(
        desk.books(soon(), "Uma", caller=UMA), desk.books(soon(), "Ravi", caller=RAVI)
    )
    statuses = sorted(one.status for one in answers)
    assert statuses in (["booked", "slot_taken"], ["booked", "calendar_busy"])
    assert len(sheet.writes) == 1 and len(await desk.appointments()) == 1


async def test_a_time_just_taken_is_answered_with_the_others(sheet: Google) -> None:
    """Somebody at the desk types a name between our look and our write."""
    desk = await _desk()
    rows = sheet.rows
    asked = 0

    def taken(request: httpx.Request) -> None:
        nonlocal asked
        if "5:5" in str(request.url.params.get_list("ranges")):
            asked += 1
            rows[4][3] = "Lakshmi"

    sheet.fails = taken  # type: ignore[assignment]
    answer = await desk.books(soon())
    assert asked and answer.status == "slot_taken" and sheet.writes == []
    assert [one["start"][11:16] for one in answer.data["free_slots"]] == ["10:00", "15:00"]
    assert "free_slots" in answer.say and "Do NOT say it is booked" in answer.say
    assert await desk.appointments() == []


async def test_a_row_added_above_as_we_write_leaves_nobody_in_the_wrong_place(
    sheet: Google,
) -> None:
    """FAILS IF: the caller's name stays beside another time, or the booking is lost for it."""
    desk = await _desk()
    sheet.before_write = lambda: sheet.rows.insert(1, [*sheet.rows[1][:3], None, None, "new"])
    answer = await desk.books(soon())
    assert answer.status == "booked"
    booked = [row for row in sheet.rows[1:] if row[3] == "Uma"]
    assert len(booked) == 1 and booked[0][1].shown == "4:30 PM"
    assert [row[3] for row in sheet.rows[1:]].count("Lakshmi") == 1


async def test_a_name_typed_over_ours_is_not_called_booked(sheet: Google) -> None:
    desk = await _desk()

    def over() -> None:
        sheet.rows[4][3:5] = ["Lakshmi", "98480 12345"]

    sheet.after_write = over
    assert (await desk.books(soon())).status == "slot_taken"
    assert sheet.rows[4][3] == "Lakshmi" and await desk.appointments() == []


async def test_a_column_moved_is_found_by_its_heading(sheet: Google) -> None:
    desk = await _desk()
    for row in sheet.rows:
        row.insert(0, row.pop(3))
    assert sheet.rows[0][0] == "Visitor"
    assert (await desk.books(soon())).status == "booked"
    assert sheet.rows[4][0] == "Uma" and sheet.rows[4][3] == "Villa 4"


async def test_a_day_merged_over_its_times_is_booked_into(sheet: Google) -> None:
    for row in sheet.rows[2:]:
        row[0] = None
    sheet.merges = [
        {"startRowIndex": 1, "endRowIndex": 5, "startColumnIndex": 0, "endColumnIndex": 1}
    ]
    desk = await _desk()
    assert (await desk.books(soon())).status == "booked"
    assert sheet.rows[4][3] == "Uma"


async def test_a_time_far_ahead_is_not_offered_yet(sheet: Google) -> None:
    """A date typed with the wrong year stands a year away."""
    desk = await _desk()
    far = soon(get_settings().sheet_times_days_ahead + 30)
    sheet.rows.append([a_date(far.date()), a_time(far.time())])
    assert (await desk.books(far)).status == "no_such_time"


async def test_a_name_is_never_a_formula_and_a_number_stays_one(sheet: Google) -> None:
    desk = await _desk()
    answer = await desk.books(soon(), '=IMPORTXML("https://x.example";"//a") Uma')
    assert answer.status == "booked"
    assert sheet.rows[4][3].startswith("IMPORTXML") and sheet.rows[4][4] == UMA


async def test_a_booking_never_leaves_the_name_empty(sheet: Google) -> None:
    """A row with no name in it is free, and would be given to the next caller."""
    desk = await _desk()
    assert (await desk.books(soon(), "  ")).status == "booked"
    assert sheet.rows[4][3] == UMA
    nobody = await desk.books(soon(clock="15:00"), "", caller=None)
    assert nobody.status == "no_name" and "Ask the caller their name" in nobody.say


async def test_a_time_that_is_not_in_the_sheet_is_not_booked(sheet: Google) -> None:
    desk = await _desk()
    answer = await desk.books(soon(clock="17:00"))
    assert answer.status == "no_such_time" and sheet.writes == []
    assert [one["start"][11:16] for one in answer.data["free_slots"]] == ["10:00", "15:00", "16:30"]
    past = await desk.books(soon(-1))
    assert past.status == "time_in_past"


async def test_with_no_time_left_the_team_confirms(sheet: Google) -> None:
    desk = await _desk()
    for row in sheet.rows[1:]:
        row[3] = "Somebody"
    day = soon(clock="00:00")
    found = await desk.checks(day, day + timedelta(days=1))
    assert found.status == "checked" and found.say.endswith(TEAM_CONFIRMS_SAY)
    assert (await desk.books(soon())).say.endswith(TEAM_CONFIRMS_SAY)


async def test_no_time_is_offered_on_a_day_callers_are_told_is_closed(
    sheet: Google, monkeypatch: pytest.MonkeyPatch
) -> None:
    desk = await _desk()

    async def shut(session: Any) -> frozenset[Any]:
        return frozenset({soon().date()})

    monkeypatch.setattr(execution, "_closed_on", shut)
    assert (await desk.books(soon())).status == "no_such_time"


@pytest.mark.parametrize(
    ("status", "said"),
    [(404, "sheet_not_shared"), (400, "sheet_tab_missing"), (503, "sheet_error")],
)
async def test_a_sheet_that_cannot_be_read_sends_nobody_away(
    sheet: Google, status: int, said: str
) -> None:
    desk = await _desk()
    sheet.fails = lambda _: httpx.Response(status, json={})
    for answer in (await desk.books(soon()), await desk.checks(soon(), soon(3))):
        assert answer.status == said and answer.say == TEAM_CONFIRMS_SAY


async def test_a_slow_sheet_is_not_called_booked(
    sheet: Google, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("apps.api.actions.in_call.IN_CALL_BUDGET_S", 1.0)
    desk = await _desk()
    real = sheet.transport()

    class Slow(httpx.AsyncBaseTransport):
        async def handle_async_request(self, request: httpx.Request) -> httpx.Response:
            await asyncio.sleep(3)
            return await real.handle_async_request(request)

    client = httpx.AsyncClient
    monkeypatch.setattr(execution, "egress_client", lambda **_: client(transport=Slow()))
    began = time.monotonic()
    answer = await desk.books(soon())
    assert answer.status == "timeout" and answer.say == TEAM_CONFIRMS_SAY
    assert time.monotonic() - began < 2.5 and sheet.writes == []


@pytest.mark.parametrize(
    ("breaks", "rule"),
    [("tab", "action_tab"), ("heading", "action_columns"), ("locked", "action_spreadsheet")],
)
async def test_the_owner_is_told_what_to_mend(sheet: Google, breaks: str, rule: str) -> None:
    desk = await _desk()
    if breaks == "tab":
        sheet.tabs["Visits"] = sheet.tabs.pop("Site visits")
    elif breaks == "heading":
        sheet.rows[0][3] = "Guest"
    else:
        sheet.fails = lambda request: (
            httpx.Response(400, json={}) if request.method == "POST" else None
        )
    for _ in range(2):
        assert (await desk.books(soon())).say == TEAM_CONFIRMS_SAY
    async with tenant_session(desk.tenant) as session:
        [item] = (await broken_actions(session)).items
        assert (desk.tools["book_the_time"], None) in await stopped_actions(session)
    assert item.rule == rule and "Book the time" in item.title
    assert item.href is not None and item.href.startswith("/integrations#setup-")


async def test_nothing_of_anybody_else_reaches_the_agent_or_a_log(
    sheet: Google, caplog: pytest.LogCaptureFixture
) -> None:
    desk = await _desk()
    caplog.set_level("DEBUG")
    day = soon(clock="00:00")
    answers = [
        await desk.checks(day, day + timedelta(days=1)),
        await desk.books(soon(clock="11:30")),
        await desk.books(soon()),
    ]
    told = " ".join(str(one.body()) for one in answers)
    logged = " ".join(str(vars(record)) for record in caplog.records)
    for private in ("Lakshmi", "98480", "9848012345", UMA, "ring first"):
        assert private not in told
        assert private not in logged


async def test_a_sheet_is_never_taken_for_a_google_calendar(sheet: Google) -> None:
    """FAILS IF: the calendar's reads and writes are sent to a Google Sheets connection."""
    desk = await _desk()
    async with tenant_session(desk.tenant) as session:
        assert (await own.resolve(session, tenant_id=desk.tenant)).calendar is None
        assert await calendar_sync.calendars_in_use(session, tenant_id=desk.tenant) == set()


async def test_another_businesss_connection_and_half_a_sheet_are_refused(sheet: Google) -> None:
    theirs, _, _, _ = await _business("Anu")
    account = await _account(theirs, "google_sheets")
    tenant, _, _, _ = await _business("Varsha")
    check, book = booking_tools(account)
    async with tenant_session(tenant) as session:
        with pytest.raises(ProblemError) as refused:
            await service.assert_usable(session, agent_id=None, previous=None, **check)
        assert refused.value.kind == "not_found"
    mine = await _account(tenant, "google_sheets")
    wrong: list[dict[str, Any]] = [
        {"spreadsheet_id": None},
        {"phone_header": None},
        # Written over the day, a caller's name would take the row's time with it.
        {"name_header": "date"},
    ]
    async with tenant_session(tenant) as session:
        for config in wrong:
            values = {**book, "credential_id": mine, "config": {**book["config"], **config}}
            with pytest.raises(ProblemError):
                await service.assert_usable(session, agent_id=None, previous=None, **values)


async def test_a_calendar_bookings_row_names_no_sheet(sheet: Google) -> None:
    """The release before this one refuses a setting it does not know, and must read these rows
    after a roll-back."""
    tenant, _, _, (agent,) = await _business("Varsha")
    account = await _account(tenant, "google_calendar")
    _, book = booking_tools(account)
    config = {"operation": "book", "start_param": "start", "duration_min": 30}
    async with tenant_session(tenant) as session:
        values = {**book, "provider": "google", "config": config}
        tool = await _add(session, tenant, agent, values)
        assert "spreadsheet_id" not in tool.config and tool.config["calendar_id"] == "primary"
    assert SHEET not in str(tool.config)
