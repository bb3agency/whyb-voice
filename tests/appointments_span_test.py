"""`GET /v1/appointments/span`: the days a calendar shows (D-1428)."""

from __future__ import annotations

import json
from datetime import timedelta
from typing import Any

import pytest
from apps.api.appointments import service
from apps.api.db.session import tenant_session
from httpx import AsyncClient
from sqlalchemy import text
from tests.appointments_routes_test import BASE, _add, _keeps
from tests.appointments_support import soon
from tests.lead_columns_test import Tenant, _client

SPAN = f"{BASE}/span"


async def _span(http: AsyncClient, t: Tenant, **params: Any) -> dict[str, Any]:
    first = service.today().isoformat()
    answer = await http.get(SPAN, params={"from": first, **params}, headers=t.headers)
    assert answer.status_code == 200, answer.text
    return dict(answer.json())


async def _hours(t: Tenant, hours: dict[str, Any]) -> None:
    async with tenant_session(t.tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO business_profiles (id, tenant_id, hours) "
                "VALUES (gen_random_uuid(), :t, CAST(:h AS jsonb)) "
                "ON CONFLICT (tenant_id) DO UPDATE SET hours = EXCLUDED.hours"
            ),
            {"t": t.tenant_id, "h": json.dumps(hours)},
        )


async def test_a_week_holds_its_bookings_on_their_own_days_in_time_order() -> None:
    t = await _keeps()
    async with _client() as http:
        late = await _add(http, t, starts_at=soon(2, "17:00").isoformat(), with_whom="Dr Rao")
        early = await _add(
            http, t, starts_at=soon(2, "10:00").isoformat(), phone="98765 43211", with_whom="Meera"
        )
        # Ten past midnight is still that day in India, and the evening before in UTC.
        night = await _add(http, t, starts_at=soon(4, "00:10").isoformat(), phone="98765 43212")
        await http.post(f"{BASE}/{night['id']}/cancel", headers=t.headers)
        week = await _span(http, t)
        assert [one["id"] for one in week["items"]] == [early["id"], late["id"], night["id"]]
        assert [(d["total"], d["cancelled"]) for d in week["days"]] == [
            (0, 0), (0, 0), (2, 0), (0, 0), (0, 1), (0, 0), (0, 0),
        ]  # fmt: skip
        assert week["with_whom"] == ["Dr Rao", "Meera"]
        one = await _span(http, t, **{"with": "Meera"})
        assert [item["id"] for item in one["items"]] == [early["id"]]
        assert one["days"][2]["total"] == 1
        # Whoever is asked for, everybody can still be chosen.
        assert one["with_whom"] == ["Dr Rao", "Meera"]


async def test_a_crowded_day_says_how_many_it_holds_beyond_those_sent(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(service, "SPAN_LIMIT", 14)
    t = await _keeps()
    async with _client() as http:
        for n in range(3):
            await _add(http, t, phone=f"98765 4322{n}", starts_at=soon(2, f"1{n}:00").isoformat())
        week = await _span(http, t)
    assert week["days"][2]["total"] == 3 and len(week["items"]) == 2


async def test_the_days_say_when_the_business_is_open() -> None:
    t = await _keeps()
    first = service.today()
    names = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"]
    key = [names[(first + timedelta(days=n)).weekday()] for n in range(4)]
    async with _client() as http:
        ours = await _span(http, t)
        assert ours["hours_given"] is False and not any(d["closed"] for d in ours["days"])
        await _hours(
            t,
            {
                key[0]: {
                    "opens": "10:00", "shut_from": "13:00", "opens_again": "17:00",
                    "closes": "21:00",
                },
                key[1]: None,
                key[2]: {"opens": "18:00", "closes": "02:00"},
            },
        )  # fmt: skip
        days = (await _span(http, t))["days"]
    assert days[0]["sittings"] == [
        {"opens": 600, "closes": 780},
        {"opens": 1020, "closes": 1260},
    ]
    assert days[1]["closed"] is True and days[1]["sittings"] == []
    assert days[2]["sittings"] == [{"opens": 1080, "closes": 1440}]
    # Nobody filled this one in, which is not the same as closed.
    assert days[3]["closed"] is False and days[3]["sittings"] == []


async def test_it_is_one_accounts_own_and_bounded() -> None:
    t, other = await _keeps(), await _keeps()
    async with _client() as http:
        await _add(http, t)
        assert (await _span(http, other))["items"] == []
        first = service.today()
        for params in (
            {"from": first.isoformat(), "days": 43},
            {"from": (first + timedelta(days=500)).isoformat()},
            {},
        ):
            refused = await http.get(SPAN, params=params, headers=t.headers)
            assert refused.status_code == 422, refused.text
