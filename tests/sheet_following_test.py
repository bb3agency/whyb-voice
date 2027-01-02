"""A booking made on a call and then changed in our app, in the client's own Google Sheet (D-1441,
`actions/sheet_booking.follow`, `workers/booking_sheets.follow_booking_in_sheet`).

FAILS IF: a cancelled visit's time is never offered again, or a moved visit's new time is given to
somebody else; anything but this booking's own name and number is emptied or written over; or doing
it again changes more.
"""

from __future__ import annotations

from datetime import datetime, timedelta
from typing import Any
from uuid import UUID

import httpx
import pytest
from apps.api.actions import execution
from apps.api.appointments import service
from apps.api.appointments.sheet_row import SHEET_JOB
from apps.api.campaigns.job_ref import Job
from apps.api.crm.attention import broken_actions
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.workers.booking_sheets import follow_booking_in_sheet
from arq import Retry
from sqlalchemy import text
from tests.appointments_support import soon
from tests.job_integrations_test import _campaign, _change
from tests.sheet_booking_test import RAVI, UMA, Desk, _desk, sheet
from tests.sheet_times_support import Google, booking_tools

pytestmark = pytest.mark.rls
__all__ = ["sheet"]

DESK = service.Actor("system")
AT, THREE = soon(), soon(clock="15:00")


async def _only(desk: Desk) -> service.Row:
    async with tenant_session(desk.tenant) as session:
        found = await session.scalar(text("SELECT id FROM appointments ORDER BY created_at, id"))
        return await service.get(session, UUID(str(found)))


async def _booked(desk: Desk, at: datetime = AT, name: str = "Uma", **how: Any) -> service.Row:
    assert (await desk.books(at, name, **how)).status == "booked"
    return await _only(desk)


async def _cancel(desk: Desk, row: service.Row) -> None:
    async with tenant_session(desk.tenant) as session:
        held = await service.get(session, row.id, lock=True)
        await service.cancel(session, held, tenant_id=desk.tenant, by=DESK)


async def _move(desk: Desk, row: service.Row, to: datetime, **also: Any) -> None:
    async with tenant_session(desk.tenant) as session:
        held = await service.get(session, row.id, lock=True)
        ends = to + (held.ends_at - held.starts_at)
        await service.move(
            session, held, starts_at=to, ends_at=ends, tenant_id=desk.tenant, by=DESK, also=also
        )


async def _queued(desk: Desk) -> list[dict[str, Any]]:
    """What the outbox holds for the worker, oldest first, each once."""
    async with tenant_session(desk.tenant) as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages WHERE job = :job "
                "AND payload->>'tenant_id' = :tenant ORDER BY id"
            ),
            {"job": SHEET_JOB, "tenant": str(desk.tenant)},
        )
        return [dict(one) for one in rows.scalars()]


async def _follow(desk: Desk) -> list[str]:
    """Every change made so far, each followed twice, as an outbox may."""
    done = []
    for payload in await _queued(desk):
        done.append(await follow_booking_in_sheet({"job_try": 1}, payload))
        before = [list(row) for row in _rows]
        again = await follow_booking_in_sheet({"job_try": 2}, payload)
        assert again == done[-1] and [list(row) for row in _rows] == before
    return done


_rows: list[list[Any]] = []


@pytest.fixture(autouse=True)
def _looked_at(sheet: Google) -> None:
    global _rows
    _rows = sheet.rows


def _people(sheet: Google) -> list[tuple[Any, Any]]:
    return list(zip(sheet.column("Visitor"), sheet.column("Mobile"), strict=True))


NOBODY = (None, None)
LAKSHMI = ("Lakshmi", "98480 12345")


async def test_a_cancelled_visits_time_is_offered_again(sheet: Google) -> None:
    desk = await _desk()
    row = await _booked(desk)
    await _cancel(desk, row)
    # Nothing is asked of Google while somebody waits for the page.
    assert sheet.rows[4][3:5] == ["Uma", UMA]
    assert await _follow(desk) == ["in_step"]
    assert _people(sheet) == [NOBODY, LAKSHMI, NOBODY, NOBODY]
    # The two cells and nothing else: the row, its time and the remark beside it stay.
    assert sheet.rows[4][1].shown == "4:30 PM" and sheet.rows[4][5] == "ring first"
    assert (await desk.books(AT, "Ravi", caller=RAVI)).status == "booked"


@pytest.mark.parametrize(
    "theirs",
    [["Ravi", RAVI], ["Uma", RAVI], ["Ravi", UMA], ["Uma", None], [None, None]],
    ids=["another", "number_changed", "name_changed", "number_gone", "emptied"],
)
async def test_a_row_the_owner_changed_is_left(sheet: Google, theirs: list[Any]) -> None:
    desk = await _desk()
    row = await _booked(desk)
    sheet.rows[4][3:5] = theirs
    writes = len(sheet.writes)
    await _cancel(desk, row)
    assert await _follow(desk) == ["in_step"]
    assert sheet.rows[4][3:5] == theirs and len(sheet.writes) == writes


async def test_a_row_that_is_gone_is_no_error(sheet: Google) -> None:
    desk = await _desk()
    row = await _booked(desk)
    del sheet.rows[4]
    await _cancel(desk, row)
    assert await _follow(desk) == ["in_step"]
    assert _people(sheet) == [NOBODY, LAKSHMI, NOBODY]


async def test_a_moved_visit_gives_up_one_time_and_takes_the_other(sheet: Google) -> None:
    desk = await _desk()
    await _move(desk, await _booked(desk), THREE)
    assert await _follow(desk) == ["in_step"]
    assert _people(sheet) == [NOBODY, LAKSHMI, ("Uma", UMA), NOBODY]
    assert (await desk.books(THREE, "Ravi", caller=RAVI)).status == "slot_taken"


@pytest.mark.parametrize("to", [soon(clock="17:00"), soon(clock="11:30")], ids=["none", "taken"])
async def test_a_time_the_sheet_cannot_give_leaves_it_alone(sheet: Google, to: datetime) -> None:
    desk = await _desk()
    await _move(desk, await _booked(desk), to)
    assert await _follow(desk) == ["in_step"]
    assert _people(sheet) == [NOBODY, LAKSHMI, NOBODY, NOBODY]


async def test_changes_told_late_leave_the_sheet_as_the_booking_stands(sheet: Google) -> None:
    desk = await _desk()
    row = await _booked(desk)
    await _move(desk, row, THREE)
    await _move(desk, row, soon(clock="10:00"))
    first, second = await _queued(desk)
    for payload in (second, first, second):
        assert await follow_booking_in_sheet({"job_try": 1}, payload) == "in_step"
        assert _people(sheet)[0] == ("Uma", UMA) and _people(sheet)[2] == NOBODY
    assert _people(sheet) == [("Uma", UMA), LAKSHMI, NOBODY, NOBODY]


async def test_a_cancelled_visit_brought_back_takes_its_time_again(sheet: Google) -> None:
    desk = await _desk()
    row = await _booked(desk)
    await _cancel(desk, row)
    await _follow(desk)
    await _move(desk, row, AT)
    assert await _follow(desk) == ["in_step", "in_step"]
    assert _people(sheet) == [NOBODY, LAKSHMI, NOBODY, ("Uma", UMA)]


async def test_one_child_is_cancelled_and_the_other_still_comes(sheet: Google) -> None:
    """One number, two visits at one time."""
    sheet.rows.append([*sheet.rows[4][:3], None, None, None])
    desk = await _desk()
    row = await _booked(desk)
    assert (await desk.books(AT, "Kiran")).status == "booked"
    await _cancel(desk, row)
    assert await _follow(desk) == ["in_step"]
    assert _people(sheet)[3:] == [NOBODY, ("Kiran", UMA)]


async def test_booked_again_before_we_were_told_it_stays(sheet: Google) -> None:
    """FAILS IF: following the first booking empties the row the second one holds."""
    desk = await _desk()
    row = await _booked(desk)
    await _cancel(desk, row)
    assert (await desk.books(AT)).status == "booked"
    assert await _follow(desk) == ["in_step"]
    assert _people(sheet)[3] == ("Uma", UMA)


async def test_a_name_and_number_put_right_here_are_still_found(sheet: Google) -> None:
    """The sheet has them as the caller was first understood, and the number they rang from."""
    desk = await _desk()
    row = await _booked(desk, name="Oma")
    async with tenant_session(desk.tenant) as session:
        call = uuid7()
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "from_e164) VALUES (:id, :tenant, :agent, :ref, 'inbound', 'completed', :phone)"
            ),
            {
                "id": call,
                "tenant": desk.tenant,
                "agent": desk.agent,
                "ref": f"ref-{call}",
                "phone": UMA,
            },
        )
        await session.execute(
            text("UPDATE appointments SET source_call_id = :call"), {"call": call}
        )
    await _move(desk, row, THREE, name="Uma", phone_e164=RAVI)
    assert await _follow(desk) == ["in_step"]
    assert _people(sheet) == [NOBODY, LAKSHMI, ("Uma", RAVI), NOBODY]


@pytest.mark.parametrize("same_time", [False, True])
async def test_a_row_added_above_as_we_empty_ours_costs_nobody_their_place(
    sheet: Google, same_time: bool
) -> None:
    """Google has no "empty only if", so whoever stood where we wrote is put back."""
    above = list(sheet.rows[4] if same_time else sheet.rows[3])
    above[3:5] = ["Ravi", RAVI]
    desk = await _desk()
    row = await _booked(desk)
    sheet.rows[3] = above
    await _cancel(desk, row)
    sheet.before_write = lambda: sheet.rows.insert(1, [*sheet.rows[1][:3], None, None, "new"])
    assert await _follow(desk) == ["in_step"]
    assert _people(sheet) == [NOBODY, NOBODY, LAKSHMI, ("Ravi", RAVI), NOBODY]


async def test_a_campaigns_own_sheet_is_the_one_told(sheet: Google) -> None:
    """The campaign's calls book into another tab than the agent's."""
    desk = await _desk()
    sheet.tabs["Diwali"] = [list(one) for one in sheet.rows]
    async with tenant_session(desk.tenant) as session:
        job: Job = await _campaign(session, desk.tenant, desk.agent)
        tool = desk.tools["book_the_time"]
        account = await session.scalar(text("SELECT id FROM integration_credentials"))
        await _change(session, job, tool, booking_tools(account, worksheet="Diwali")[1])
        call = uuid7()
        await session.execute(
            text(
                "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
                "campaign_id, to_e164) VALUES (:id, :tenant, :agent, :ref, 'outbound', "
                "'completed', :job, :phone)"
            ),
            {
                "id": call,
                "tenant": desk.tenant,
                "agent": desk.agent,
                "ref": f"ref-{call}",
                "job": job.id,
                "phone": UMA,
            },
        )
    row = await _booked(desk)
    async with tenant_session(desk.tenant) as session:
        await session.execute(
            text("UPDATE appointments SET source_call_id = :call"), {"call": call}
        )
    sheet.tabs["Diwali"][4][3:5] = ["Uma", UMA]
    await _cancel(desk, row)
    assert await _follow(desk) == ["in_step"]
    assert sheet.tabs["Diwali"][4][3:5] == [None, None] and sheet.rows[4][3:5] == ["Uma", UMA]


async def test_only_a_time_given_up_or_taken_is_told(sheet: Google) -> None:
    desk = await _desk()
    row = await _booked(desk)
    async with tenant_session(desk.tenant) as session:
        held = await service.get(session, row.id, lock=True)
        held = await service.edit(
            session, held, tenant_id=desk.tenant, by=DESK, sets={"with_whom": "Ravi"}
        )
        await service.said_coming(session, held, tenant_id=desk.tenant, by=DESK)
        typed = service.New("Anu", RAVI, THREE, THREE + timedelta(minutes=30), "typed")
        other, _ = await service.create(session, typed, tenant_id=desk.tenant, by=DESK)
        await service.cancel(session, other, tenant_id=desk.tenant, by=DESK)
    assert await _queued(desk) == []


async def test_another_businesss_booking_is_not_reached(sheet: Google) -> None:
    """RLS: a job that names another business's booking finds none, and asks Google nothing."""
    mine, theirs = await _desk(), await _desk()
    row = await _booked(theirs)
    await _cancel(theirs, row)
    [payload] = await _queued(theirs)
    asked = len(sheet.asked)
    payload["tenant_id"] = str(mine.tenant)
    assert await follow_booking_in_sheet({"job_try": 1}, payload) == "gone"
    assert len(sheet.asked) == asked and sheet.rows[4][3:5] == ["Uma", UMA]


async def test_google_away_is_tried_again_and_then_an_operator_hears(
    sheet: Google, monkeypatch: pytest.MonkeyPatch
) -> None:
    told: list[dict[str, Any]] = []
    monkeypatch.setattr(
        "apps.workers.booking_sheets.alert", lambda *_, **said: told.append(said) or None
    )
    desk = await _desk()
    await _cancel(desk, await _booked(desk))
    [payload] = await _queued(desk)
    sheet.fails = lambda _: httpx.Response(503, json={})
    for attempt in (1, 2):
        with pytest.raises(Retry):
            await follow_booking_in_sheet({"job_try": attempt}, payload)
    assert await follow_booking_in_sheet({"job_try": 3}, payload) == "sheet_error"
    assert len(told) == 1 and UMA not in str(told) and "Uma" not in str(told)
    sheet.fails = lambda _: None
    assert await _follow(desk) == ["in_step"]
    assert _people(sheet)[3] == NOBODY


async def test_a_sheet_we_may_not_write_in_is_told_to_its_owner(sheet: Google) -> None:
    desk = await _desk()
    row = await _booked(desk)
    await _cancel(desk, row)
    sheet.fails = lambda request: httpx.Response(403, json={}) if request.method == "POST" else None
    [payload] = await _queued(desk)
    for _ in range(2):
        assert await follow_booking_in_sheet({"job_try": 1}, payload) == "sheet_read_only"
    async with tenant_session(desk.tenant) as session:
        [item] = (await broken_actions(session)).items
    assert item.rule == "action_spreadsheet"


async def test_a_lost_connection_is_told_as_one_and_changes_nothing(
    sheet: Google, monkeypatch: pytest.MonkeyPatch
) -> None:
    desk = await _desk()
    await _cancel(desk, await _booked(desk))

    async def gone(*_: Any, **__: Any) -> None:
        return None

    monkeypatch.setattr(execution, "_access_token", gone)
    [payload] = await _queued(desk)
    assert await follow_booking_in_sheet({"job_try": 1}, payload) == "auth_failed"
    async with tenant_session(desk.tenant) as session:
        [item] = (await broken_actions(session)).items
    assert item.rule == "connection" and sheet.rows[4][3:5] == ["Uma", UMA]
