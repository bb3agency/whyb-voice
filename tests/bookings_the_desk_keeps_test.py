"""Staff put people down and tick who came; every other power is the owner's (D-1371)."""

from __future__ import annotations

from typing import Any
from uuid import UUID, uuid4

import pytest
from apps.api.copilot.actions import ToolActor, WriteRefusedError
from apps.api.copilot.appointment_actions import APPOINTMENT_CHANGE
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.appointments_routes_test import BASE, _keeps
from tests.appointments_support import RAVI, book, held, soon
from tests.lead_columns_test import _client

pytestmark = [pytest.mark.rls]


async def test_staff_add_one_or_a_list_and_tick_who_came() -> None:
    """FAILS IF: the receptionist, who has the day's list, must fetch the owner to write it in."""
    staff = await _keeps("staff")
    body = {"name": "Ravi", "phone": RAVI, "starts_at": soon().isoformat()}
    async with _client() as http:
        told = (await http.get("/v1/me", headers=staff.headers)).json()["permissions"]
        assert "bookings:desk" in told and "leads:dispatch" not in told
        added = await http.post(BASE, json=body, headers=staff.headers)
        assert added.status_code == 201, added.text
        read = await http.post(
            f"{BASE}/list/read",
            data={"pasted": f"{soon():%d/%m/%Y} 4 pm Asha 9876543211"},
            headers=staff.headers,
        )
        rows = [{k: v for k, v in row.items() if k != "row"} for row in read.json()["rows"]]
        listed = await http.post(f"{BASE}/list", json={"rows": rows}, headers=staff.headers)
        assert listed.json()["added"] == 1
        one = f"{BASE}/{added.json()['id']}/arrived"
        for arrived in (True, False, True):
            ticked = await http.post(one, json={"arrived": arrived}, headers=staff.headers)
            assert (ticked.json()["state"] == "arrived") is arrived
        shown = await http.get(f"{BASE}/{added.json()['id']}", headers=staff.headers)
    # The history says who did it.
    assert {step["by"] for step in shown.json()["steps"]} == {"person"}
    async with tenant_session(staff.tenant_id) as session:
        audited = await session.execute(
            text(
                "SELECT action FROM audit_log WHERE tenant_id = :t AND action LIKE 'appointment.%'"
            ),
            {"t": staff.tenant_id},
        )
        assert set(audited.scalars()) == {
            "appointment.added",
            "appointment.list_added",
            "appointment.arrived",
            "appointment.arrival_taken_back",
        }


@pytest.mark.parametrize(
    ("method", "path", "body"),
    [
        ("PATCH", "", {"expected_updated_at": "2026-12-31T10:00:00Z", "name": "Uma"}),
        ("POST", "/cancel", None),
        ("POST", "/take-wanted-time", None),
        ("POST", "/call-now", None),
        ("POST", "/keep", None),
        ("PUT", "settings", {"reminder_on": False}),
    ],
)
async def test_every_other_power_over_a_booking_stays_the_owners(
    method: str, path: str, body: dict[str, Any] | None
) -> None:
    staff = await _keeps("staff")
    row = await book(staff.tenant_id, soon())
    url = f"{BASE}/settings" if path == "settings" else f"{BASE}/{row.id}{path}"
    async with _client() as http:
        refused = await http.request(method, url, json=body, headers=staff.headers)
    assert refused.status_code == 403
    after = await held(staff.tenant_id, row.id)
    assert (after.state, after.name, after.next_call_at) == ("booked", "Ravi", row.next_call_at)


async def test_pip_does_for_staff_what_their_buttons_do_and_no_more() -> None:
    staff = await _keeps("staff")
    row = await book(staff.tenant_id, soon())
    actor = ToolActor(staff.tenant_id, uuid4(), "staff", False)
    owner = ToolActor(staff.tenant_id, uuid4(), "owner", False)
    move = f"{soon(4):%Y-%m-%dT%H:%M}"
    async with tenant_session(staff.tenant_id) as session:
        for change, at in (("move", move), ("cancel", None)):
            args = {"appointment_id": str(row.id), "change": change, "at": at}
            with pytest.raises(WriteRefusedError):
                await APPOINTMENT_CHANGE.plan(session, actor, args)
            planned = await APPOINTMENT_CHANGE.plan(session, owner, args)
            # A card the owner was shown is no pass for the one who presses it.
            with pytest.raises(WriteRefusedError):
                await APPOINTMENT_CHANGE.execute(session, actor, planned.args)
        ticks = {"appointment_id": str(row.id), "change": "arrived", "at": None}
        user = await session.scalar(text("SELECT user_id FROM memberships LIMIT 1"))
        member = ToolActor(staff.tenant_id, UUID(str(user)), "staff", False)
        plan = await APPOINTMENT_CHANGE.plan(session, member, ticks)
        assert (await APPOINTMENT_CHANGE.execute(session, member, plan.args)).applied
    assert (await held(staff.tenant_id, row.id)).state == "arrived"
