"""`/v1/appointments` (docs/APPOINTMENTS.md section 5): the page's own calls."""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from apps.api.appointments import settings as own
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from httpx import AsyncClient
from sqlalchemy import text
from tests.appointments_support import RAVI, soon
from tests.lead_columns_test import Tenant, _client, _tenant

BASE = "/v1/appointments"


async def _keeps(role: str = "owner") -> Tenant:
    t = await _tenant(role)
    async with tenant_session(t.tenant_id) as session:
        await own.save(session, tenant_id=t.tenant_id, changes={"shown": True})
    return t


async def _add(http: AsyncClient, t: Tenant, **body: Any) -> dict[str, Any]:
    payload = {"name": "Ravi", "phone": "98765 43210", "starts_at": soon().isoformat(), **body}
    response = await http.post(BASE, json=payload, headers=t.headers)
    assert response.status_code == 201, response.text
    return dict(response.json())


async def test_a_day_from_added_to_arrived() -> None:
    t = await _keeps()
    async with _client() as http:
        made = await _add(http, t, with_whom="Dr Rao")
        assert (made["phone_e164"], made["state"], made["source"]) == (RAVI, "booked", "typed")
        assert made["ends_at"] and made["calendar"] is None
        day = {"day": f"{soon():%Y-%m-%d}"}
        page = (await http.get(BASE, params=day, headers=t.headers)).json()
        assert [one["id"] for one in page["items"]] == [made["id"]]
        assert page["counts"]["not_asked"] == page["counts"]["total"] == 1
        assert page["next"]["id"] == made["id"]
        week = (await http.get(f"{BASE}/days", params={"days": 7}, headers=t.headers)).json()
        assert [one["total"] for one in week["days"]] == [0, 0, 1, 0, 0, 0, 0]
        people = (await http.get(f"{BASE}/people", headers=t.headers)).json()
        assert people["with_whom"] == ["Dr Rao"]

        moved = await http.patch(
            f"{BASE}/{made['id']}",
            json={
                "expected_updated_at": made["updated_at"],
                "starts_at": soon(3).isoformat(),
                "name": "Ravi Kumar",
            },
            headers=t.headers,
        )
        assert moved.status_code == 200, moved.text
        assert (moved.json()["name"], datetime.fromisoformat(moved.json()["starts_at"])) == (
            "Ravi Kumar",
            soon(3),
        )
        stale = await http.patch(
            f"{BASE}/{made['id']}",
            json={"expected_updated_at": made["updated_at"], "name": "Late"},
            headers=t.headers,
        )
        assert stale.status_code == 409

        here = await http.post(
            f"{BASE}/{made['id']}/arrived", json={"arrived": True}, headers=t.headers
        )
        assert here.json()["state"] == "arrived"
        back = await http.post(
            f"{BASE}/{made['id']}/arrived", json={"arrived": False}, headers=t.headers
        )
        assert back.json()["state"] == "booked"
        gone = await http.post(f"{BASE}/{made['id']}/cancel", headers=t.headers)
        assert gone.json()["state"] == "cancelled"
        one = (await http.get(f"{BASE}/{made['id']}", headers=t.headers)).json()
        assert [step["kind"] for step in one["steps"]] == [
            "cancelled",
            "not_arrived",
            "arrived",
            "moved",
            "booked",
        ]
    async with tenant_session(t.tenant_id) as session:
        audited = await session.scalar(
            text(
                "SELECT count(*) FROM audit_log WHERE action LIKE 'appointment.%' "
                "AND tenant_id = :t"
            ),
            {"t": t.tenant_id},
        )
    assert audited == 5


async def test_the_time_they_asked_for_is_taken_with_one_press() -> None:
    t = await _keeps()
    async with _client() as http:
        made = await _add(http, t)
        path = f"{BASE}/{made['id']}/take-wanted-time"
        assert (await http.post(path, headers=t.headers)).status_code == 409
        async with tenant_session(t.tenant_id) as session:
            await session.execute(
                text("UPDATE appointments SET state = 'wants_time', wanted_at = :at"),
                {"at": soon(5)},
            )
        page = (
            await http.get(BASE, params={"day": f"{soon():%Y-%m-%d}"}, headers=t.headers)
        ).json()
        assert page["counts"]["needs_you"] == 1 and page["items"][0]["needs_you"] is True
        for arrived, state in ((True, "arrived"), (False, "wants_time")):
            pressed = await http.post(
                f"{BASE}/{made['id']}/arrived", json={"arrived": arrived}, headers=t.headers
            )
            assert pressed.json()["state"] == state
        taken = await http.post(path, headers=t.headers)
        assert taken.status_code == 200, taken.text
        assert datetime.fromisoformat(taken.json()["starts_at"]) == soon(5)
        assert taken.json()["state"] == "booked" and taken.json()["wanted_at"] is None


async def test_what_is_refused_and_why() -> None:
    t, reader = await _keeps(), await _keeps("staff")
    past = (datetime.now(UTC) - timedelta(hours=1)).isoformat()
    async with _client() as http:
        for body, status in (
            ({"starts_at": past}, 422),
            ({"phone": "12"}, 422),
            ({"starts_at": "2027-01-02T10:00:00"}, 422),
        ):
            payload = {"name": "Ravi", "phone": RAVI, "starts_at": soon().isoformat(), **body}
            answered = await http.post(BASE, json=payload, headers=t.headers)
            assert answered.status_code == status, answered.text
        assert (await http.get(f"{BASE}/{uuid.uuid4()}", headers=t.headers)).status_code == 404
        # Nobody here can place calls, so a call now has nobody to make it.
        made = await _add(http, t)
        ring = await http.post(f"{BASE}/{made['id']}/call-now", headers=t.headers)
        assert ring.status_code == 409
        payload = {"name": "Ravi", "phone": RAVI, "starts_at": soon().isoformat()}
        # Staff add (D-1371); how the calls go is the owner's.
        assert (await http.post(BASE, json=payload, headers=reader.headers)).status_code == 201
        asked = await http.put(
            f"{BASE}/settings", json={"reminder_on": False}, headers=reader.headers
        )
        assert asked.status_code == 403
        # Another account's booking is not found, whatever is asked of it.
        for method, path, body in (
            ("GET", "", None),
            ("POST", "/cancel", None),
            ("POST", "/arrived", {"arrived": True}),
        ):
            answered = await http.request(
                method, f"{BASE}/{made['id']}{path}", json=body, headers=(await _keeps()).headers
            )
            assert answered.status_code == 404


async def test_the_settings_say_what_is_in_force_and_follow_the_console_again() -> None:
    t, platform = await _keeps(), get_settings()
    async with _client() as http:
        first = (await http.get(f"{BASE}/settings", headers=t.headers)).json()
        assert first["reminder_minutes"] == platform.appointment_reminder_minutes
        assert first["own"] == ["shown"] and first["calendars"] == []
        saved = await http.put(
            f"{BASE}/settings",
            json={"reminder_minutes": 45, "late_on": True, "evening_at": "18:00"},
            headers=t.headers,
        )
        assert saved.status_code == 200, saved.text
        now = saved.json()
        assert (now["reminder_minutes"], now["late_on"]) == (45, True)
        assert 45 in now["choices"]["reminder_minutes"], "a value set elsewhere is offered too"
        again = await http.put(
            f"{BASE}/settings", json={"reminder_minutes": None}, headers=t.headers
        )
        assert again.json()["reminder_minutes"] == platform.appointment_reminder_minutes
        bad = await http.put(
            f"{BASE}/settings",
            json={"calendar": {"credential_id": str(uuid.uuid4()), "calendar_id": "primary"}},
            headers=t.headers,
        )
        assert bad.status_code == 404


async def test_a_list_is_read_then_added_once() -> None:
    t = await _keeps()
    pasted = (
        "Name,Phone,Date,Time\n"
        f"Ravi,9876543210,{soon():%d/%m/%Y},4:30 pm\n"
        f"Lakshmi,9876543211,{soon():%d/%m/%Y},5 pm\n"
        f"No number,,{soon():%d/%m/%Y},6 pm\n"
    )
    async with _client() as http:
        read = await http.post(f"{BASE}/list/read", data={"pasted": pasted}, headers=t.headers)
        assert read.status_code == 200, read.text
        found = read.json()
        assert [one["name"] for one in found["rows"]] == ["Ravi", "Lakshmi"]
        assert [one["why"] for one in found["left_out"]] == ["no_phone"]
        file = {"file": ("today.csv", pasted.encode(), "text/csv")}
        same = await http.post(
            f"{BASE}/list/read",
            files=file,
            data={"columns": json.dumps(found["columns"])},
            headers=t.headers,
        )
        assert same.json()["rows"] == found["rows"], same.text
        rows = [{k: v for k, v in one.items() if k != "row"} for one in found["rows"]]
        for want in ((2, 0), (0, 2)):
            added = await http.post(f"{BASE}/list", json={"rows": rows}, headers=t.headers)
            assert added.status_code == 200, added.text
            assert (added.json()["added"], added.json()["already_there"]) == want
        refused = await http.post(
            f"{BASE}/list/read", files={"file": ("a.exe", b"x", "x/y")}, headers=t.headers
        )
        assert refused.status_code == 422


@pytest.mark.parametrize("hours", [30, 50])
async def test_the_call_is_shown_before_it_is_saved(hours: int) -> None:
    t = await _keeps()
    async with _client() as http:
        starts = datetime.now(UTC) + timedelta(hours=hours)
        shown = await http.get(
            f"{BASE}/next-call", params={"starts_at": starts.isoformat()}, headers=t.headers
        )
        assert shown.status_code == 200, shown.text
        # This account has no agent that makes calls.
        assert shown.json() == {
            "kind": None,
            "at": None,
            "by": None,
            "agent_name": None,
            "reason": "no_agent",
        }
        # The first day a date can hold has no day in India: it is answered, with no call.
        gone = await http.get(
            f"{BASE}/next-call", params={"starts_at": "0001-01-01T00:00Z"}, headers=t.headers
        )
        assert (gone.status_code, gone.json()["at"]) == (200, None), gone.text
