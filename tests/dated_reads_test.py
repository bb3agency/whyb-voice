"""The reads that take dates (D-1412): follow-up results, first-call speed, reply speed and line
problems, and the operator's alarms, response times, reply speed by language and Pip scores.

Each is asked for a few days, a year, dates with nothing in them, dates before the account began and
a day that has not come, as the calendar lets a person ask.
"""

from __future__ import annotations

import uuid
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from typing import Any

import pytest
from apps.api.analytics.window import MAX_RANGE_DAYS, today_ist
from apps.api.db.base import uuid7
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.follow_ups.service import counts
from apps.api.main import app
from apps.api.ops import copilot_quality, reply_times
from apps.api.ops.alerts_service import alert_report
from apps.api.ops.reply_times import reply_time_report
from apps.workers import copilot_quality as pip_worker
from apps.workers import retention
from httpx import ASGITransport, AsyncClient, Response
from sqlalchemy import text
from tests.analytics_speed_test import _Account, _source
from tests.api_security_test import _make_tenant
from tests.healer_flow_test import _admin

#: Two days with something on them: one in the last week, one most of a year ago.
LATELY, LONG_AGO = 3, 200


def _noon(days_ago: int) -> datetime:
    """Noon in India, that many days ago."""
    day = today_ist() - timedelta(days=days_ago)
    return datetime(day.year, day.month, day.day, 6, 30, tzinfo=UTC)


def _day(days_ago: int) -> date:
    return today_ist() - timedelta(days=days_ago)


async def _get(path: str, token: str, slug: str | None = None, **params: Any) -> Response:
    headers = {"Authorization": f"Bearer {token}"}
    if slug is not None:
        headers["X-Org-Slug"] = slug
    asked = {k: str(v) for k, v in params.items() if v is not None}
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as http:
        return await http.get(path, headers=headers, params=asked)


async def _problem(tenant_id: uuid.UUID, agent_id: uuid.UUID, at: datetime, **more: Any) -> None:
    """A line problem of nine minutes, or one still going on."""
    still = bool(more.get("still"))
    incident_id = uuid7()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO heal_incidents (id, dedupe_key, playbook, trigger_code, scope, state, "
                "opened_at, resolved_at) VALUES (:i, :k, 'line_protection', 'agent_line_broken', "
                "'agent', 'resolved', :at, CAST(:at AS timestamptz) + interval '9 minutes')"
            ),
            {"i": incident_id, "k": f"dated:{incident_id}", "at": at},
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO heal_client_incidents (id, tenant_id, incident_id, agent_id, kind, "
                "state, opened_at, resolved_at) VALUES (:id, :t, :i, :a, 'line_protected', "
                "CASE WHEN :still THEN 'open' ELSE 'resolved' END, :at, CASE WHEN NOT :still "
                "THEN CAST(:at AS timestamptz) + interval '9 minutes' END)"
            ),
            {
                "id": uuid7(),
                "t": tenant_id,
                "i": incident_id,
                "a": agent_id,
                "still": still,
                "at": at,
            },
        )


@dataclass(frozen=True)
class Seeded:
    tenant_id: uuid.UUID
    agent_id: uuid.UUID
    slug: str
    token: str
    follow_up_id: uuid.UUID


async def _account() -> Seeded:
    """An account with one lead called, one call and one line problem on each of the two days."""
    tenant_id, slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        acct = await _Account(session, tenant_id).setup()
        form = await _source(session, tenant_id, "website_form")
        for days_ago in (LATELY, LONG_AGO):
            lead_id = await acct.lead(form, arrived=_noon(days_ago))
            await acct.call(lead_id, at=_noon(days_ago) + timedelta(seconds=20))
        # Ended the day it began, rather than now as the helper leaves it.
        await session.execute(text("UPDATE follow_up_runs SET ended_at = started_at"))
    for days_ago in (LATELY, LONG_AGO):
        await _problem(tenant_id, acct.agent_id, _noon(days_ago))
    return Seeded(tenant_id, acct.agent_id, slug, token, acct.follow_up[0])


def _paths(seeded: Seeded) -> dict[str, Any]:
    """Each client read, and what of it counts the seeded rows."""
    return {
        f"/v1/follow-ups/{seeded.follow_up_id}/results": lambda b: b["started"],
        "/v1/analytics/speed-to-lead": lambda b: b["total"]["leads"],
        "/v1/analytics/reply-speed": lambda b: b["whole"][0]["calls"],
        "/v1/healer/incidents": lambda b: len(b["items"]),
    }


async def test_each_client_read_covers_exactly_the_dates_asked_for() -> None:
    seeded = await _account()
    asked = {
        "a week": (7, _day(0), 1),
        "one day": (1, _day(LATELY), 1),
        "the day after it": (1, _day(LATELY - 1), 0),
        "a year": (MAX_RANGE_DAYS, _day(0), 2),
        "nothing on them": (30, _day(LONG_AGO - 60), 0),
        "before there was an account": (30, _day(700), 0),
    }
    for path, count in _paths(seeded).items():
        for name, (days, to, expected) in asked.items():
            response = await _get(path, seeded.token, seeded.slug, days=days, to=to)
            assert response.status_code == 200, (path, name, response.text)
            assert count(response.json()) == expected, (path, name)


async def test_each_client_read_refuses_a_day_that_has_not_come_and_more_than_a_year() -> None:
    seeded = await _account()
    for path in _paths(seeded):
        ahead = await _get(path, seeded.token, seeded.slug, days=7, to=_day(-1))
        assert ahead.status_code == 422, (path, ahead.text)
        assert ahead.json()["type"].endswith("/analytics_range_in_future"), path
        long = await _get(path, seeded.token, seeded.slug, days=MAX_RANGE_DAYS + 1, to=_day(0))
        assert long.status_code == 422, path


async def test_another_clients_rows_are_never_in_a_dated_read() -> None:
    seeded = await _account()
    _other_id, slug, token = await _make_tenant()
    for path, count in _paths(seeded).items():
        response = await _get(path, token, slug, days=MAX_RANGE_DAYS, to=_day(0))
        if "/follow-ups/" in path:
            assert response.status_code == 404, response.text
        else:
            assert response.status_code == 200, response.text
            assert count(response.json()) == 0, path


async def test_a_page_opened_before_the_dates_came_is_still_answered() -> None:
    seeded = await _account()
    by_period = await _get("/v1/analytics/speed-to-lead", seeded.token, seeded.slug, period="7d")
    assert by_period.json()["window"]["period"] == "7d"
    assert by_period.json()["total"]["leads"] == 1
    dated = await _get(
        "/v1/analytics/speed-to-lead", seeded.token, seeded.slug, period="7d", days=366
    )
    assert dated.json()["window"]["period"] is None
    assert dated.json()["total"]["leads"] == 2
    plain = await _get("/v1/analytics/speed-to-lead", seeded.token, seeded.slug)
    assert plain.json()["total"]["leads"] == 1

    weeks = (await _get("/v1/analytics/reply-speed", seeded.token, seeded.slug, weeks=2)).json()
    assert len({w["week_start"] for w in weeks["weeks"]}) == 2
    dated_weeks = await _get(
        "/v1/analytics/reply-speed", seeded.token, seeded.slug, weeks=2, days=MAX_RANGE_DAYS
    )
    assert dated_weeks.json()["whole"][0]["calls"] == 2


async def test_follow_up_results_open_on_the_days_the_list_counts() -> None:
    """The list's "30 days" and the results page opened on its usual dates are the same runs."""
    seeded = await _account()
    path = f"/v1/follow-ups/{seeded.follow_up_id}/results"
    usual = (await _get(path, seeded.token, seeded.slug)).json()
    assert (usual["days"], usual["started"], usual["finished"]) == (30, 1, 1)
    async with tenant_session(seeded.tenant_id) as session:
        listed = (await counts(session, [seeded.follow_up_id]))[seeded.follow_up_id]
    assert listed.done_30d == usual["finished"]


async def test_a_line_problem_belongs_to_every_day_it_went_on() -> None:
    tenant_id, slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        agent_id = (await _Account(session, tenant_id).setup()).agent_id
    await _problem(tenant_id, agent_id, _noon(40), still=True)
    path = "/v1/healer/incidents"

    async def found(**params: Any) -> int:
        return len((await _get(path, token, slug, **params)).json()["items"])

    assert await found(days=5, to=_day(41)) == 0
    assert await found(days=5, to=_day(38)) == 1
    assert await found(days=5, to=_day(10)) == 1, "it was still going on"
    assert await found() == 1, "an open problem is listed without dates, however old"


async def test_a_page_of_line_problems_says_when_there_are_more() -> None:
    seeded = await _account()
    first = await _get(
        "/v1/healer/incidents", seeded.token, seeded.slug, days=366, to=_day(0), limit=1
    )
    assert len(first.json()["items"]) == 1 and first.json()["complete"] is False
    both = await _get(
        "/v1/healer/incidents", seeded.token, seeded.slug, days=366, to=_day(0), limit=2
    )
    assert len(both.json()["items"]) == 2 and both.json()["complete"] is True


async def test_each_line_problem_lists_only_the_callers_it_cut_short() -> None:
    tenant_id, slug, token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        acct = await _Account(session, tenant_id).setup()
        cut = {
            days_ago: await acct.call(
                None,
                at=_noon(days_ago) + timedelta(minutes=2),
                status="failed",
                direction="inbound",
            )
            for days_ago in (LATELY, LONG_AGO)
        }
        # After the line was answering again.
        await acct.call(
            None, at=_noon(LATELY) + timedelta(hours=1), status="failed", direction="inbound"
        )
    for days_ago in (LATELY, LONG_AGO):
        await _problem(tenant_id, acct.agent_id, _noon(days_ago))
    body = (await _get("/v1/healer/incidents", token, slug, days=366, to=_day(0))).json()
    listed = [[c["call_id"] for c in item["call_backs"]] for item in body["items"]]
    assert listed == [[str(cut[LATELY])], [str(cut[LONG_AGO])]]


# --- the operator's reads ----------------------------------------------------------------

OPS = (
    "/v1/ops/alerts",
    "/v1/ops/reply-times",
    "/v1/ops/copilot-quality",
    "/v1/ops/reply-speed-by-language",
)


async def test_each_operator_read_takes_a_year_and_refuses_a_day_that_has_not_come() -> None:
    admin = await _admin()
    _tenant_id, slug, token = await _make_tenant()
    for path in OPS:
        for days, to in ((7, _day(0)), (MAX_RANGE_DAYS, _day(0)), (30, _day(700))):
            response = await _get(path, admin, days=days, to=to)
            assert response.status_code == 200, (path, days, to, response.text)
        ahead = await _get(path, admin, days=7, to=_day(-1))
        assert ahead.status_code == 422, path
        assert ahead.json()["type"].endswith("/analytics_range_in_future"), path
        long = await _get(path, admin, days=MAX_RANGE_DAYS + 1, to=_day(0))
        assert long.status_code == 422, path
        as_client = await _get(path, token, slug, days=7, to=_day(0))
        assert as_client.status_code in (401, 403), path


async def _alarm(code: str, *, first: int, last: int, still: bool) -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO platform_alerts (id, fingerprint, code, stage, severity, service, "
                "first_seen_at, last_seen_at, occurrences, cleared_at) VALUES (:id, :f, :code, "
                "'CORE_LOGIC', 'attention', 'workers', :first, :last, 2, "
                "CASE WHEN NOT :still THEN CAST(:last AS timestamptz) + interval '1 hour' END)"
            ),
            {
                "id": uuid7(),
                "f": f"{code}:{uuid.uuid4().hex}",
                "code": code,
                "first": _noon(first),
                "last": _noon(last),
                "still": still,
            },
        )


async def test_an_alarm_belongs_to_the_dates_it_was_seen_in() -> None:
    ours = f"dated_{uuid.uuid4().hex[:8]}"
    over, still = f"{ours}_over", f"{ours}_still"
    await _alarm(over, first=20, last=15, still=False)
    await _alarm(still, first=40, last=30, still=True)

    async def codes(days: int, to: date | None) -> set[str]:
        async with untenanted_session() as session:
            report = await alert_report(session, days=days, to=to, code_prefixes=(ours,))
        return {episode.code for episode in report.episodes}

    try:
        assert await codes(3, _day(17)) == {over}
        assert await codes(1, _day(15)) == {over}
        assert await codes(3, _day(21)) == set()
        assert await codes(3, _day(12)) == set(), "an open alarm not seen in past dates stays out"
        assert await codes(5, _day(35)) == {still}
        # Dates that end today keep every alarm still open, like a read without dates.
        assert await codes(3, _day(0)) == {still}
        assert await codes(3, None) == {still}
        assert await codes(MAX_RANGE_DAYS, _day(0)) == {over, still}
    finally:
        async with untenanted_session() as session:
            await session.execute(
                text("DELETE FROM platform_alerts WHERE starts_with(code, :ours)"), {"ours": ours}
            )


async def test_the_calendar_starts_where_the_sweeps_leave_the_records_whole() -> None:
    admin = await _admin()
    alerts = (await _get("/v1/ops/alerts", admin)).json()
    assert alerts["kept_from"] == _day(retention.RELIABILITY_PRUNE_AFTER.days - 1).isoformat()
    for realm, keep in (
        ("client", pip_worker.ADMIN_NOTES_KEEP),
        ("admin", pip_worker.ADMIN_KEEP),
    ):
        report = (await _get("/v1/ops/copilot-quality", admin, realm=realm)).json()
        assert report["kept_from"] == _day(keep.days - 1).isoformat(), realm


async def test_response_times_are_of_the_dates_asked_for(monkeypatch: pytest.MonkeyPatch) -> None:
    # The report keeps the newest calls of every client up to a limit, and a long run of the
    # suite leaves more than that.
    monkeypatch.setattr(reply_times, "MAX_CALLS", 10_000_000)
    seeded = await _account()

    async def calls(days: int, to: date | None) -> int:
        async with admin_session() as session:
            report = await reply_time_report(session, days=days, to=to)
        return sum(c.calls for c in report.by_client if c.tenant_id == seeded.tenant_id)

    assert await calls(1, _day(LONG_AGO)) == 1
    assert await calls(1, _day(LONG_AGO - 1)) == 0
    assert await calls(MAX_RANGE_DAYS, _day(0)) == 2
    assert await calls(7, None) == 1


async def test_the_fleets_reply_speed_is_of_the_dates_asked_for() -> None:
    admin = await _admin()
    path = "/v1/ops/reply-speed-by-language"

    async def calls(to: date) -> int:
        body = (await _get(path, admin, days=1, to=to)).json()
        assert body["complete"] is True
        return int(body["whole"][0]["calls"])

    before = (await calls(_day(LONG_AGO)), await calls(_day(LONG_AGO - 1)))
    await _account()
    assert (await calls(_day(LONG_AGO)), await calls(_day(LONG_AGO - 1))) == (
        before[0] + 1,
        before[1],
    )
    weeks = (await _get(path, admin, weeks=3)).json()["weeks"]
    assert len({w["week_start"] for w in weeks}) == 3


@pytest.mark.parametrize("realm", ["client", "admin"])
async def test_pips_scores_are_of_the_dates_asked_for(realm: copilot_quality.QualityRealm) -> None:
    tenant_id, _slug, _token = await _make_tenant()
    turn = uuid7()
    if realm == "client":
        async with tenant_session(tenant_id) as session:
            await session.execute(
                text(
                    "INSERT INTO copilot_answer_outcomes (id, tenant_id, turn_id, completed, "
                    "created_at) VALUES (:id, :t, :turn, true, :at)"
                ),
                {"id": uuid7(), "t": tenant_id, "turn": turn, "at": _noon(50)},
            )
    else:
        async with untenanted_session() as session:
            await session.execute(
                text(
                    "INSERT INTO admin_copilot_answer_outcomes (id, turn_id, completed, "
                    "created_at) VALUES (:id, :turn, true, :at)"
                ),
                {"id": uuid7(), "turn": turn, "at": _noon(50)},
            )

    async def holds(days: int, ended: int) -> bool:
        async with admin_session() as session:
            window = await copilot_quality.read_window(
                session,
                realm=realm,
                since=_noon(ended + days) + timedelta(hours=12),
                until=_noon(ended) + timedelta(hours=12),
            )
        return turn in {answer.turn_id for answer in window.answers}

    assert await holds(1, 50)
    assert not await holds(1, 49)
    assert not await holds(1, 51)
    assert await holds(366, 0)
