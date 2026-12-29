"""Pip's "ask anything about my data" (D-1317): each figure is the one its screen shows.

The figures are compared with the screens' own services on the same rows (`data_query_account`),
never with a count written into the test, so a definition that moves on a screen fails here.
"""

from __future__ import annotations

import json
import uuid
from datetime import date, timedelta
from decimal import Decimal
from pathlib import Path
from typing import Any

import pytest
import pytest_asyncio
from apps.api.analytics import proof
from apps.api.analytics import service as analytics
from apps.api.analytics.data_figures import MAX_ROWS, Answer, Cell, answer
from apps.api.analytics.data_measures import MEASURE_DEFS
from apps.api.analytics.data_query import (
    DIMENSIONS,
    MEASURES,
    DataQuery,
    DataQueryError,
    days_before,
    hours_of,
    resolve_days,
)
from apps.api.analytics.service import Window
from apps.api.billing.history import spend_series
from apps.api.campaigns import results
from apps.api.copilot import ask_data, charts, data_answer, grounding, pins, service, tools
from apps.api.copilot.chart_spec import DATA_CHART, ChartSpec
from apps.api.copilot.screens import CLIENT_SCREENS
from apps.api.core.settings import get_settings
from apps.api.crm import lens as crm_lens
from apps.api.crm import service as crm
from apps.api.crm.performance import performance
from apps.api.crm.schemas import LeadLensIn
from apps.api.db.session import tenant_session
from apps.workers import chat
from sqlalchemy import text
from tests.analytics_test import _agent, _ist, _today_ist
from tests.api_security_test import _make_tenant
from tests.data_query_account import Account, make_account, put

pytestmark = [pytest.mark.rls]


@pytest_asyncio.fixture(scope="module", loop_scope="session")
async def shop() -> Account:
    return await make_account()


async def _ask(account: Account, **query: Any) -> Answer:
    async with tenant_session(account.id) as session:
        return await answer(session, tenant_id=account.id, query=ask_data.read_query(query))


def _by(found: Answer, measure: Any) -> dict[str, Decimal | None]:
    """Each shown group's figure by its name."""
    return {m.label: found.cell(measure, m.key).value for m in found.members[0]}


# --- the same figure as the screen -------------------------------------------------------


@pytest.mark.parametrize("days", [1, 7, 30, 69])
async def test_the_totals_are_the_performance_screens_band(shop: Account, days: int) -> None:
    found = await _ask(
        shop,
        measures=["calls", "answered", "answer_rate", "talk_minutes"],
        dates=f"last_{days}_days",
        compare="previous",
    )
    more = await _ask(
        shop,
        measures=["average_seconds", "leads", "reached_goal", "conversion_rate"],
        dates=f"last_{days}_days",
        compare="previous",
    )
    async with tenant_session(shop.id) as session:
        band = await analytics.stats(
            session,
            window=analytics.resolve_window(days=days, to=None),
            agent_id=None,
            test_calls=False,
        )
    metrics = {m.key: m for m in band.metrics}
    for key, measure, where in (
        ("calls", "calls", found),
        ("answered", "answered", found),
        ("answer_rate_pct", "answer_rate", found),
        ("talk_minutes", "talk_minutes", found),
        ("avg_duration_s", "average_seconds", more),
        ("leads", "leads", more),
        ("hot_leads", "reached_goal", more),
        ("interested_rate_pct", "conversion_rate", more),
    ):
        assert where.cell(measure).value == metrics[key].value, measure  # type: ignore[arg-type,index]
        assert where.cell_before(measure).value == metrics[key].previous, measure  # type: ignore[arg-type,index]
    assert found.earlier is not None and found.earlier.end == band.previous_window.to_date


@pytest.mark.parametrize("who", ["diwali", "arrivals", "line", "agent"])
async def test_one_campaign_line_or_agent_is_the_screen_narrowed_to_it(
    shop: Account, who: str
) -> None:
    where = {
        "diwali": {"campaign": ["diwali"]},
        "arrivals": {"campaign": ["New Arrivals"]},
        "line": {"line": ["front desk"]},
        "agent": {"agent": ["Sales desk"]},
    }[who]
    narrow = analytics.Narrowing(
        campaign_id={"diwali": shop.diwali, "arrivals": shop.arrivals}.get(who),
        line_id=shop.line if who == "line" else None,
    )
    found = await _ask(
        shop,
        measures=["answer_rate", "leads", "conversion_rate", "average_seconds"],
        dates="last_45_days",
        where=where,
    )
    async with tenant_session(shop.id) as session:
        band = await analytics.stats(
            session,
            window=analytics.resolve_window(days=45, to=None),
            agent_id=shop.second_agent if who == "agent" else None,
            test_calls=False,
            narrow=narrow,
        )
    metrics = {m.key: m.value for m in band.metrics}
    assert found.cell("answer_rate").value == metrics["answer_rate_pct"]
    assert found.cell("leads").value == metrics["leads"]
    assert found.cell("conversion_rate").value == metrics["interested_rate_pct"]
    assert found.cell("average_seconds").value == metrics["avg_duration_s"]
    assert found.cell("answer_rate").whole


async def test_each_day_is_the_timelines_day_across_midnight_and_a_months_end(
    shop: Account,
) -> None:
    today = _today_ist()
    end = today
    start = today.replace(day=1) - timedelta(days=3)
    start = max(start, end - timedelta(days=30))
    found = await _ask(
        shop, measures=["calls", "answered", "leads"], by=["day"], dates=f"{start}..{end}"
    )
    async with tenant_session(shop.id) as session:
        line = await analytics.timeline(
            session, window=Window(start, end), agent_id=None, test_calls=False
        )
    assert [m.key for m in found.members[0]] == [d.ist_date.isoformat() for d in line.days]
    for day in line.days:
        key = day.ist_date.isoformat()
        assert found.cell("calls", key).value == day.calls
        assert found.cell("answered", key).value == day.answered
        assert found.cell("leads", key).value == day.leads
    assert found.cell("leads").value == line.leads


@pytest.mark.parametrize("bucket", ["week", "month"])
async def test_weeks_and_months_are_the_summarys_buckets_with_their_spend(
    shop: Account, bucket: Any
) -> None:
    window = analytics.resolve_window(days=69, to=None)
    found = await _ask(
        shop, measures=["calls", "answered", "leads", "spent"], by=[bucket], dates="last_69_days"
    )
    async with tenant_session(shop.id) as session:
        summary = await analytics.summary(
            session, tenant_id=shop.id, window=window, bucket=bucket, agent_id=None,
            test_calls=False, may_see_spend=True,
        )  # fmt: skip
    assert len(found.members[0]) == len(summary.rows)
    for member, row in zip(found.members[0], summary.rows, strict=True):
        assert found.cell("calls", member.key).value == row.calls
        assert found.cell("answered", member.key).value == row.answered
        assert found.cell("leads", member.key).value == row.leads
        assert found.cell("spent", member.key).value == Decimal(row.spent_inr or "0")
    assert found.cell("spent").value == Decimal(summary.spent_inr or "0")
    assert not found.call_credit_only


async def test_weekday_by_hour_is_the_heatmap(shop: Account) -> None:
    window = analytics.resolve_window(days=60, to=None)
    calls = await _ask(shop, measures=["calls"], by=["hour", "weekday"], dates="last_60_days")
    leads = await _ask(shop, measures=["leads"], by=["weekday", "hour"], dates="last_60_days")
    async with tenant_session(shop.id) as session:
        for found, metric in ((calls, "calls"), (leads, "leads")):
            grid = await analytics.heatmap(
                session, window=window, metric=metric, agent_id=None, test_calls=False  # type: ignore[arg-type]
            )  # fmt: skip
            for cell in grid.cells:
                assert (
                    found.cell(metric, str(cell.weekday), str(cell.hour)).value == cell.count  # type: ignore[arg-type]
                )
            assert found.dims == ("weekday", "hour")
    spec = data_answer.answer_spec(calls)
    assert spec.kind == "heat" and spec.x is not None and spec.x.bucket == "hour"
    assert [s.label for s in spec.series][:2] == ["Monday", "Tuesday"]


async def test_people_and_calls_per_agent_are_the_call_groups(shop: Account) -> None:
    window = analytics.resolve_window(days=50, to=None)
    found = await _ask(
        shop, measures=["people", "calls", "answered", "missed"], by=["agent"], dates="last_50_days"
    )
    async with tenant_session(shop.id) as session:
        people = await analytics.call_groups(
            session, window=window, by="caller", agent_id=None, test_calls=False
        )
        agents = await analytics.call_groups(
            session, window=window, by="agent", agent_id=None, test_calls=False
        )
        running = await analytics.still_running(session, window=window)
    assert found.cell("people").value == people.groups_total
    assert _by(found, "calls") == {str(g.label): Decimal(g.calls) for g in agents.groups}
    waiting = sum(r.calls for r in running)
    assert waiting == 1
    missed = agents.calls - sum(g.answered for g in agents.groups) - waiting
    assert found.cell("missed").value == missed


async def test_how_calls_ended_is_the_performance_panel(shop: Account) -> None:
    window = analytics.resolve_window(days=60, to=None)
    found = await _ask(shop, measures=["calls"], by=["outcome"], dates="last_60_days")
    async with tenant_session(shop.id) as session:
        panel = await performance(
            session, window=(window.start_at, window.end_at), test_calls=False
        )
    keyed = {f"{row['source'][0]}:{row['key']}": row["calls"] for row in panel["business_outcomes"]}
    assert {m.key: found.cell("calls", m.key).value for m in found.members[0]} == keyed
    assert "Booked a visit" in _by(found, "calls")


async def test_a_campaigns_people_goal_and_opt_outs_are_its_results(shop: Account) -> None:
    """D-913: a person counts once, by their latest answered call."""
    found = await _ask(
        shop,
        measures=["people", "people_answered", "campaign_goal_met", "opt_outs"],
        by=["campaign"],
        dates="all",
    )
    credit = await _ask(shop, measures=["spent", "calls"], by=["campaign"], dates="all")
    ended = await _ask(
        shop,
        measures=["people_answered"],
        by=["outcome"],
        dates="all",
        where={"campaign": ["Diwali offer"]},
    )
    sizes = await _ask(
        shop,
        measures=["people_answered"],
        by=["detail"],
        detail="size wanted",
        dates="all",
        where={"campaign": ["Diwali offer"]},
    )
    async with tenant_session(shop.id) as session:
        for campaign in (shop.diwali, shop.arrivals):
            screen = await results.summary(session, campaign_id=campaign, include_spend=True)
            key = str(campaign)
            assert found.cell("people", key).value == screen["tried"]
            assert found.cell("people_answered", key).value == screen["people_answered"]
            assert found.cell("opt_outs", key).value == screen["opt_outs"]
            goal = screen["goal"]["reached"] if screen["goal"] else 0
            assert found.cell("campaign_goal_met", key).value == goal
            assert credit.cell("spent", key).value == screen["credits_spent_inr"]
            assert credit.cell("calls", key).value == screen["calls"]
        diwali = await results.summary(session, campaign_id=shop.diwali, include_spend=False)
    assert credit.call_credit_only
    own = {o["label"]: Decimal(o["count"]) for o in diwali["business_outcomes"]}
    assert own and {k: v for k, v in _by(ended, "people_answered").items() if k in own} == own
    [field] = diwali["fields"]
    noted = {v["value"]: Decimal(v["count"]) for v in field["values"] if v["count"]}
    noted["Not noted"] = Decimal(field["not_captured"])
    assert _by(sizes, "people_answered") == noted


async def test_one_campaigns_credit_is_its_own_whether_or_not_it_is_split(shop: Account) -> None:
    """FAILS IF a question narrowed to one campaign answers with all the account's credit."""
    where = {"campaign": ["Diwali offer"]}
    total = await _ask(shop, measures=["spent"], dates="all", where=where)
    monthly = await _ask(shop, measures=["spent"], by=["month"], dates="all", where=where)
    everything = await _ask(shop, measures=["spent"], dates="all")
    async with tenant_session(shop.id) as session:
        screen = await results.summary(session, campaign_id=shop.diwali, include_spend=True)
    assert total.cell("spent").value == screen["credits_spent_inr"]
    assert sum(v or 0 for v in _by(monthly, "spent").values()) == screen["credits_spent_inr"]
    assert total.call_credit_only and "calls themselves took" in data_answer.counted(total)
    assert (everything.cell("spent").value or 0) > (total.cell("spent").value or 0)


async def test_costs_are_billings_cost_per_result(shop: Account) -> None:
    found = await _ask(
        shop,
        measures=["cost_per_answered", "cost_per_lead", "cost_per_goal", "goal_calls"],
        dates="last_30_days",
    )
    async with tenant_session(shop.id) as session:
        cost = await proof.cost_window(session, tenant_id=shop.id, days=30, today=_today_ist())
    assert cost.goals_reached > 0
    assert found.cell("cost_per_answered").value == cost.per_answered_call_inr
    assert found.cell("cost_per_lead").value == cost.per_lead_inr
    assert found.cell("cost_per_goal").value == cost.per_goal_inr
    assert found.cell("goal_calls").value == cost.goals_reached


async def test_credit_by_agent_is_billings_split(shop: Account) -> None:
    today = _today_ist()
    found = await _ask(shop, measures=["spent"], by=["agent"], dates="last_40_days")
    async with tenant_session(shop.id) as session:
        series = await spend_series(
            session, tenant_id=shop.id, start=today - timedelta(days=39), end=today
        )
    split = {str(a.agent_id): a.calls_inr for a in series.by_agent if a.agent_id is not None}
    assert {m.key: found.cell("spent", m.key).value for m in found.members[0]} == split


async def test_a_noted_detail_narrows_to_the_same_calls_it_splits(shop: Account) -> None:
    split = await _ask(shop, measures=["calls"], by=["detail"], detail="size", dates="last_69_days")
    named = {k: v for k, v in _by(split, "calls").items() if v and k in {"Small", "Large"}}
    assert named, _by(split, "calls")
    for size, calls in named.items():
        only = await _ask(
            shop,
            measures=["calls"],
            dates="last_69_days",
            detail="size",
            where={"detail": [size]},
        )
        assert only.cell("calls").value == calls


async def test_people_on_record_are_narrowed_by_the_campaign_or_line_they_were_on(
    shop: Account,
) -> None:
    async def people(**where: Any) -> Decimal:
        found = await _ask(shop, measures=["contacts"], dates="last_60_days", where=where)
        return found.cell("contacts").value or Decimal(0)

    assert 0 < await people(campaign=["diwali"]) < await people()
    assert 0 < await people(line=["front desk"]) < await people()
    with pytest.raises(DataQueryError, match="People on record cannot be narrowed by language"):
        await people(language=["Telugu"])


async def test_people_on_record_by_stage_are_the_leads_screens(shop: Account) -> None:
    window = analytics.resolve_window(days=60, to=None)
    found = await _ask(shop, measures=["contacts"], by=["stage"], dates="last_60_days")
    sources = await _ask(shop, measures=["contacts"], by=["source"], dates="last_60_days")
    async with tenant_session(shop.id) as session:
        scope = await crm_lens.resolve_lead_scope(
            session, LeadLensIn(created_from=window.start, created_to=window.end)
        )
        page = await crm.list_leads_page(session, limit=1, more=scope.more)
        groups = await crm.lead_groups(session, by="source", more=scope.more)
    shown = {k: v for k, v in page.status_counts.items() if v}
    assert {m.key: found.cell("contacts", m.key).value for m in found.members[0]} == shown
    assert {m.key: sources.cell("contacts", m.key).value for m in sources.members[0]} == {
        key: n for key, _label, n in groups.groups
    }


async def test_call_backs_and_calls_cut_short_are_the_rows_themselves(shop: Account) -> None:
    found = await _ask(shop, measures=["callbacks", "callbacks_kept"], dates="last_69_days")
    cut = await _ask(shop, measures=["cut_short", "not_known", "mistakes"], dates="last_69_days")
    async with tenant_session(shop.id) as session:
        booked, kept = (
            await session.execute(
                text(
                    "SELECT count(*), count(*) FILTER (WHERE s.status = 'completed') "
                    "FROM scheduled_callbacks s JOIN calls c ON c.id = s.source_call_id "
                    "WHERE NOT (c.trial_call OR c.paid_test_call)"
                )
            )
        ).one()
    assert booked > kept > 0
    assert (found.cell("callbacks").value, found.cell("callbacks_kept").value) == (booked, kept)
    assert (cut.cell("cut_short").value or 0) > 0


# --- what only this tool can say -----------------------------------------------------------


async def test_two_campaigns_by_hour_with_the_difference_worked_out(shop: Account) -> None:
    """The question the founder's test could not ask."""
    found = await _ask(
        shop, measures=["answer_rate"], by=["campaign", "hour"], dates="last_69_days"
    )
    assert found.dims == ("hour", "campaign")
    [table] = data_answer.tables(found)
    first, second = found.members[1]
    assert [c.label for c in table.columns] == [
        "Hour of day",
        first.label,
        second.label,
        f"Difference ({first.label} less {second.label})",
        "All",
    ]
    rang = [m for m in found.members[0] if found.cell("answer_rate", m.key).whole]
    assert [row[0].text for row in table.rows] == [*(m.label for m in rang), "All"]
    for member, row in zip(rang, table.rows, strict=False):
        a, b = (found.cell("answer_rate", member.key, g.key).value for g in (first, second))
        assert row[3].bare == ("-" if a is None or b is None else format(a - b, "f"))
    async with tenant_session(shop.id) as session:
        for group, campaign in ((first, shop.diwali), (second, shop.arrivals)):
            if group.key != str(campaign):
                campaign = shop.arrivals if campaign == shop.diwali else shop.diwali
            band = await analytics.stats(
                session,
                window=analytics.resolve_window(days=69, to=None),
                agent_id=None,
                test_calls=False,
                narrow=analytics.Narrowing(campaign_id=campaign),
            )
            rate = next(m.value for m in band.metrics if m.key == "answer_rate_pct")
            assert found.cell("answer_rate", None, group.key).value == rate
    assert found.left_out["calls"] > 0


async def test_a_total_counts_a_person_once_whatever_the_groups_add_up_to(shop: Account) -> None:
    found = await _ask(shop, measures=["people"], by=["campaign"], dates="last_69_days")
    split = sum(v or 0 for v in _by(found, "people").values())
    assert found.cell("people").value is not None
    assert split > (found.cell("people").value or 0)


async def test_later_tries_are_counted_from_the_first_call_ever(shop: Account) -> None:
    whole = await _ask(shop, measures=["calls"], by=["try"], dates="all")
    late = await _ask(shop, measures=["calls"], by=["try"], dates="last_7_days")
    async with tenant_session(shop.id) as session:
        firsts = await session.scalar(
            text(
                "SELECT count(DISTINCT (campaign_id, to_e164)) FROM calls "
                "WHERE campaign_id IS NOT NULL"
            )
        )
    assert whole.members[0][0].label == "1st call"
    assert whole.cell("calls", "1").value == firsts
    assert any(int(m.key) > 1 for m in late.members[0])


async def test_filters_narrow_by_hour_weekday_outcome_stage_language_and_list(
    shop: Account,
) -> None:
    async def n(**where: Any) -> Decimal:
        found = await _ask(shop, measures=["calls"], dates="last_69_days", where=where)
        return found.cell("calls").value or Decimal(0)

    everything = await n()
    assert await n(hours="18-24") + await n(hours="0-18") == everything
    assert await n(hours="22-6") == await n(hours="22-24") + await n(hours="0-6")
    assert (
        await n(weekday=["sat", "sun"]) + (await n(weekday=["mon", "tue", "wed", "thu", "fri"]))
        == everything
    )
    assert await n(direction="inbound") + await n(direction="outbound") == everything
    assert 0 < await n(outcome=["Booked a visit"]) < everything
    assert await n(outcome=["no answer", "busy"]) == await n(outcome=["busy"]) + await n(
        outcome=["no_answer"]
    )
    assert 0 < await n(stage=["goal reached"]) < everything
    assert await n(language=["Telugu"]) > 0
    listed = await _ask(
        shop, measures=["calls"], by=["list"], dates="last_69_days", where={"campaign": ["diwali"]}
    )
    assert await n(list=["visitors"]) == _by(listed, "calls")["Visitors"]


async def test_every_measure_goes_with_every_split_or_says_what_does(shop: Account) -> None:
    ran = 0
    for measure in MEASURES:
        for dim in DIMENSIONS:
            query = {
                "measures": [measure],
                "by": [dim],
                "dates": "last_60_days",
                "detail": "size" if dim == "detail" else None,
            }
            try:
                found = await _ask(shop, **query)
            except DataQueryError as refused:
                assert "can be split by" in refused.reason
                continue
            ran += 1
            assert len(found.members[0]) <= MAX_ROWS
            data_answer.answer_text(found, shown=True, pin_hint=True)
            data_answer.answer_spec(found)
    assert ran > len(MEASURES) * len(DIMENSIONS) * 0.7


async def test_two_splits_of_every_kind_run(shop: Account) -> None:
    for pair in (
        ("campaign", "outcome"),
        ("month", "agent"),
        ("weekday", "campaign"),
        ("agent", "language"),
        ("campaign", "try"),
        ("mood", "direction"),
        ("detail", "campaign"),
    ):
        found = await _ask(
            shop,
            measures=["people_answered", "conversion_rate"],
            by=list(pair),
            dates="last_60_days",
            detail="size" if "detail" in pair else None,
        )
        spec = data_answer.answer_spec(found)
        assert all(len(row) == len(spec.columns) for row in spec.rows)
        assert len(spec.columns) > len(found.members[1]) + 1


# --- who may see it, and whose it is ---------------------------------------------------------


async def test_another_account_sees_nothing_of_this_one(shop: Account) -> None:
    other = await make_account(calls=0)
    for measures in (["calls", "people", "leads", "contacts"], ["callbacks", "opt_outs", "spent"]):
        found = await _ask(other, measures=measures, dates="last_30_days", by=None)
        # The other account has its own two calls at the month's end and the one going on.
        assert (found.cells[((None, None), measures[0])].value or 0) <= 3  # type: ignore[index]
    with pytest.raises(DataQueryError, match="No agent is called"):
        await _ask(other, measures=["calls"], where={"agent": [str(shop.agent)]})


def _context(account: Account, role: str) -> tools.ToolContext:
    return tools.ToolContext(tenant_id=account.id, role=role, user_id=uuid.uuid4())


async def _tool(account: Account, role: str = "owner", **args: Any) -> str:
    return await tools.run_read_tool(
        DATA_CHART,
        json.dumps(args),
        context=_context(account, role),
        registry={DATA_CHART: ask_data.DATA_QUERY},
    )


async def test_staff_are_told_who_to_ask_about_money_and_get_the_rest(shop: Account) -> None:
    refused = await _tool(shop, "staff", measures=["cost_per_lead"], dates="last_month")
    assert "do not have permission" in refused and "Cost per interested person" in refused
    assert "₹" not in refused
    allowed = await _tool(shop, "staff", measures=["calls", "leads"], dates="last_60_days")
    assert allowed.startswith("Calls and interested people.")
    with pytest.raises(charts.ChartRefusedError, match="permission"):
        async with tenant_session(shop.id) as session:
            await charts.build_in(
                session,
                _context(shop, "staff"),
                DATA_CHART,
                {"ask": {"measures": ["spent"], "by": ["week"]}},
                "client",
            )


# --- what the model reads --------------------------------------------------------------------


async def test_every_figure_the_model_is_given_may_be_quoted(shop: Account) -> None:
    """The differences and percentages are the server's, so an answer that gives them passes the
    check that refuses invented ones."""
    said = await _tool(
        shop,
        measures=["answer_rate", "spent"],
        by=["campaign"],
        dates="last_30_days",
        compare="previous",
    )
    rows = [line.split(" | ") for line in said.splitlines() if " | " in line]
    assert rows[0][0] == "Campaign" and "Answer rate (%) change" in rows[0]
    diwali = next(row for row in rows if row[0] == "Diwali offer")
    keys = grounding.grounding_keys([said])
    assert not grounding.ungrounded_numbers(" ".join(diwali), keys)
    assert grounding.ungrounded_numbers("a rate of 1234.5%", keys)
    assert "+9198" not in said and "A person" not in said


async def test_a_rate_over_a_few_calls_is_marked(
    shop: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    query = {"measures": ["answer_rate"], "by": ["direction", "agent"], "dates": "last_7_days"}
    said = await _tool(shop, **query)
    assert "oo few to judge by" in said and " few" in said
    many = await _tool(shop, measures=["answer_rate"], by=["weekday", "hour"])
    assert "of these rest on fewer than 20, too few to judge by." in many
    monkeypatch.setattr(get_settings(), "pip_data_small_sample", 1)
    assert "oo few to judge by" not in await _tool(shop, **query)


async def test_nothing_counted_says_which_days(shop: Account) -> None:
    said = await _tool(shop, measures=["calls"], dates="2024-01-01..2024-01-31")
    assert "1 to 31 Jan 2024" in said and "Nothing was counted" in said


async def test_more_groups_than_shown_says_so(shop: Account) -> None:
    found = await _ask(shop, measures=["calls"], by=["outcome"], dates="last_60_days", top=2)
    assert len(found.members[0]) == 2 < found.found[0]
    assert f"2 of {found.found[0]} shown" in data_answer.counted(found)
    lowest = await _ask(
        shop, measures=["calls"], by=["outcome"], dates="last_60_days", top=2, sort="lowest"
    )
    assert (lowest.cell("calls", lowest.members[0][0].key).value or 0) <= (
        found.cell("calls", found.members[0][0].key).value or 0
    )


async def test_a_count_that_runs_too_long_asks_for_fewer_days(
    shop: Account, monkeypatch: pytest.MonkeyPatch
) -> None:
    from apps.api.analytics import data_figures

    async def slow(session: Any, **_: Any) -> Any:
        await session.execute(text("SELECT pg_sleep(5)"))

    monkeypatch.setattr(get_settings(), "pip_data_timeout_ms", 500)
    monkeypatch.setattr(data_figures, "_read", slow)
    said = await _tool(shop, measures=["calls"])
    assert "Ask about fewer days" in said


# --- names -------------------------------------------------------------------------------------


async def test_a_name_that_fits_nothing_or_two_comes_back_with_the_near_ones(
    shop: Account,
) -> None:
    for where, told in (
        ({"campaign": ["Divali ofer"]}, "The nearest: “Diwali offer”"),
        ({"campaign": ["a"]}, "2 campaigns have “a” in the name"),
        ({"outcome": ["exploded"]}, "Booked a visit"),
        ({"stage": ["maybe"]}, "Goal reached"),
        ({"language": ["Klingon"]}, "not a language"),
    ):
        with pytest.raises(DataQueryError, match=told):
            await _ask(shop, measures=["calls"], where=where)
    with pytest.raises(DataQueryError, match="which noted detail"):
        await _ask(shop, measures=["calls"], by=["detail"])


async def test_a_named_campaign_with_no_calls_is_a_nought_not_a_gap(shop: Account) -> None:
    found = await _ask(
        shop,
        measures=["calls"],
        by=["campaign"],
        dates="2024-01-01..2024-01-31",
        where={"campaign": ["diwali", "arrivals"]},
    )
    assert _by(found, "calls") == {"Diwali offer": 0, "New arrivals": 0}


# --- the card and the pin ------------------------------------------------------------------------


async def test_the_chart_follows_the_question(shop: Account) -> None:
    async def spec(**query: Any) -> ChartSpec:
        return data_answer.answer_spec(await _ask(shop, **{"dates": "last_60_days", **query}))

    line = await spec(measures=["calls", "answered"], by=["week"])
    assert (line.kind, len(line.series), line.x and line.x.bucket) == ("line", 2, "week")
    # The first week is cut by the days asked for, and says the day it was cut at.
    assert line.x is not None and line.x.labels[0] == str(line.window_from)
    pair = await spec(measures=["answer_rate"], by=["hour", "campaign"])
    assert (pair.kind, pair.unit, len(pair.series)) == ("bar", "percent", 2)
    bar = await spec(measures=["leads"], by=["campaign"])
    assert bar.x is not None and (bar.kind, bar.x.bucket) == ("bar", "category")
    before = await spec(measures=["calls"], by=["weekday"], compare="previous")
    assert [s.key for s in before.series] == ["calls", "before"]
    number = await _ask(shop, measures=["calls"], dates="last_60_days")
    assert data_answer.answer_spec(number).kind == "number"
    assert not data_answer.worth_showing(number)
    for built in (line, pair, bar, before):
        assert built.x is not None
        assert all(len(s.values) == len(built.x.labels) for s in built.series)
        assert built.columns and built.rows and built.chart == DATA_CHART


async def test_a_pinned_answer_is_asked_again_and_outlives_a_new_name(shop: Account) -> None:
    query = {"measures": ["calls"], "by": ["week"], "where": {"campaign": ["Diwali offer"]}}
    said = await _tool(shop, dates="last_60_days", **query)
    handle = said.split(" ask=")[1]
    async with tenant_session(shop.id) as session:
        row = await pins.add_pin(
            session, "client", tenant_id=shop.id, created_by=None, chart=DATA_CHART,
            args={"ask": json.loads(handle)}, title="Diwali by week",
        )  # fmt: skip
        [stored] = [p for p in await pins.list_pins(session, "client") if p.id == row.id]
        assert stored.args.ask is not None
        assert stored.args.ask.where.campaign == (str(shop.diwali),)
        await session.execute(
            text("UPDATE campaigns SET name = 'Festive offer' WHERE id = :id"), {"id": shop.diwali}
        )
        spec = await charts.build_in(
            session, _context(shop, "owner"), row.chart, stored.args.model_dump(), "client"
        )
        await session.execute(
            text("UPDATE campaigns SET name = 'Diwali offer' WHERE id = :id"), {"id": shop.diwali}
        )
    assert "campaign Festive offer" in spec.counted
    assert sum(Decimal(v) for v in spec.series[0].values) == Decimal(spec.total or 0) > 0


async def test_a_card_whose_question_cannot_be_read_says_so(shop: Account) -> None:
    for raw in ({}, {"ask": {"measures": ["profit"]}}):
        with pytest.raises(charts.ChartRefusedError, match="can no longer be read"):
            async with tenant_session(shop.id) as session:
                await charts.build_in(session, _context(shop, "owner"), DATA_CHART, raw, "client")


@pytest.mark.parametrize("said", ["all", "All"])
async def test_all_time_starts_with_the_first_of_what_is_counted(said: str) -> None:
    """People are put on the list, and credit is spent on a number, before the first call."""
    tenant, _slug, _token = await _make_tenant()
    today = _today_ist()
    added, spent, called = (_ist(today - timedelta(days=d), 12) for d in (40, 30, 3))
    async with tenant_session(tenant) as session:
        agent = await _agent(session)
        await put(
            session, tenant, "leads", agent_id=agent, phone_e164="+919800000001", name="A person",
            source="manual", status="new", created_at=added, data={},
        )  # fmt: skip
        await put(
            session, tenant, "calls", agent_id=agent, status="no_answer", direction="outbound",
            engine_call_id=f"dq-{uuid.uuid4().hex}", to_e164="+919800000001", started_at=called,
            created_at=called,
        )  # fmt: skip
        await put(
            session, tenant, "credit_ledger", delta=Decimal("-250"), reason="usage",
            balance_after=Decimal("750"), occurred_at=spent, meta={},
        )  # fmt: skip

        async def total(measure: str) -> tuple[Decimal | None, date]:
            query = ask_data.read_query({"measures": [measure], "dates": said})
            found = await answer(session, tenant_id=tenant, query=query)
            return found.cell(query.measures[0]).value, found.window.start

        # And the one every new account starts with.
        assert await total("contacts") == (Decimal(2), today - timedelta(days=40))
        assert await total("spent") == (Decimal("250.00"), today - timedelta(days=30))
        assert await total("calls") == (Decimal(1), today - timedelta(days=3))


# --- what people ask ----------------------------------------------------------------------------

QUESTIONS = json.loads(
    (Path(__file__).parent / "fixtures" / "pip_data_questions.json").read_text("utf-8")
)["questions"]


@pytest.mark.parametrize("asked", QUESTIONS, ids=[str(n) for n in range(len(QUESTIONS))])
async def test_what_people_ask_can_be_said_and_is_answered(
    shop: Account, asked: dict[str, Any]
) -> None:
    """The model writes these through the area tool, so they pass its check as well as ours."""
    call = chat.ToolCall(
        id="1",
        name="reports_find",
        arguments=json.dumps({"action": DATA_CHART, "args": asked["query"]}),
    )
    resolved = service.area_surface().resolve(call)
    said = await tools.run_read_tool(
        resolved.name,
        resolved.arguments,
        context=_context(shop, "owner"),
        registry=service._read_tool_registry("client"),
    )
    assert "Not counted" not in said and "could not be read" not in said, said
    assert "India time" in said


def test_the_set_of_questions_covers_three_languages_and_most_of_the_shape() -> None:
    assert len(QUESTIONS) >= 30
    used = {m for q in QUESTIONS for m in q["query"]["measures"]}
    split = {d for q in QUESTIONS for d in q["query"].get("by", [])}
    assert len(used) > len(MEASURES) * 0.75 and len(split) > len(DIMENSIONS) * 0.75
    assert any("\u0c00" <= c <= "\u0c7f" for q in QUESTIONS for c in q["question"])
    assert any("\u0900" <= c <= "\u097f" for q in QUESTIONS for c in q["question"])


# --- the words, without a database ---------------------------------------------------------------


@pytest.mark.parametrize(
    ("now", "before", "unit", "text"),
    [
        ("12", "10", "count", "+2 (+20.0%)"),
        ("9", "12", "count", "-3 (-25.0%)"),
        ("5", "5", "count", "0"),
        ("5", "0", "count", "+5"),
        ("41.2", "38.0", "percent", "+3.2 points"),
        ("30.0", "38.5", "percent", "-8.5 points"),
        ("1250.50", "2000.00", "inr", "-₹749.50 (-37.5%)"),
    ],
)
def test_a_change_says_which_way_and_by_how_much(
    now: str, before: str, unit: Any, text: str
) -> None:
    change = data_answer.change(Cell(Decimal(now)), Cell(Decimal(before)), unit)
    assert change.text == text


# --- days, without a database --------------------------------------------------------------------

TODAY = date(2026, 12, 28)  # a Monday


@pytest.mark.parametrize(
    ("said", "start", "end"),
    [
        ("today", date(2026, 12, 28), date(2026, 12, 28)),
        ("Yesterday", date(2026, 12, 27), date(2026, 12, 27)),
        ("this week", date(2026, 12, 28), date(2026, 12, 28)),
        ("last_week", date(2026, 12, 21), date(2026, 12, 27)),
        ("this_month", date(2026, 12, 1), date(2026, 12, 28)),
        ("last month", date(2026, 11, 1), date(2026, 11, 30)),
        ("last_year", date(2025, 1, 1), date(2025, 12, 31)),
        ("last 7 days", date(2026, 12, 22), date(2026, 12, 28)),
        ("2026-02", date(2026, 2, 1), date(2026, 2, 28)),
        ("2026-12", date(2026, 12, 1), date(2026, 12, 28)),
        ("2026-10-28..2026-11-03", date(2026, 10, 28), date(2026, 11, 3)),
        ("2026-10-28 to 2026-11-03", date(2026, 10, 28), date(2026, 11, 3)),
    ],
)
def test_the_days_a_phrase_means(said: str, start: date, end: date) -> None:
    assert resolve_days(said, today=TODAY).window == Window(start, end)


@pytest.mark.parametrize(
    "said",
    ["fortnight", "2026-13", "2026-02-30", "2027-01", "2026-11-03..2026-10-28", "last_0_days"],
)
def test_days_that_are_not_days_are_refused(said: str) -> None:
    with pytest.raises(DataQueryError):
        resolve_days(said, today=TODAY)


@pytest.mark.parametrize(
    ("said", "before"),
    [
        ("last_month", Window(date(2026, 10, 1), date(2026, 10, 31))),
        ("this_month", Window(date(2026, 11, 1), date(2026, 11, 28))),
        ("this_week", Window(date(2026, 12, 21), date(2026, 12, 21))),
        ("last_week", Window(date(2026, 12, 14), date(2026, 12, 20))),
        ("last_7_days", Window(date(2026, 12, 15), date(2026, 12, 21))),
        ("2026-03", Window(date(2026, 2, 1), date(2026, 2, 28))),
    ],
)
def test_what_comes_before_a_stretch(said: str, before: Window) -> None:
    assert days_before(said, resolve_days(said, today=TODAY).window) == before


def test_the_31st_of_a_month_has_no_31st_before_it() -> None:
    window = resolve_days("this_month", today=date(2026, 3, 31)).window
    assert days_before("this_month", window) == Window(date(2026, 2, 1), date(2026, 2, 28))


def test_hours_run_over_midnight() -> None:
    assert hours_of("22-2") == (22, 23, 0, 1)
    assert hours_of("18-24") == (18, 19, 20, 21, 22, 23)
    for bad in ("9", "9-9", "25-3"):
        with pytest.raises(DataQueryError):
            hours_of(bad)


def test_a_question_the_shape_does_not_take_is_told_what_does() -> None:
    for raw, told in (
        ({"measures": ["profit"]}, "Measures are calls"),
        ({"measures": ["calls"], "by": ["moon"]}, "It can be split by hour"),
        ({}, "measures"),
        ({"measures": ["calls"], "where": {"phone": ["1"]}}, "phone"),
    ):
        with pytest.raises(DataQueryError, match=told):
            ask_data.read_query(raw)
    assert ask_data.read_query({"measures": "calls", "by": "hour"}) == DataQuery(
        measures=("calls",), by=("hour",)
    )


def test_every_measure_says_who_may_see_it_and_how_it_is_counted() -> None:
    assert set(MEASURE_DEFS) == set(MEASURES)
    money = {m for m in MEASURES if MEASURE_DEFS[m].unit == "inr"}
    assert money == {"spent", "cost_per_answered", "cost_per_lead", "cost_per_goal"}
    assert all(MEASURE_DEFS[m].permission == "billing:read" for m in money)


def test_every_answer_opens_a_screen_that_exists() -> None:
    screens = {screen.route.removeprefix("/c/{slug}"): screen.name for screen in CLIENT_SCREENS}
    for source, opens in data_answer.OPENS.items():
        assert screens.get(opens.path) == opens.screen, source
