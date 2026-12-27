"""A caller who rings before Sankranti hears that the business is closed that day.

The account's one holiday list stopped its outgoing calls, and the agents that answer knew only
the weekly hours (`tenancy/closed_days.py`).
"""

from __future__ import annotations

import uuid
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from apps.api.agents.business_hours import is_after_hours
from apps.api.agents.handoff import on_duty
from apps.api.db.session import tenant_session
from apps.api.tenancy import closed_days
from apps.api.tenancy.business_profile import MAX_FACTS
from sqlalchemy import text
from tests.business_profile_test import _block, _client, _owner, _save, _tenant
from whyb_shared.calling_window import IST

PATH = "/v1/lead-calling"
WEEK: dict[str, Any] = {
    day: {"opens": "09:00", "closes": "18:00"}
    for day in ("mon", "tue", "wed", "thu", "fri", "sat", "sun")
}
SANKRANTI = date(2027, 1, 14)


def _at(day: date, hour: int) -> datetime:
    return datetime(day.year, day.month, day.day, hour, tzinfo=IST).astimezone(UTC)


async def _put(headers: dict[str, str], **body: Any) -> dict[str, Any]:
    async with _client() as http:
        saved = await http.put(PATH, json=body, headers=headers)
        assert saved.status_code == 200, saved.text
        read = await http.get(PATH, headers=headers)
    assert read.json()["tell_callers_closed"] == saved.json()["tell_callers_closed"]
    return dict(saved.json())


async def _facts(tenant_id: uuid.UUID) -> list[tuple[str, str]]:
    async with tenant_session(tenant_id) as session:
        found = await session.scalar(text("SELECT facts FROM business_profiles"))
    return [(fact["label"], fact["value"]) for fact in found or []]


async def test_the_holidays_reach_every_agent_once_the_owner_says_so() -> None:
    tenant_id, agent_id = await _tenant()
    await _save(tenant_id, {"facts": [{"label": "Parking", "value": "Behind the shop"}]})
    owner = await _owner(tenant_id)
    year = datetime.now(IST).year + 1
    days = [f"{year}-01-14", f"{year}-01-15"]

    # A list of days without calls says nothing about the door.
    kept = await _put(owner, holidays=days)
    assert kept["tell_callers_closed"] is False
    assert "Closed on" not in str(await _block(tenant_id, agent_id))

    told = await _put(owner, holidays=days, tell_callers_closed=True)
    assert told["tell_callers_closed"] is True
    said = closed_days.words([date.fromisoformat(d) for d in days], today=date(year, 1, 1))
    assert said is not None and said.count(",") == 1 and f"14 Jan {year}" in said
    assert f"Closed on: {said}" in str(await _block(tenant_id, agent_id))
    assert await _facts(tenant_id) == [("Parking", "Behind the shop"), ("Closed on", said)]

    # A save that does not speak of it (an older page, Pip) follows the list and keeps the choice.
    fewer = await _put(owner, holidays=days[:1])
    assert fewer["tell_callers_closed"] is True
    assert f"15 Jan {year}" not in str(await _block(tenant_id, agent_id))

    assert (await _put(owner, holidays=days, tell_callers_closed=False))["holidays"] == days
    assert await _facts(tenant_id) == [("Parking", "Behind the shop")]
    assert "Closed on" not in str(await _block(tenant_id, agent_id))


async def test_nobody_is_put_through_on_a_day_the_business_is_shut() -> None:
    tenant_id, agent_id = await _tenant(profile=True)
    owner = await _owner(tenant_id)
    async with tenant_session(tenant_id) as session:
        contact = await session.scalar(
            text("SELECT id FROM business_contacts ORDER BY position LIMIT 1")
        )
        await session.execute(
            text(
                "INSERT INTO agent_handoff_members (id, tenant_id, agent_id, contact_id, position, "
                "label, phone_e164, active, created_at, updated_at) SELECT :id, :t, :a, c.id, 0, "
                "c.label, c.phone_e164, true, now(), now() FROM business_contacts c WHERE c.id = :c"
            ),
            {"id": uuid.uuid4(), "t": tenant_id, "a": agent_id, "c": contact},
        )
    holiday = (datetime.now(IST) + timedelta(days=40)).date()
    await _put(owner, holidays=[holiday.isoformat()], tell_callers_closed=True)

    async def reason(day: date) -> str | None:
        async with tenant_session(tenant_id) as session:
            duty = await on_duty(
                session, agent_id=agent_id, enabled=True, agent_hours=WEEK, at=_at(day, 11)
            )
        return duty.reason

    assert await reason(holiday) == "outside_hours"
    assert await reason(holiday + timedelta(days=1)) is None
    await _put(owner, holidays=[holiday.isoformat()], tell_callers_closed=False)
    assert await reason(holiday) is None


@pytest.mark.parametrize(
    ("at", "after_hours"),
    [
        (_at(SANKRANTI, 11), True),
        (_at(SANKRANTI - timedelta(days=1), 11), False),
        (_at(SANKRANTI + timedelta(days=1), 11), False),
        (_at(SANKRANTI + timedelta(days=7), 11), False),
    ],
)
def test_only_that_day_is_closed(at: datetime, after_hours: bool) -> None:
    hours = closed_days.hours_in_force(WEEK, {SANKRANTI}, at=at)
    assert is_after_hours(hours, at) is after_hours


def test_a_late_bar_shut_on_the_holiday_does_not_run_past_midnight_into_the_next_day() -> None:
    late = {"thu": {"opens": "18:00", "closes": "02:00"}, "fri": None}
    after = _at(SANKRANTI + timedelta(days=1), 1)
    assert is_after_hours(late, after) is False
    assert is_after_hours(closed_days.hours_in_force(late, {SANKRANTI}, at=after), after) is True
    assert closed_days.hours_in_force(None, {SANKRANTI}, at=after) is None


def test_days_gone_by_are_not_said() -> None:
    assert closed_days.words([SANKRANTI], today=SANKRANTI) == "Thu 14 Jan 2027"
    assert closed_days.words([SANKRANTI], today=SANKRANTI + timedelta(days=1)) is None


async def test_a_full_list_of_facts_is_said_and_nothing_is_saved() -> None:
    tenant_id, _ = await _tenant()
    facts = [{"label": f"Fact {n}", "value": "Yes"} for n in range(MAX_FACTS)]
    await _save(tenant_id, {"facts": facts})
    owner = await _owner(tenant_id)
    body = {"holidays": [f"{datetime.now(IST).year + 1}-01-14"], "tell_callers_closed": True}
    async with _client() as http:
        refused = await http.put(PATH, json=body, headers=owner)
        read = await http.get(PATH, headers=owner)
    assert refused.json()["type"].endswith("/business_facts_full")
    assert read.json()["holidays"] == []
