"""A business that opens twice a day (10 to 1, then 5 to 9), as clinics and shops here do.

One day is stored as it always was, first opening to last closing, with the gap beside it, so
every day saved before this reads as it did. Each reader of the hours is asked about the gap:
the agents' facts, the after-hours count, the person a caller is put through to, a booking, the
first run, Pip, and the hours calls are placed in, which run through it on purpose.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, time, timedelta
from typing import Any

import httpx
import pytest
from apps.api.actions import execution
from apps.api.actions.execution import (
    CallFacts,
    booking_hours_text,
    inside_the_sittings,
    within_booking_hours,
)
from apps.api.actions.schema import CalendarConfig
from apps.api.actions.service import LoadedTool
from apps.api.agents import handoff
from apps.api.agents.business_hours import day_sittings, is_after_hours
from apps.api.copilot.console_actions import BUSINESS_HOURS_SET
from apps.api.crm.service import dashboard
from apps.api.db.session import tenant_session
from apps.api.first_run import questions
from apps.api.first_run.service import answers_for_script
from apps.api.ingest import lead_policy
from apps.api.tenancy import business_profile as bp
from apps.api.tenancy.closed_days import hours_in_force
from apps.api.tenancy.profile_service import ProfilePatch, section_digests
from pydantic import ValidationError
from sqlalchemy import text
from tests.conftest import SET_BUSINESS_HOURS_SQL
from tests.first_run_test import _asked, _client, _owner, _tenant
from whyb_shared.calling_window import IST

DAY = {"opens": "10:00", "shut_from": "13:00", "opens_again": "17:00", "closes": "21:00"}
OPEN_DAYS = ("mon", "tue", "wed", "thu", "fri", "sat")
WEEK: dict[str, Any] = {**dict.fromkeys(OPEN_DAYS, DAY), "sun": None}
#: The same shop as it could say it before: one opening, or a late bar's night.
OLD = {"mon": {"opens": "09:30", "closes": "18:00"}, "fri": {"opens": "18:00", "closes": "02:00"}}


def _at(hour: int, minute: int = 0, day: int = 10) -> datetime:
    """August 2026: the 10th is a Monday."""
    return datetime(2026, 8, day, hour, minute, tzinfo=IST).astimezone(UTC)


def _config(**extra: Any) -> CalendarConfig:
    return CalendarConfig.model_validate(
        {"operation": "book", "start_param": "time", "duration_min": 30, **extra}
    )


def _booked(config: CalendarConfig, hour: int, minute: int = 0) -> bool:
    start = _at(hour, minute)
    return within_booking_hours(config, start, start + timedelta(minutes=30))


# --------------------------------------------------------------------- open or shut


@pytest.mark.parametrize(
    ("hour", "minute", "shut"),
    [
        (9, 59, True),
        (10, 0, False),
        (12, 59, False),
        (13, 0, True),
        (15, 0, True),
        (16, 59, True),
        (17, 0, False),
        (20, 59, False),
        (21, 0, True),
    ],
)
def test_the_afternoon_between_the_openings_is_after_hours(
    hour: int, minute: int, shut: bool
) -> None:
    assert is_after_hours(WEEK, _at(hour, minute)) is shut


def test_an_evening_that_runs_past_midnight_after_a_lunch_opening() -> None:
    bar = {
        "mon": {"opens": "12:00", "shut_from": "15:00", "opens_again": "19:00", "closes": "01:00"},
        "tue": None,
    }
    assert is_after_hours(bar, _at(16)) is True
    assert is_after_hours(bar, _at(23, 30)) is False
    assert is_after_hours(bar, _at(0, 30, day=11)) is False
    assert is_after_hours(bar, _at(1, 0, day=11)) is True
    until_midnight = {"mon": {**DAY, "closes": "23:59"}}
    assert is_after_hours(until_midnight, _at(23, 59)) is False


def test_a_day_with_one_opening_reads_as_it_did() -> None:
    assert day_sittings(OLD["mon"]) == ((time(9, 30), time(18, 0)),)
    assert is_after_hours(OLD, _at(15)) is False
    assert is_after_hours(OLD, _at(1, 0, day=15)) is False
    # A gap that cannot be read shuts nobody: the day stands as it always did.
    for gap in ({"shut_from": "13:00"}, {"shut_from": "17:00", "opens_again": "13:00"}):
        assert is_after_hours({"mon": {"opens": "10:00", "closes": "21:00", **gap}}, _at(15)) is (
            False
        )


def test_a_holiday_shuts_both_openings() -> None:
    shut = hours_in_force(WEEK, [_at(11).astimezone(IST).date()], at=_at(18))
    assert is_after_hours(shut, _at(11)) is True and is_after_hours(shut, _at(18)) is True


def test_nobody_is_put_through_while_the_shop_is_shut_in_the_afternoon() -> None:
    person = handoff.RosterMember(
        id=uuid.uuid4(),
        position=0,
        label="Reception",
        phone_e164="+919000000001",
        active=True,
        hours=None,
        note=None,
    )

    def reason(at: datetime) -> str | None:
        return handoff.resolve_on_duty([person], enabled=True, agent_hours=WEEK, at=at).reason

    assert reason(_at(11)) is None and reason(_at(18)) is None
    assert reason(_at(15)) == "outside_hours"

    # An agent that holds one number is given the change at one and again at five.
    def changed(at: datetime) -> bool:
        return handoff.shift_changed(
            [person], enabled=True, agent_hours=WEEK, at=at, within=timedelta(minutes=15)
        )

    assert changed(_at(13, 5)) and changed(_at(17, 5)) and not changed(_at(15, 5))


# -------------------------------------------------------------------------- the save


@pytest.mark.parametrize(
    "gap",
    [
        {"shut_from": "13:00"},
        {"opens_again": "17:00"},
        {"shut_from": "17:00", "opens_again": "13:00"},
        {"shut_from": "13:00", "opens_again": "13:00"},
        {"shut_from": "09:00", "opens_again": "17:00"},
        {"shut_from": "13:00", "opens_again": "21:30"},
    ],
)
def test_openings_that_overlap_are_refused_in_words(gap: dict[str, str]) -> None:
    with pytest.raises(ValidationError, match=r"openings overlap|both times of the second"):
        ProfilePatch.model_validate(
            {"hours": [{"day": "mon", "opens": "10:00", "closes": "21:00", **gap}]}
        )
    with pytest.raises(ValidationError, match=r"openings overlap|both times of the second"):
        _config(hours={"mon": {"opens": "10:00", "closes": "21:00", **gap}})


def test_the_week_is_stored_and_read_back_whole_and_an_old_one_is_unchanged() -> None:
    rows = bp.hours_rows(WEEK)
    assert bp.hours_map(rows) == WEEK
    assert rows[0].shut_from == "13:00" and rows[-1].closed
    assert bp.hours_map(bp.hours_rows(OLD)) == OLD
    # An editor open since before this still saves: the digest it began from is the same.
    held = bp.Profile(tenant_id=uuid.uuid4(), hours=bp._hours(OLD))
    assert held.hours == OLD
    assert (
        section_digests(held)["hours"]
        == section_digests(bp.Profile(tenant_id=held.tenant_id, hours=OLD))["hours"]
    )


def test_agents_are_told_both_openings_and_that_it_is_shut_between() -> None:
    line = bp.fact_lines(bp.Profile(tenant_id=uuid.uuid4(), hours={"mon": DAY, "sun": None}))[0]
    assert line == (
        "Hours: mon 10:00-13:00 and 17:00-21:00; sun closed. "
        "Closed between the two openings of a day."
    )
    late = bp.hours_line({"mon": {**DAY, "opens": "00:00", "closes": "23:59"}})
    assert late == "Hours: mon 00:00-13:00 and 17:00-midnight"
    assert bp.fact_lines(bp.Profile(tenant_id=uuid.uuid4(), hours=OLD))[0] == (
        "Hours: mon 09:30-18:00; fri 18:00-02:00"
    )


async def test_one_save_reaches_the_agents_the_dashboard_and_the_calling_hours() -> None:
    from apps.api.tenancy.profile_service import save_profile
    from tests.after_hours_test import _call
    from tests.after_hours_test import _tenant as _clinic

    tenant_id, agent_id = await _clinic()
    async with tenant_session(tenant_id) as session:
        await save_profile(
            session,
            tenant_id=tenant_id,
            patch=ProfilePatch.model_validate(
                {"hours": [row.model_dump() for row in bp.hours_rows(WEEK)]}
            ),
            user_id=None,
        )
    monday = datetime.now(IST).replace(minute=0, second=0, microsecond=0)
    monday -= timedelta(days=monday.weekday() or 7)
    if monday.date() < datetime.now(IST).date() - timedelta(days=6):
        monday += timedelta(days=1)  # on a Monday: the count holds seven India days (D-1291)
    async with tenant_session(tenant_id) as session:
        for hour in (11, 15, 18):
            await _call(session, tenant_id, agent_id, monday.replace(hour=hour))
        body = await session.scalar(
            text(
                "SELECT pv.body FROM agents a JOIN prompt_versions pv "
                "ON pv.id = a.system_prompt_id WHERE a.id = :a"
            ),
            {"a": agent_id},
        )
        assert "mon 10:00-13:00 and 17:00-21:00" in str(body)
        assert (await dashboard(session)).after_hours_captured_7d == 1
        # We ring people, who are not in the shop: calls run through the gap.
        plan = await lead_policy.load_plan(session)
    assert (plan.hours_start, plan.hours_end) == (time(10, 0), time(21, 0))
    assert plan.days == OPEN_DAYS


# -------------------------------------------------------------------------- bookings


def test_a_booking_fits_inside_one_opening() -> None:
    config = _config(hours=WEEK)
    assert _booked(config, 10) and _booked(config, 12, 30) and _booked(config, 17)
    assert not _booked(config, 12, 45) and not _booked(config, 15) and not _booked(config, 16, 45)
    assert booking_hours_text(config) == (
        "Monday, Tuesday, Wednesday, Thursday, Friday, Saturday from 10:00 AM to 1:00 PM; "
        "Monday, Tuesday, Wednesday, Thursday, Friday, Saturday from 5:00 PM to 9:00 PM, "
        "India time"
    )


@pytest.mark.parametrize(
    ("kept", "taken", "refused"),
    [
        # Set up before the second opening was added: one window over the gap.
        ({"hours": {"mon": {"opens": "10:00", "closes": "21:00"}}}, (11, 18), (15,)),
        ({"opens": "09:00", "closes": "18:00", "open_days": [1]}, (9, 17), (15, 18)),
        ({}, (2, 11, 23), (13, 15, 16)),
        ({"hours": {"mon": {"opens": "11:00", "closes": "15:00"}}}, (11, 12), (13, 14, 17)),
        ({"hours": {"mon": {"opens": "14:00", "closes": "19:00"}}}, (17, 18), (14, 16, 19)),
        ({"hours": {"mon": {"opens": "18:00", "closes": "20:00"}}}, (18, 19), (17, 20)),
        # Nothing is left of these, so the business's own openings are what it takes.
        ({"hours": {"mon": {"opens": "14:00", "closes": "16:00"}}}, (10, 17), (14, 15)),
    ],
)
def test_a_second_opening_added_later_is_kept_by_booking_hours_already_set(
    kept: dict[str, Any], taken: tuple[int, ...], refused: tuple[int, ...]
) -> None:
    config = inside_the_sittings(_config(**kept), WEEK)
    assert [h for h in taken if not _booked(config, h)] == []
    assert [h for h in refused if _booked(config, h)] == []


def test_booking_hours_are_untouched_for_a_business_that_opens_once() -> None:
    config = _config(opens="09:00", closes="18:00")
    for hours in (None, {}, OLD):
        assert inside_the_sittings(config, hours) is config


async def test_a_booking_in_the_gap_is_refused_before_the_calendar_is_asked() -> None:
    tenant_id = await _tenant()
    tool = LoadedTool(
        id=uuid.uuid4(),
        tenant_id=tenant_id,
        agent_id=uuid.uuid4(),
        kind="calendar",
        provider="google",
        name="book",
        description="Calendar.",
        pre_call_message=None,
        trigger="during_call",
        enabled=True,
        credential_id=None,
        config=_config(opens="09:00", closes="21:00").model_dump(),
        params=[{"name": "time", "source": "ai", "description": "start"}],
    )
    monday = datetime.now(IST) + timedelta(days=7)
    monday = (monday - timedelta(days=monday.weekday())).replace(minute=0, second=0, microsecond=0)
    async with tenant_session(tenant_id) as session, httpx.AsyncClient() as client:
        await session.execute(
            text(SET_BUSINESS_HOURS_SQL), {"tid": tenant_id, "hours": json.dumps(WEEK)}
        )

        async def book(hour: int) -> execution.ExecutionResult:
            return await execution._run_calendar(
                session,
                tool=tool,
                values={"time": monday.replace(hour=hour).isoformat()},
                client=client,
                call=CallFacts(call_ref=None, caller_e164=None),
            )

        shut, opened = await book(15), await book(18)
    assert shut.status == "outside_hours" and "5:00 PM to 9:00 PM" in str(shut.payload["hours"])
    assert opened.status == "no_credential"


# ----------------------------------------------------------------- the first run, and Pip


async def test_the_first_run_takes_both_openings() -> None:
    tenant_id = await _tenant()
    headers = await _owner(tenant_id)
    asked = questions.fixed_question("hours", "clinic", question_id="q1")
    assert asked is not None
    await _asked(tenant_id, [asked])

    async def answer(**hours: Any) -> httpx.Response:
        async with _client() as http:
            return await http.post(
                "/v1/first-run/answers",
                headers=headers,
                json={"answers": [{"id": "q1", "hours": {**DAY, "closed": ["sun"], **hours}}]},
            )

    overlap = await answer(opens_again="12:00")
    assert overlap.status_code == 422 and "openings overlap" in overlap.text
    saved = await answer()
    assert saved.status_code == 200, saved.text
    async with tenant_session(tenant_id) as session:
        assert (await bp.load_profile(session, tenant_id=tenant_id)).hours == WEEK
        stored = await session.scalar(text("SELECT answers FROM first_runs"))
    assert "10:00 to 13:00 and 17:00 to 21:00, closed on: sun" in answers_for_script(stored)


def test_pip_may_offer_a_second_opening() -> None:
    items = BUSINESS_HOURS_SET.schema["function"]["parameters"]["properties"]["hours"]["items"]
    assert {"shut_from", "opens_again"} <= set(items["properties"])
