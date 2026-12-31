"""The dashboard's figures for the dates a reader picks (D-1407): how calls went, cost per result,
the months, and next month's estimate, over HTTP and over one account at a time.

Fixture instants are IST wall clock stored as UTC, as in `analytics_test.py`.
"""

from __future__ import annotations

import uuid
from datetime import date, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from apps.api.analytics import forecast as f
from apps.api.analytics import service
from apps.api.core.settings import get_settings
from apps.api.crm.call_results import call_results
from apps.api.crm.service import dashboard
from apps.api.db.session import tenant_session
from sqlalchemy import text
from tests.analytics_summary_test import _debit
from tests.analytics_test import _agent, _call, _client, _ist, _today_ist
from tests.api_security_test import _make_tenant


async def _get(path: str, token: str, slug: str) -> dict[str, Any]:
    async with _client() as http:
        answer = await http.get(
            path, headers={"Authorization": f"Bearer {token}", "X-Org-Slug": slug}
        )
    assert answer.status_code == 200, answer.text
    body: dict[str, Any] = answer.json()
    return body


async def _mark(call_id: uuid.UUID, tenant_id: uuid.UUID, **columns: object) -> None:
    async with tenant_session(tenant_id) as session:
        for column, value in columns.items():
            assert column in {"sentiment", "paid_test_call", "trial_call", "direction"}
            await session.execute(
                text(f"UPDATE calls SET {column} = :v WHERE id = :id"), {"v": value, "id": call_id}
            )


async def _put_call(tenant_id: uuid.UUID, at: datetime, **columns: Any) -> uuid.UUID:
    async with tenant_session(tenant_id) as session:
        return await _call(session, tenant_id, await _agent(session), at=at, **columns)


# --- how calls went -----------------------------------------------------------------------


async def test_how_calls_went_counts_the_days_asked_for_and_no_test_call() -> None:
    tenant_id, slug, token = await _make_tenant()
    end = _today_ist() - timedelta(days=40)
    first = end - timedelta(days=9)
    happy = await _put_call(tenant_id, _ist(first, 0), outcome="answered")
    await _mark(happy, tenant_id, sentiment="positive")
    booked = await _put_call(tenant_id, _ist(end, 23, 59), outcome="needs_you")
    await _mark(booked, tenant_id, sentiment="negative")
    await _put_call(tenant_id, _ist(end, 12), status="no_answer", duration_s=None, outcome="missed")
    await _put_call(tenant_id, _ist(end, 13), status="in_progress", duration_s=None)
    # The day before, the day after, and the owner's own test call.
    await _put_call(tenant_id, _ist(first, 0) - timedelta(minutes=1), outcome="answered")
    await _put_call(tenant_id, _ist(end + timedelta(days=1), 0), outcome="answered")
    test = await _put_call(tenant_id, _ist(end, 3), outcome="answered")
    await _mark(test, tenant_id, paid_test_call=True, sentiment="positive")

    body = await _get(f"/v1/analytics/call-results?days=10&to={end}", token, slug)
    assert body["window"]["from_date"] == str(first) and body["window"]["to_date"] == str(end)
    assert (body["calls"], body["spoke"], body["missed"]) == (4, 2, 1), "one is still on the phone"
    assert body["outcome_split"] == {"answered": 1, "needs_you": 1, "missed": 1}
    assert body["sentiment_split"] == {"positive": 1, "negative": 1}
    # Midnight and 23:59 are outside 9 to 9; the test call at 3 was nobody's.
    assert (body["after_hours"], body["after_hours_basis"]) == (2, "default_window")

    stats = await _get(f"/v1/analytics/stats?days=10&to={end}", token, slug)
    figures = {metric["key"]: metric["value"] for metric in stats["metrics"]}
    assert (figures["calls"], figures["answered"]) == ("4", "2"), "the tiles over the row"


async def test_a_call_an_agent_made_is_not_captured_after_hours() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    day = _today_ist() - timedelta(days=1)
    out = await _put_call(tenant_id, _ist(day, 22))
    await _mark(out, tenant_id, direction="outbound")
    await _put_call(tenant_id, _ist(day, 22), status="no_answer", duration_s=None)
    await _put_call(tenant_id, _ist(day, 22))
    async with tenant_session(tenant_id) as session:
        found = await call_results(session, window=service.resolve_window(days=7, to=None))
    assert found.after_hours == 1


async def test_the_old_week_on_the_dashboard_is_the_same_count() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    today = _today_ist()
    for days, outcome in ((0, "answered"), (6, "answered"), (7, "missed")):
        await _put_call(tenant_id, _ist(today - timedelta(days=days), 0, 1), outcome=outcome)
    async with tenant_session(tenant_id) as session:
        old = await dashboard(session)
        new = await call_results(session, window=service.resolve_window(days=7, to=None))
    assert old.calls_7d == new.calls == 2
    assert (old.calls_connected_7d, old.calls_not_connected_7d) == (new.spoke, new.missed)
    assert old.outcome_split == new.outcomes == {"answered": 2}
    assert (old.after_hours_captured_7d, old.after_hours_basis) == (
        new.after_hours,
        new.after_hours_basis,
    )


async def test_an_empty_range_is_zeroes_and_empty_splits() -> None:
    _tenant_id, slug, token = await _make_tenant()
    body = await _get("/v1/analytics/call-results?days=366", token, slug)
    assert (body["calls"], body["spoke"], body["missed"], body["after_hours"]) == (0, 0, 0, 0)
    assert body["outcome_split"] == {} and body["sentiment_split"] == {}


# --- cost per result ----------------------------------------------------------------------


async def test_cost_per_result_covers_the_dates_asked_for() -> None:
    tenant_id, slug, token = await _make_tenant()
    end = _today_ist() - timedelta(days=60)
    for days in (0, 1):
        await _put_call(tenant_id, _ist(end - timedelta(days=days), 10))
    await _put_call(tenant_id, _ist(end + timedelta(days=1), 10))
    async with tenant_session(tenant_id) as session:
        await _debit(session, tenant_id, "9.00", _ist(end, 10, 5), "91")
        await _debit(session, tenant_id, "50.00", _ist(end + timedelta(days=1), 10, 5), "41")
    asked = await _get(f"/v1/analytics/cost-per-result?days=12&to={end}", token, slug)
    [window] = asked["windows"]
    assert (window["days"], window["to_date"], window["spent_inr"]) == (12, str(end), "9.00")
    assert (window["answered_calls"], window["per_answered_call_inr"]) == (2, "4.50")
    usual = await _get("/v1/analytics/cost-per-result", token, slug)
    assert [w["days"] for w in usual["windows"]] == [7, 30], "Billing's card names no days"


# --- the chart and the months ----------------------------------------------------------------


async def test_a_call_still_on_the_phone_is_running_and_not_missed() -> None:
    tenant_id, slug, token = await _make_tenant()
    today = _today_ist()
    await _put_call(tenant_id, _ist(today, 0, 1))
    await _put_call(tenant_id, _ist(today, 0, 1), status="in_progress", duration_s=None)
    await _put_call(tenant_id, _ist(today, 0, 1), status="busy", duration_s=None)
    line = await _get("/v1/analytics/timeline?days=3", token, slug)
    day = line["days"][-1]
    assert (day["calls"], day["answered"], day["running"]) == (3, 1, 1) and line["running"] == 1
    months = await _get("/v1/analytics/summary?days=3&bucket=month", token, slug)
    assert sum(row["running"] for row in months["rows"]) == months["running"] == 1


async def test_the_first_month_says_the_day_the_account_began() -> None:
    tenant_id, slug, token = await _make_tenant()
    today = _today_ist()
    path = "/v1/analytics/summary?days=40&bucket=month"
    assert (await _get(path, token, slug))["began_on"] is None, "nothing to count yet"
    began = today - timedelta(days=20)
    test = await _put_call(tenant_id, _ist(began - timedelta(days=3), 10))
    await _mark(test, tenant_id, trial_call=True)
    await _put_call(tenant_id, _ist(began, 10))
    assert (await _get(path, token, slug))["began_on"] == str(began), "a test call begins nothing"
    # Spend before the first call is in the month's figure, so the month begins with it.
    async with tenant_session(tenant_id) as session:
        await _debit(session, tenant_id, "500", _ist(began - timedelta(days=1), 9), "0")
    assert (await _get(path, token, slug))["began_on"] == str(began - timedelta(days=1))
    await _put_call(tenant_id, _ist(today - timedelta(days=90), 10))
    assert (await _get(path, token, slug))["began_on"] is None, "it began before these months"


# --- next month ---------------------------------------------------------------------------


async def _weeks_of_calls(tenant_id: uuid.UUID, today: date, counts: list[int]) -> None:
    """Calls in each of the last whole weeks, the oldest first, and a rupee for each."""
    monday = today - timedelta(days=today.weekday())
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        for back, count in zip(range(len(counts), 0, -1), counts, strict=True):
            start = monday - timedelta(weeks=back)
            for n in range(count):
                at = _ist(start + timedelta(days=n % 7), 0 if n % 2 else 23, 30)
                await _call(session, tenant_id, agent_id, at=at)
            await _debit(session, tenant_id, str(count), _ist(start, 12), "1000")


async def test_the_estimate_is_worked_out_from_the_accounts_own_whole_weeks() -> None:
    tenant_id, slug, token = await _make_tenant()
    today = _today_ist()
    counts = [30, 28, 32, 29, 31, 30, 33, 27]
    await _weeks_of_calls(tenant_id, today, counts)
    # This week is not over, and the owner's test calls are nobody's.
    await _put_call(tenant_id, _ist(today, 0, 1))
    monday = today - timedelta(days=today.weekday())
    for _ in range(25):
        test = await _put_call(tenant_id, _ist(monday - timedelta(days=3), 11))
        await _mark(test, tenant_id, paid_test_call=True)

    body = await _get("/v1/analytics/forecast", token, slug)
    month, days = f.next_month(today)
    known, _ = f.estimate(
        [Decimal(n) for n in counts],
        ahead=(month - monday).days,
        days=days,
        rules=f.rules_in_force(),
    )
    assert known is not None
    assert body["month"] == str(month) and body["weeks"] == len(counts)
    assert body["window"]["from_date"] == str(monday - timedelta(weeks=8))
    assert body["window"]["to_date"] == str(monday - timedelta(days=1))
    assert body["calls"] == {"low": int(known.low), "high": int(known.high)}
    assert body["spent_inr"] == {"low": str(known.low), "high": str(known.high)}
    assert body["calls_withheld"] is None and body["spend_withheld"] is None
    assert body["sure_pct"] == get_settings().forecast_sure_pct
    # Nobody became interested in these weeks: that line falls and the others stand.
    assert body["leads"] is None and body["leads_withheld"] == "too_wide"


async def test_the_estimate_follows_the_console(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, slug, token = await _make_tenant()
    await _weeks_of_calls(tenant_id, _today_ist(), [30, 28, 32, 29, 31, 30, 29])
    settings = get_settings()
    body = await _get("/v1/analytics/forecast", token, slug)
    assert body["calls"] is None and body["calls_withheld"] == "too_few_weeks"
    monkeypatch.setattr(settings, "forecast_fewest_weeks", 6)
    wide = (await _get("/v1/analytics/forecast", token, slug))["calls"]
    monkeypatch.setattr(settings, "forecast_sure_pct", 50)
    narrow = (await _get("/v1/analytics/forecast", token, slug))["calls"]
    assert wide["low"] < narrow["low"] < narrow["high"] < wide["high"]
    monkeypatch.setattr(settings, "forecast_weeks_back", 6)
    assert (await _get("/v1/analytics/forecast", token, slug))["weeks"] == 6
    monkeypatch.setattr(settings, "forecast_widest_span", Decimal("1.01"))
    body = await _get("/v1/analytics/forecast", token, slug)
    assert body["calls"] is None and body["calls_withheld"] == "too_wide"


async def test_an_account_with_no_calls_has_no_estimate() -> None:
    _tenant_id, slug, token = await _make_tenant()
    body = await _get("/v1/analytics/forecast", token, slug)
    assert (body["window"], body["weeks"]) == (None, 0)
    for line in ("calls", "leads", "spent_inr"):
        assert body[line] is None
    assert body["calls_withheld"] == body["spend_withheld"] == "too_few_weeks"


async def test_staff_are_told_the_calls_and_not_the_money() -> None:
    tenant_id, slug, token = await _make_tenant(role="staff")
    await _weeks_of_calls(tenant_id, _today_ist(), [20] * 8)
    body = await _get("/v1/analytics/forecast", token, slug)
    assert body["calls"] is not None
    assert body["spent_inr"] is None and body["spend_withheld"] == "no_billing_access"


# --- one account never sees another's -----------------------------------------------------------


async def test_another_accounts_calls_reach_none_of_these_reads() -> None:
    busy, _busy_slug, _busy_token = await _make_tenant()
    await _weeks_of_calls(busy, _today_ist(), [20] * 8)
    _tenant_id, slug, token = await _make_tenant()
    results = await _get("/v1/analytics/call-results?days=90", token, slug)
    assert results["calls"] == 0 and results["after_hours"] == 0
    estimate = await _get("/v1/analytics/forecast", token, slug)
    assert estimate["weeks"] == 0 and estimate["window"] is None
    cost = await _get("/v1/analytics/cost-per-result?days=90", token, slug)
    assert cost["windows"][0]["answered_calls"] == 0
    assert Decimal(cost["windows"][0]["spent_inr"]) == 0
    months = await _get("/v1/analytics/summary?days=90&bucket=month", token, slug)
    assert months["calls"] == 0 and months["began_on"] is None
