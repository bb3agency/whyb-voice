"""The same figure under the same words is the same figure, wherever it is read.

What each screen, Pip and the emails say is compared with a count made here from the calls the
test wrote.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, time, timedelta
from decimal import Decimal
from typing import Any

import pytest
from apps.api.admin import service as admin_service
from apps.api.agents.business_hours import DAYS
from apps.api.analytics import data_figures
from apps.api.analytics import service as analytics
from apps.api.analytics.window import last_days
from apps.api.billing.plans import IST
from apps.api.callbacks import service as callbacks
from apps.api.campaigns import account_improve, improve_needs, results, weekly_summary
from apps.api.campaigns import service as campaigns
from apps.api.compliance.caller_ref import ANONYMIZED_PREFIX
from apps.api.copilot import ask_data, charts, console_reads, context, notes, tools
from apps.api.copilot.chart_spec import ChartArgs, ChartSpec
from apps.api.core.shares import percent_tenths, percent_words, rounded_seconds
from apps.api.crm import attention
from apps.api.crm import service as crm
from apps.api.crm.lens import LeadRowFilters
from apps.api.crm.performance import performance
from apps.api.db.base import uuid7
from apps.api.db.session import admin_session, tenant_session
from apps.api.follow_ups import service as follow_ups
from apps.api.notifications import campaign_finished, daily_summary
from apps.api.tenancy.caller_words import CallerWords
from apps.api.tenancy.setup_nudges import setup_nudges
from apps.workers import insight_check
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.analytics_test import _agent, _ist, _today_ist
from tests.api_security_test import _make_tenant

pytestmark = [pytest.mark.rls]


async def _put(session: AsyncSession, table: str, **row: Any) -> uuid.UUID:
    """One row of the session's own account."""
    row = {"id": uuid7(), **row}
    names = ", ".join(row)
    await session.execute(
        text(
            f"INSERT INTO {table} (tenant_id, {names}) VALUES "
            "((SELECT tenant_id FROM agents LIMIT 1), "
            f"{', '.join(':' + name for name in row)})"
        ),
        row,
    )
    return uuid.UUID(str(row["id"]))


async def _call(session: AsyncSession, at: datetime | None = None, **column: Any) -> uuid.UUID:
    """A completed one-minute incoming call an hour ago, or what `column` says instead."""
    moment = at or datetime.now(UTC) - timedelta(hours=1)
    return await _put(
        session,
        "calls",
        **{
            "agent_id": await _agent(session),
            "engine_call_id": f"one-{uuid.uuid4().hex}",
            "direction": "inbound",
            "status": "completed",
            "started_at": moment,
            "created_at": moment,
            "duration_s": 60,
            **column,
        },
    )


async def _stat(session: AsyncSession, key: str, *, days: int = 7) -> int:
    band = await analytics.stats(
        session,
        window=analytics.resolve_window(days=days, to=None),
        agent_id=None,
        test_calls=False,
    )
    return next(int(m.value or 0) for m in band.metrics if m.key == key)


async def test_the_last_seven_days_are_the_same_days_on_every_screen() -> None:
    """A call a minute short of 168 hours ago was in Pip's week, the operator's and half the home
    screen's, and in none of the figures beside them."""
    tenant_id, _slug, _token = await _make_tenant()
    today = _today_ist()
    now = datetime.now(UTC)
    calls = [
        now - timedelta(days=7) + timedelta(minutes=1),
        _ist(today - timedelta(days=6), 0),
        _ist(today - timedelta(days=7), 23, 59),
        now - timedelta(minutes=1),
    ]
    async with tenant_session(tenant_id) as session:
        for at in calls:
            await _call(session, at, outcome_tag="answered", sentiment="positive")
        await _call(session, paid_test_call=True, direction="outbound")
        first = analytics.resolve_window(days=7, to=None).start_at
        counted = sum(at >= first for at in calls)
        assert counted in (2, 3)

        home = await crm.dashboard(session)
        assert sum(day.total for day in home.daily_7d) == counted
        assert await _stat(session, "calls") == counted
        assert home.calls_7d == counted
        assert home.calls_connected_7d == counted
        assert home.outcome_split == {"answered": counted}
        assert home.sentiment_split == {"positive": counted}
        assert home.calls_prev_7d == len(calls) - counted
        assert (await context._read_counts(session)).calls_last_7_days == counted
    async with admin_session() as session:
        [row] = await admin_service.tenant_overview(session, tenant_id=tenant_id)
        assert row["calls_7d"] == counted


# --- a part of a whole --------------------------------------------------------------------------


def test_some_is_never_none_and_not_all_is_never_all() -> None:
    assert [percent_words(part, 400) for part in (0, 1, 2, 200, 398, 399, 400)] == [
        "0%",
        "under 1%",
        "1%",
        "50%",
        "over 99%",
        "over 99%",
        "100%",
    ]
    assert percent_words(1, 8) == "13%"
    assert percent_tenths(1, 100_000) == Decimal("0.1")
    assert percent_tenths(99_999, 100_000) == Decimal("99.9")
    assert percent_tenths(100, 100) == Decimal("100.0")
    assert [rounded_seconds(x) for x in (None, Decimal("61.5"), Decimal("61.49"))] == [None, 62, 61]


async def test_one_average_call_is_one_length_on_every_screen() -> None:
    """60 and 63 seconds: "1:02" on the tiles, and 61 s to Pip beside them."""
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        await _call(session, duration_s=60)
        await _call(session, duration_s=63)
        assert await _stat(session, "avg_duration_s") == 62
        assert (await crm.dashboard(session)).avg_duration_s_7d == 62
        assert (await performance(session, days=7))["avg_duration_s"] == 62


# --- Pip ----------------------------------------------------------------------------------------


def _asked(tenant_id: uuid.UUID) -> tools.ToolContext:
    return tools.ToolContext(tenant_id=tenant_id, role="owner")


async def test_pips_snapshot_is_the_performance_screens_period() -> None:
    """It counted the owner's own test calls, and part of a day more than the days it named."""
    tenant_id, _slug, _token = await _make_tenant()
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        for _ in range(399):
            await _call(session, now - timedelta(minutes=1))
        await _call(session, now - timedelta(minutes=1), status="no_answer", duration_s=None)
        await _call(session, now - timedelta(minutes=1), paid_test_call=True)
        edge = now - timedelta(days=7) + timedelta(minutes=1)
        await _call(session, edge)
        counted = 400 + (edge >= analytics.resolve_window(days=7, to=None).start_at)
        assert await _stat(session, "calls") == counted
        said = await tools._business_snapshot(session, _asked(tenant_id), {"days": 7})
    assert f"{counted} calls, {counted - 1} connected (over 99% of calls)." in said


async def _chart(session: AsyncSession, tenant_id: uuid.UUID, build: Any) -> ChartSpec:
    spec: ChartSpec = await build(session, _asked(tenant_id), ChartArgs(days=7))
    return spec


async def test_a_call_still_on_the_phone_is_not_a_missed_one() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        campaign = await _put(
            session,
            "campaigns",
            agent_id=agent_id,
            name="Reminders",
            classification="service",
            status="running",
        )
        now = datetime.now(UTC)
        await _call(session, now, campaign_id=campaign)
        await _call(session, now, campaign_id=campaign, status="busy", duration_s=None)
        await _call(session, now, campaign_id=campaign, status="in_progress", duration_s=None)
        home = await crm.dashboard(session)
        assert (home.calls_connected_7d, home.calls_not_connected_7d) == (1, 1)
        both = await _chart(session, tenant_id, charts._answered_vs_missed)
        assert both.series[0].values == ["1", "1"]
        assert both.total == "3"
        assert both.counted.endswith("1 still on the phone is in neither.")
        for build in (charts._calls_by_day, charts._calls_by_agent, charts._campaign_progress):
            spec = await _chart(session, tenant_id, build)
            assert [sum(int(v) for v in line.values) for line in spec.series] == [1, 1], spec.chart


# --- how often people pick up -------------------------------------------------------------------


def _last_week(hours: int = 0) -> datetime:
    today = _today_ist()
    monday = today - timedelta(days=today.weekday() + 7)
    return datetime.combine(monday, time(12), tzinfo=IST) + timedelta(hours=hours)


async def test_the_weeks_note_counts_answered_calls_as_performance_does() -> None:
    """Five of forty were never read and five were cut short by us: the note said thirty were
    answered where Performance said forty, and not a word of why."""
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        for n in range(40):
            await _call(
                session,
                _last_week(n % 24),
                direction="outbound",
                from_e164="+914012345678",
                to_e164=f"+9198400{n:05d}",
                outcome_tag=None if n < 5 else "needs_you" if n < 10 else "answered",
                ending='{"cut_short": true}' if 5 <= n < 10 else None,
            )
        figures = await weekly_summary.week_figures(session, datetime.now(UTC))
        week = analytics.Window(
            start=_last_week().date(), end=_last_week().date() + timedelta(days=6)
        )
        shown = await analytics.timeline(session, window=week, agent_id=None, test_calls=False)
        numbers = await account_improve.number_health(session)
    assert (shown.calls, shown.answered) == (40, 40)
    assert (figures.calls, figures.answered, figures.cut_short) == (40, 35, 5)
    assert "35 were answered. We cut 5 calls short." in weekly_summary.composed_summary(figures)
    # A number is judged by who picks up. Our own bad day read as "answered far less than before".
    assert sum(week.answered for week in numbers[0].weeks) == 40


def test_the_weeks_note_never_says_nobody_when_somebody_did() -> None:
    figures = weekly_summary.WeekFigures(
        week_start="2026-12-21",
        calls=400,
        answered=1,
        answer_rate=0.0025,
        drop_off_step=None,
        drop_off_lost=0,
        goals=0,
        fixes=0,
        best_name="Reminders",
        best_goal_rate=0.9975,
        outgoing_placed=400,
        outgoing_answered=1,
        answer_rate_pct=0,
        best_answered=400,
        best_goals=399,
        best_goal_rate_pct=100,
    )
    said = weekly_summary.composed_summary(figures)
    assert "under 1% of 400 outgoing calls were picked up" in said.lower()
    assert "its goal on over 99% of its 400 answered calls" in said
    assert (
        insight_check.problems(
            said,
            weekly_summary.insight_facts(figures),
            required=weekly_summary.REQUIRED_FACTS,
            pairs=weekly_summary.PAIRED_FACTS,
        )
        == []
    )


# --- one campaign -------------------------------------------------------------------------------


async def test_a_stopped_campaign_does_not_forget_whom_it_tried() -> None:
    """Stopped while two people waited for another try: they were counted as never called, and
    those already called fell from four to two."""
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        campaign = await _put(
            session,
            "campaigns",
            agent_id=agent_id,
            name="Reminders",
            classification="service",
            status="running",
        )
        call = await _call(session, campaign_id=campaign, direction="outbound", status="busy")
        for n, (status, attempts, included) in enumerate(
            [
                ("connected", 1, True),
                ("failed", 3, True),
                ("pending", 1, True),
                ("pending", 2, True),
                ("pending", 0, True),
                ("pending", 0, False),
            ]
        ):
            await _put(
                session,
                "campaign_contacts",
                campaign_id=campaign,
                phone_e164=f"+9198450{n:05d}",
                status=status,
                attempts=attempts,
                included=included,
                last_call_id=call if attempts else None,
            )

        async def shown() -> tuple[int, int, int]:
            """People on the list, and of them called and not called, as the page works them out
            (`campaignProgress.ts`), which is what the results count."""
            progress = await campaigns.campaign_progress(session, campaign)
            waiting = progress["contacts"].get("pending", 0) - progress["retries_waiting"]
            found = await results.summary(session, campaign_id=campaign, include_spend=False)
            assert found["contacts"] == progress["total"]
            assert found["tried"] == progress["total"] - waiting
            assert found["outcomes"]["not_called"] == waiting
            return progress["total"], progress["total"] - waiting, waiting

        assert await shown() == (5, 4, 1)
        for ended in ("cancelled", "completed"):
            await session.execute(
                text("UPDATE campaigns SET status = :s WHERE id = :c"), {"s": ended, "c": campaign}
            )
            assert await shown() == (5, 4, 1), ended
        said = await console_reads._campaign_detail(
            session, _asked(tenant_id), {"campaign_id": str(campaign)}
        )
    assert "On the list: 5 people. Not called yet 1;" in said


# --- after hours --------------------------------------------------------------------------------


@pytest.mark.parametrize("own_hours", [True, False])
async def test_after_hours_counts_the_calls_that_were_taken(own_hours: bool) -> None:
    """ "Captured after hours" held calls a campaign placed in the evening and calls nobody
    answered."""
    tenant_id, _slug, _token = await _make_tenant()
    night = _ist(_today_ist() - timedelta(days=1), 2)
    async with tenant_session(tenant_id) as session:
        if own_hours:
            closed = dict.fromkeys(DAYS)
            await _put(session, "business_profiles", hours=json.dumps(closed))
        await _call(session, night)
        await _call(session, night, direction="outbound")
        await _call(session, night, status="no_answer", duration_s=None)
        home = await crm.dashboard(session)
    assert home.after_hours_basis == ("business_hours" if own_hours else "default_window")
    assert home.after_hours_captured_7d == 1


# --- follow-ups ---------------------------------------------------------------------------------


async def test_a_follow_ups_goals_are_the_same_in_its_heading_and_its_results() -> None:
    """A run begun 40 days ago that reached the goal yesterday was in the one and not the other."""
    tenant_id, _slug, _token = await _make_tenant()
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        plan = await _put(session, "follow_ups", name="Ask again", trigger='{"kind": "manual"}')
        version = await _put(
            session,
            "follow_up_versions",
            follow_up_id=plan,
            number=1,
            steps="[]",
            trigger="{}",
            settings="{}",
        )
        for n, begun in enumerate((40, 2)):
            await _put(
                session,
                "follow_up_runs",
                follow_up_id=plan,
                version_id=version,
                phone_e164=f"+9198460{n:05d}",
                status="done",
                step_id="s1",
                trigger_ref=f"t:{n}",
                started_at=now - timedelta(days=begun),
                ended_at=now - timedelta(days=1),
                goal_reached=True,
            )
        heading = (await follow_ups.counts(session, [plan]))[plan]
        tab = await follow_ups.results(session, plan, window=last_days(30))
    assert (heading.done_30d, heading.goal_30d) == (2, 2)
    assert (tab.started, tab.finished, tab.goal_reached) == (1, 2, 2)


# --- the owner's own test calls, and one person who rings twice ---------------------------------


async def _gap(session: AsyncSession, topic: str, calls: list[uuid.UUID]) -> None:
    agent_id = await _agent(session)
    await _put(
        session,
        "knowledge_gaps",
        agent_id=agent_id,
        topic_key=topic,
        topic_label=topic,
        occurrence_count=len(calls),
        call_count=len(calls),
        example_question_redacted="How much is it?",
        example_answer_redacted="I do not know.",
        top_signal="dont_know",
        first_seen_at=datetime.now(UTC),
        last_seen_at=datetime.now(UTC),
        status="open",
    )
    for call in calls:
        await _put(
            session,
            "knowledge_gap_occurrences",
            agent_id=agent_id,
            call_id=call,
            topic_key=topic,
            topic_label=topic,
            question_redacted="How much is it?",
            answer_redacted="I do not know.",
            signal="dont_know",
        )


async def test_a_nudge_counts_callers_once_and_never_the_owner() -> None:
    """One caller who asked the price and about offers, on two calls, was "4 callers asked"."""
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        same = [await _call(session, from_e164="+919847000001") for _ in range(2)]
        other = await _call(session, from_e164="+919847000002")
        owner = await _call(session, paid_test_call=True, direction="outbound")
        await _gap(session, "pricing", [*same, other, owner])
        await _gap(session, "offers", same)
        nudges = await setup_nudges(
            session, tenant_id=tenant_id, open_steps={"services"}, dismissed_at=None
        )
        since = datetime.now(UTC) - timedelta(days=1)
        repeats = await session.execute(
            text(notes._GAP_REPEAT_SQL), {"since": since, "n": 3, "lim": 5}
        )
    assert [n.message.split(" asked")[0] for n in nudges] == ["2 callers"]
    # Asked on three calls of callers, and on one of the owner's own.
    assert [(r.topic_key, r.calls) for r in repeats] == [("pricing", 3)]


async def test_pip_waits_for_the_people_the_home_screen_counts() -> None:
    """The owner tried their agent, reached the goal, and Pip said a person had waited a day."""
    tenant_id, _slug, _token = await _make_tenant()
    now = datetime.now(UTC)
    since = now - timedelta(days=2)
    async with tenant_session(tenant_id) as session:
        for n, test in enumerate((False, True)):
            call = await _call(session, since - timedelta(minutes=5), paid_test_call=test)
            lead = await _put(
                session,
                "leads",
                agent_id=await _agent(session),
                phone_e164=f"+9198480{n:05d}",
                source="inbound_call",
                status="hot",
                status_set_at=since,
            )
            moved = {"status": "hot", "by": "after_call_rules", "call_id": str(call)}
            await _put(
                session,
                "lead_events",
                lead_id=lead,
                type="status_change",
                payload=json.dumps(moved),
                created_at=since,
            )
            await session.execute(
                text("UPDATE leads SET last_call_id = :c WHERE id = :l"), {"c": call, "l": lead}
            )
        assert (await crm.dashboard(session)).hot_leads_open == 1
        assert (await context._read_counts(session)).leads_waiting["hot"] == 1
        assert (await _chart(session, tenant_id, charts._hot_leads)).total == "1"
        [note] = await notes.detect_hot_leads(
            session, now=now, thresholds=notes.Thresholds.from_settings()
        )
    assert note.payload["count"] == 1


async def test_nobody_the_business_booked_itself_waits_for_it() -> None:
    """Home, Improve, Pip and the bell count the same people, and their links list just those."""
    tenant_id, _slug, _token = await _make_tenant()
    since = datetime.now(UTC) - timedelta(days=2)
    async with tenant_session(tenant_id) as session:
        people = {}
        for n, booked in enumerate((None, "call", "typed")):
            call = await _call(session, since - timedelta(minutes=5))
            lead = people[booked] = await _put(
                session,
                "leads",
                agent_id=await _agent(session),
                phone_e164=f"+9198481{n:05d}",
                source="inbound_call",
                status="hot",
                status_set_at=since,
            )
            moved = {"status": "hot", "by": "after_call_rules", "call_id": str(call)}
            await _put(
                session,
                "lead_events",
                lead_id=lead,
                type="status_change",
                payload=json.dumps(moved),
                created_at=since,
            )
            if booked:
                await _put(
                    session,
                    "appointments",
                    lead_id=lead,
                    phone_e164=f"+9198481{n:05d}",
                    source=booked,
                    starts_at=since + timedelta(days=9),
                    ends_at=since + timedelta(days=9, hours=1),
                )
        waiting = {people[None], people["call"]}
        listed = await crm.lead_ids_matching(session, more=LeadRowFilters(waiting=True))
        assert set(listed) == waiting
        assert (await crm.dashboard(session)).hot_leads_open == 2
        cards = await improve_needs.needs_you(session, tenant_id=tenant_id, may=lambda _: True)
        assert [c.people for c in cards if c.kind == "ready"] == [2]
        assert (await context._read_counts(session)).leads_waiting["hot"] == 2
        assert (await attention.hot_leads(session)).total == 2


async def test_a_bookings_own_call_is_not_a_call_back_anywhere() -> None:
    """The Call-backs screen leaves it to its booking, so every count that leads there does."""
    tenant_id, _slug, _token = await _make_tenant()
    now = datetime.now(UTC)
    async with tenant_session(tenant_id) as session:
        for n, source in enumerate(("client-schedule:1", "appointment:x:1:reminder:0")):
            assert await callbacks.book(
                session,
                callback_id=uuid7(),
                tenant_id=tenant_id,
                agent_id=await _agent(session),
                source_call_id=None,
                source_execution_id=source,
                lead_id=None,
                phone_e164=f"+9198482{n:05d}",
                requested_at=now + timedelta(minutes=5),
                booked_at=now,
                note=None,
                language=None,
            )
        assert len(await callbacks.list_callbacks(session, limit=9, open_only=True)) == 1
        summary = await daily_summary.build_summary(
            session, tenant_id=tenant_id, day=now.astimezone(IST).date()
        )
        assert summary.follow_ups_waiting == 1
        cards = await improve_needs.needs_you(session, tenant_id=tenant_id, may=lambda _: True)
        assert [c.people for c in cards if c.kind == "callbacks"] == [1]
        asked = ask_data.read_query({"measures": ["callbacks"], "dates": "last_1_days"})
        told = await data_figures.answer(session, tenant_id=tenant_id, query=asked)
        assert told.cell("callbacks").value == 1


# --- a lakh, and an erased person ---------------------------------------------------------------


def test_a_lakh_is_written_as_a_lakh() -> None:
    """The website says 1,00,000; the emails and the bell said 100,000 or 100000."""
    summary = daily_summary.DailySummary(
        day=_today_ist(),
        business_name="Clinic",
        slug="clinic",
        answered=100_000,
        missed=1_234,
        leads=1,
        hot_leads=0,
        top_hot=(),
        spent_inr=Decimal("0"),
        per_lead_inr=None,
        follow_ups_waiting=0,
    )
    assert daily_summary.email_lines(summary)[0].startswith("1,00,000 calls answered and 1,234 ")
    assert daily_summary.whatsapp_variables(summary)[1:3] == ("1,00,000", "1,234")
    said = campaign_finished.title("Reminders", (150_000, 1, 0), CallerWords(), goal=100_000)
    assert "1,50,000 people called" in said and "1,00,000 reached the goal" in said


async def test_an_erased_person_is_on_no_do_not_call_list() -> None:
    """Their row stays, numberless and blocked, and was counted among the people on a list who
    asked not to be called."""
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        campaign = await _put(
            session,
            "campaigns",
            agent_id=await _agent(session),
            name="Reminders",
            classification="service",
            status="completed",
        )
        for phone in ("+919848000001", f"{ANONYMIZED_PREFIX}0a1b2c3d4e5f"):
            await _put(
                session,
                "campaign_contacts",
                campaign_id=campaign,
                phone_e164=phone,
                status="dnc_blocked",
            )
        assert (await account_improve.contact_health(session)).on_dnc == 1
