"""D-944: weekly reply speed, rupees per result and the owner's daily summary.

Fixture instants are IST wall clock stored as the UTC instant, so a test that bucketed by
the UTC date would put a late-Sunday call in the wrong week.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any

import pytest
from apps.api.analytics import proof
from apps.api.analytics.window import Window
from apps.api.crm import lead_definition
from apps.api.db.base import uuid7
from apps.api.db.session import admin_session, tenant_session
from apps.api.legal import catalogue as legal_catalogue
from apps.api.main import app
from apps.api.notifications import daily_summary
from apps.api.notifications.daily_summary import DailySummary, HotLead
from apps.workers import owner_digest
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.api_security_test import _make_tenant
from tests.conftest import accept_agreements
from whyb_shared.languages import find_language

_IST = timedelta(hours=5, minutes=30)


def _ist(day: date, hour: int, minute: int = 0) -> datetime:
    return datetime(day.year, day.month, day.day, hour, minute, tzinfo=UTC) - _IST


def _today_ist() -> date:
    return (datetime.now(UTC) + _IST).date()


def _client() -> AsyncClient:
    return AsyncClient(transport=ASGITransport(app=app), base_url="http://api")


# --- reply speed, the asking ---------------------------------------------------------------


def test_language_keys_are_bcp47_or_unknown() -> None:
    """Every code a call may hold, as `find_language` reads it."""
    for code, tag in proof.LANGUAGE_TAGS.items():
        found = find_language(code)
        assert found is not None and found.bcp47 == tag
    assert proof.LANGUAGE_TAGS["te-IN"] == "te-IN"
    assert "xx-ZZ" not in proof.LANGUAGE_TAGS


# --- money, pure ------------------------------------------------------------------------


def test_rupees_per_result_are_decimal_paise_and_null_with_nothing_to_divide() -> None:
    value = proof.per_unit(Decimal("100.00"), 3)
    assert isinstance(value, Decimal)
    assert value == Decimal("33.33")
    assert proof.per_unit(Decimal("100.00"), 0) is None


_INSTALLED = {
    "key": "app_installed",
    "label": "App installed successfully",
    "meaning": "x",
    "lead_status": "hot",
}
_ASKED = {
    "key": "asked_price",
    "label": "Asked the price",
    "meaning": "x",
    "lead_status": "interested",
}


def test_a_goal_is_an_outcome_the_agents_own_list_makes_hot() -> None:
    # The starting set names no trade, so nothing in it is anybody's goal.
    assert not proof.reaches_goal(None, "wants_to_buy")
    assert proof.reaches_goal([_INSTALLED, _ASKED], "app_installed")
    assert not proof.reaches_goal([_INSTALLED, _ASKED], "asked_price")
    assert not proof.reaches_goal([_INSTALLED], None)


def test_goal_labels_are_the_owners_hot_outcome_names_each_once() -> None:
    assert proof.goal_labels([None, [_ASKED]]) == []
    shouted = {**_INSTALLED, "key": "installed_2", "label": "APP  installed successfully"}
    visit = {**_INSTALLED, "key": "visit", "label": "Visit booked"}
    assert proof.goal_labels([[_INSTALLED, _ASKED], [shouted, visit]]) == [
        "App installed successfully",
        "Visit booked",
    ]


# --- the summary's content, pure ---------------------------------------------------------


def _summary(**overrides: Any) -> DailySummary:
    base: dict[str, Any] = {
        "day": date(2026, 10, 30),
        "business_name": "Ravi Dental",
        "slug": "ravi-dental",
        "answered": 12,
        "missed": 2,
        "leads": 4,
        "hot_leads": 2,
        "top_hot": (
            HotLead(name="Sita Rao", phone="+919876543221"),
            HotLead(name=None, phone="+919876543209"),
        ),
        "spent_inr": Decimal("123.40"),
        "per_lead_inr": Decimal("30.85"),
        "follow_ups_waiting": 3,
    }
    return DailySummary(**(base | overrides))


def test_the_email_names_hot_leads_with_masked_numbers_and_one_button() -> None:
    email = owner_digest.compose_email(_summary())
    assert "Sita Rao (+91 98765 43221)" in email.text
    assert "Name not captured (+91 98765 43209)" in email.text
    assert "https://app." in email.text and "/c/ravi-dental" in email.text
    assert email.html is not None and email.html.count("Open your dashboard") >= 1
    assert "₹123.4" in email.text


def test_the_whatsapp_template_carries_counts_and_rupees_only() -> None:
    variables = daily_summary.whatsapp_variables(_summary())
    assert variables == ("Ravi Dental", "12", "2", "4", "2", "₹123.4", "3")
    joined = " ".join(variables)
    assert "Sita" not in joined and "phone" not in joined


def test_a_hot_lead_number_is_masked_by_the_redactor() -> None:
    from apps.workers.redaction import redact

    assert redact("+919876543221").text == "[phone ••21]"


# --- against the database ----------------------------------------------------------------


async def _agent(session: AsyncSession) -> uuid.UUID:
    return uuid.UUID(str((await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar()))


async def _call(
    session: AsyncSession,
    tenant_id: uuid.UUID,
    agent_id: uuid.UUID,
    *,
    at: datetime,
    status: str = "completed",
    duration_s: int | None = 60,
    language: str | None = "te-IN",
    quality: dict[str, float] | None = None,
    outcome: str | None = None,
    direction: str = "inbound",
    trial: bool = False,
    not_placed: str | None = None,
    connected: bool = True,
) -> None:
    await session.execute(
        text(
            "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, status, "
            "started_at, duration_s, summary_language, engine_quality, business_outcome, "
            "business_outcome_label, trial_call, not_placed_reason, created_at, updated_at) "
            "VALUES (:id, :tid, "
            ":aid, :ecid, :dir, :status, CASE WHEN :connected THEN CAST(:at AS timestamptz) END, "
            ":dur, :lang, CAST(:q AS jsonb), :outcome, "
            ":outcome, :trial, :not_placed, :at, now())"
        ),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "aid": agent_id,
            "ecid": f"pr-{uuid.uuid4().hex}",
            "dir": direction,
            "status": status,
            "at": at,
            "dur": duration_s,
            "lang": language,
            "q": json.dumps(quality) if quality is not None else None,
            "outcome": outcome,
            "trial": trial,
            "not_placed": not_placed,
            "connected": connected,
        },
    )


async def _lead(
    session: AsyncSession,
    tenant_id: uuid.UUID,
    agent_id: uuid.UUID,
    *,
    at: datetime,
    status: str = "new",
    name: str | None = None,
    phone: str = "+919876543210",
) -> None:
    await session.execute(
        text(
            "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, "
            "status_set_at, created_at, updated_at) VALUES (:id, :tid, :aid, :phone, :name, "
            "'inbound_call', :status, :at, :at, now())"
        ),
        {
            "id": uuid7(),
            "tid": tenant_id,
            "aid": agent_id,
            "phone": phone,
            "name": name,
            "status": status,
            "at": at,
        },
    )


async def _debit(session: AsyncSession, tenant_id: uuid.UUID, amount: str, at: datetime) -> None:
    await session.execute(
        text(
            "INSERT INTO credit_ledger (id, tenant_id, delta, reason, ref, balance_after, "
            "occurred_at, created_at) VALUES (gen_random_uuid(), :t, :d, 'usage', NULL, 0, "
            ":at, now())"
        ),
        {"t": tenant_id, "d": -Decimal(amount), "at": at},
    )


async def test_the_client_sees_its_own_weekly_reply_speed_without_test_calls() -> None:
    tenant_id, _slug, token = await _make_tenant()
    today = _today_ist()
    at = _ist(today, 0, 5)
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        q = {"answer_ms_median": 1200.0, "answer_ms_p90": 1800.0}
        await _call(session, tenant_id, agent_id, at=at, quality=q)
        await _call(session, tenant_id, agent_id, at=at, language="hi-IN", quality=q)
        await _call(session, tenant_id, agent_id, at=at, quality=q, trial=True)
        # Our account was refused: nobody was rung, so nobody failed to answer.
        await _call(
            session,
            tenant_id,
            agent_id,
            at=at,
            status="failed",
            duration_s=None,
            direction="outbound",
            not_placed="refused",
        )
    async with _client() as client:
        response = await client.get(
            "/v1/analytics/reply-speed?weeks=2", headers={"Authorization": f"Bearer {token}"}
        )
    assert response.status_code == 200, response.text
    body = response.json()
    current = [w for w in body["weeks"] if w["week_start"] == proof.week_start(today).isoformat()]
    total = next(w for w in current if w["language"] == "all")
    assert total["calls"] == 2
    assert total["answered_share"] == 1.0
    assert total["reply_typical_ms"] == 1200.0
    assert {w["language"] for w in current} == {"all", "te-IN", "hi-IN"}
    assert body["current_week_partial"] is (today.weekday() != 6)


async def _speed_of(
    tenant_id: uuid.UUID, start: date, end: date, *, now: datetime | None = None
) -> proof.ReplySpeedOut:
    async with tenant_session(tenant_id) as session:
        return await proof.client_reply_speed(session, window=Window(start=start, end=end), now=now)


def _quality(median: float, p90: float) -> dict[str, float]:
    return {"answer_ms_median": median, "answer_ms_p90": p90}


async def test_weeks_are_ist_monday_to_sunday_cut_to_the_dates() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    monday = date(2026, 10, 26)
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        for at in (
            _ist(monday - timedelta(days=1), 23, 50),  # 18:20 UTC Sunday
            _ist(monday, 0, 10),  # 18:40 UTC Sunday: the UTC date says Sunday
            _ist(monday - timedelta(days=6), 9),  # the day before the dates begin
        ):
            await _call(session, tenant_id, agent_id, at=at)
    out = await _speed_of(tenant_id, monday - timedelta(days=5), date(2026, 10, 30))
    totals = {w.week_start: w.calls for w in out.weeks if w.language == proof.ALL_LANGUAGES}
    assert totals == {date(2026, 10, 19): 1, monday: 1}
    assert out.whole[0].calls == 2


async def test_the_dates_as_one_are_measured_over_the_calls_never_averaged_from_weeks() -> None:
    """Nine quick calls in one week and one slow one in the next: the middle call of the ten is
    quick, while the middle of the two weeks' own middles is not."""
    tenant_id, _slug, _token = await _make_tenant()
    monday = date(2026, 10, 19)
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        for m in range(100, 1000, 100):
            q = _quality(float(m), float(m) * 2)
            await _call(session, tenant_id, agent_id, at=_ist(monday, 11), quality=q)
        late = _ist(monday + timedelta(days=8), 11)
        await _call(session, tenant_id, agent_id, at=late, quality=_quality(1000.0, 2000.0))
        # Connected, and never timed: counted as a call, not as a wait of zero.
        await _call(session, tenant_id, agent_id, at=late, language="hi-IN", duration_s=30)
    out = await _speed_of(tenant_id, monday, monday + timedelta(days=13))
    first, second = (w for w in out.weeks if w.language == proof.ALL_LANGUAGES)
    assert (first.reply_typical_ms, first.reply_slow_ms) == (500.0, None)
    assert (second.reply_typical_ms, second.calls, second.calls_measured) == (1000.0, 2, 1)
    whole = out.whole[0]
    assert whole.language == proof.ALL_LANGUAGES
    assert (whole.calls, whole.calls_measured, whole.reply_typical_ms) == (11, 10, 550.0)
    # The 90th percentile of 200..2000 step 200, interpolated: withheld for the nine, not the ten.
    assert whole.reply_slow_ms == pytest.approx(1820.0)
    assert [(r.language, r.calls) for r in out.whole[1:]] == [("te-IN", 10), ("hi-IN", 1)]


async def test_answered_share_uses_every_call_and_length_only_the_answered() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    day = date(2026, 10, 27)
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        at = _ist(day, 11)
        await _call(session, tenant_id, agent_id, at=at, duration_s=30)
        await _call(
            session, tenant_id, agent_id, at=at, duration_s=90, quality=_quality(2000.0, 3000.0)
        )
        await _call(session, tenant_id, agent_id, at=at, status="no_answer", duration_s=0)
        await _call(
            session, tenant_id, agent_id, at=at, status="busy", duration_s=None, language="xx-ZZ"
        )
    out = await _speed_of(tenant_id, day, day)
    total = out.whole[0]
    assert (total.calls, total.answered, total.calls_measured) == (4, 2, 1)
    assert (total.answered_share, total.average_call_s) == (0.5, 60.0)
    assert total.reply_typical_ms == 2000.0
    by_language = {r.language: r for r in out.whole[1:]}
    assert by_language["te-IN"].calls == 3
    assert by_language[proof.UNKNOWN_LANGUAGE].answered == 0


async def test_dates_with_no_calls_are_zero_filled_with_null_rates() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    sunday = date(2026, 11, 1)
    out = await _speed_of(tenant_id, date(2026, 10, 19), sunday, now=_ist(sunday, 12))
    assert [w.week_start for w in out.weeks] == [date(2026, 10, 19), date(2026, 10, 26)]
    for row in (*out.weeks, *out.whole):
        assert row.calls == 0 and row.answered_share is None and row.reply_typical_ms is None
    assert len(out.whole) == 1
    # A Sunday ends its week; any other day leaves it running, and only while it is this week.
    assert out.current_week_partial is False
    saturday = sunday - timedelta(days=1)
    running = await _speed_of(tenant_id, saturday, saturday, now=_ist(saturday, 12))
    assert running.current_week_partial is True
    past = await _speed_of(tenant_id, saturday, saturday, now=_ist(date(2026, 11, 20), 12))
    assert past.current_week_partial is False


async def test_cost_per_result_divides_wallet_spend_by_each_result() -> None:
    tenant_id, _slug, token = await _make_tenant()
    yesterday = _today_ist() - timedelta(days=1)
    line_id = uuid.uuid4()
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        await session.execute(
            text(
                "INSERT INTO inbound_lines (id, tenant_id, agent_id, name, business_outcomes) "
                "VALUES (:l, :t, :a, 'App help', CAST(:o AS jsonb))"
            ),
            {
                "l": line_id,
                "t": tenant_id,
                "a": agent_id,
                "o": json.dumps([_INSTALLED, _ASKED]),
            },
        )
        await _call(session, tenant_id, agent_id, at=_ist(yesterday, 10), outcome="app_installed")
        await _call(session, tenant_id, agent_id, at=_ist(yesterday, 11), outcome="asked_price")
        await _call(
            session, tenant_id, agent_id, at=_ist(yesterday, 12), status="no_answer", duration_s=0
        )
        # The owner ringing their own agent is neither an answered call nor a goal reached.
        await _call(
            session,
            tenant_id,
            agent_id,
            at=_ist(yesterday, 13),
            outcome="app_installed",
            trial=True,
        )
        await session.execute(text("UPDATE calls SET inbound_line_id = :l"), {"l": line_id})
        # Four people on record (the fixture's own and three more); two became a lead.
        at = _ist(yesterday, 10)
        await _lead(session, tenant_id, agent_id, at=at, phone="+919876543201")
        await _lead(session, tenant_id, agent_id, at=at, status="interested", phone="+919876543202")
        await _lead(session, tenant_id, agent_id, at=at, status="hot", phone="+919876543203")
        await _debit(session, tenant_id, "10.00", _ist(yesterday, 10, 30))
    async with _client() as client:
        response = await client.get(
            "/v1/analytics/cost-per-result", headers={"Authorization": f"Bearer {token}"}
        )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["billing_step_seconds"] == 30
    # The goal is named by the owner's own outcome, never by a word the product chose.
    assert body["goal_labels"] == ["App installed successfully"]
    week = next(w for w in body["windows"] if w["days"] == 7)
    assert (week["answered_calls"], week["leads"], week["goals_reached"]) == (2, 2, 1)
    # Money crosses the wire as a decimal string, never a float.
    assert week["spent_inr"] == "10.00"
    assert week["per_answered_call_inr"] == "5.00"
    assert week["per_lead_inr"] == "5.00"
    assert week["per_goal_inr"] == "10.00"


async def test_an_account_with_no_goal_outcome_has_no_goal_labels() -> None:
    _tenant_id, _slug, token = await _make_tenant()
    async with _client() as client:
        response = await client.get(
            "/v1/analytics/cost-per-result", headers={"Authorization": f"Bearer {token}"}
        )
    assert response.status_code == 200, response.text
    body = response.json()
    assert body["goal_labels"] == []
    assert all(w["per_goal_inr"] is None for w in body["windows"])


async def _status_event(
    session: AsyncSession, tenant_id: uuid.UUID, lead_id: uuid.UUID, status: str, at: datetime
) -> None:
    await session.execute(
        text(
            "INSERT INTO lead_events (id, tenant_id, lead_id, type, payload, actor, created_at, "
            "updated_at) VALUES (:id, :t, :l, 'status_change', jsonb_build_object('status', "
            "CAST(:s AS text)), 'system', :at, :at)"
        ),
        {"id": uuid7(), "t": tenant_id, "l": lead_id, "s": status, "at": at},
    )


async def test_a_person_becomes_a_lead_once_on_the_day_they_first_showed_interest() -> None:
    """Dated by the first move into interested, hot or won on the lead's timeline: a lead
    that moved on to hot this week became a lead weeks ago, and one marked lost after
    showing interest this week is still this week's lead."""
    tenant_id, _slug, _token = await _make_tenant()
    today = _today_ist()
    long_ago = _ist(today - timedelta(days=40), 10)
    this_week = _ist(today - timedelta(days=2), 10)
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        old = uuid7()
        lost = uuid7()
        for lead_id, phone, status in (
            (old, "+919876543211", "hot"),
            (lost, "+919876543212", "lost"),
        ):
            await session.execute(
                text(
                    "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, source, status, "
                    "status_set_at, created_at, updated_at) VALUES (:id, :t, :a, :p, "
                    "'inbound_call', :s, :at, :created, now())"
                ),
                {
                    "id": lead_id,
                    "t": tenant_id,
                    "a": agent_id,
                    "p": phone,
                    "s": status,
                    "at": this_week,
                    "created": long_ago,
                },
            )
        await _status_event(session, tenant_id, old, "interested", long_ago)
        await _status_event(session, tenant_id, old, "hot", this_week)
        await _status_event(session, tenant_id, lost, "interested", this_week)
        await _status_event(session, tenant_id, lost, "lost", this_week + timedelta(hours=1))
        counts = await proof.result_counts(session, start=today - timedelta(days=6), end=today)
        older = await proof.result_counts(
            session, start=today - timedelta(days=45), end=today - timedelta(days=30)
        )
    assert counts.leads == 1
    assert older.leads == 1


async def test_a_test_call_never_makes_a_lead() -> None:
    """L3-02: a lead the after-call rules moved on a test call is not a lead until a real
    call moves it; a person's own move counts whatever calls came before it."""
    tenant_id, _slug, _token = await _make_tenant()
    today = _today_ist()
    at = _ist(today - timedelta(days=1), 10)
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        test_only, real_after, person = uuid7(), uuid7(), uuid7()
        for lead_id, phone in (
            (test_only, "+919876543221"),
            (real_after, "+919876543222"),
            (person, "+919876543223"),
        ):
            await session.execute(
                text(
                    "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, source, status, "
                    "status_set_at, created_at, updated_at) VALUES (:id, :t, :a, :p, "
                    "'test_call', 'interested', :at, :at, now())"
                ),
                {"id": lead_id, "t": tenant_id, "a": agent_id, "p": phone, "at": at},
            )
        for lead_id, trial, minutes in (
            (test_only, True, 0),
            (real_after, True, 0),
            (real_after, False, 30),
            (person, True, 0),
        ):
            await session.execute(
                text(
                    "INSERT INTO calls (id, tenant_id, agent_id, lead_id, engine_call_id, "
                    "direction, status, started_at, trial_call, created_at, updated_at) VALUES "
                    "(:id, :t, :a, :l, :e, 'inbound', 'completed', :at, :trial, :at, now())"
                ),
                {
                    "id": uuid7(),
                    "t": tenant_id,
                    "a": agent_id,
                    "l": lead_id,
                    "e": f"tc-{uuid.uuid4().hex}",
                    "trial": trial,
                    "at": at + timedelta(minutes=minutes),
                },
            )

        async def rules_move(lead_id: uuid.UUID, status: str, when: datetime) -> None:
            await session.execute(
                text(
                    "INSERT INTO lead_events (id, tenant_id, lead_id, type, payload, actor, "
                    "created_at, updated_at) VALUES (:id, :t, :l, 'status_change', "
                    "jsonb_build_object('status', CAST(:s AS text), 'by', 'after_call_rules'), "
                    "'system', :at, :at)"
                ),
                {"id": uuid7(), "t": tenant_id, "l": lead_id, "s": status, "at": when},
            )

        await rules_move(test_only, "interested", at + timedelta(minutes=2))
        await rules_move(real_after, "interested", at + timedelta(minutes=2))
        await rules_move(real_after, "hot", at + timedelta(minutes=32))
        await _status_event(session, tenant_id, person, "interested", at + timedelta(minutes=5))
        ids = {
            row[0]
            for row in (
                await session.execute(
                    text(f"SELECT bl.id FROM {lead_definition.BECAME_LEADS_SQL} AS bl")
                )
            ).all()
        }
        counts = await proof.result_counts(session, start=today - timedelta(days=6), end=today)
    assert test_only not in ids
    assert {real_after, person} <= ids
    assert counts.leads == 2


async def test_a_test_call_after_a_real_one_still_makes_no_lead() -> None:
    """A move names the call that caused it, so a test call to a number that once had a real
    call does not move it to Goal reached; a move named by a real call counts."""
    tenant_id, _slug, _token = await _make_tenant()
    at = _ist(_today_ist() - timedelta(days=1), 10)
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        by_test, by_real = uuid7(), uuid7()
        moved_by: dict[uuid.UUID, uuid.UUID] = {}
        for lead_id, phone in ((by_test, "+919876543231"), (by_real, "+919876543232")):
            await session.execute(
                text(
                    "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, source, status, "
                    "status_set_at, created_at, updated_at) VALUES (:id, :t, :a, :p, "
                    "'campaign', 'hot', :at, :at, now())"
                ),
                {"id": lead_id, "t": tenant_id, "a": agent_id, "p": phone, "at": at},
            )
            for trial, minutes in ((False, 0), (lead_id == by_test, 40)):
                call_id = uuid7()
                await session.execute(
                    text(
                        "INSERT INTO calls (id, tenant_id, agent_id, lead_id, engine_call_id, "
                        "direction, status, started_at, trial_call, created_at, updated_at) "
                        "VALUES (:id, :t, :a, :l, :e, 'outbound', 'completed', :at, :trial, "
                        ":at, now())"
                    ),
                    {
                        "id": call_id,
                        "t": tenant_id,
                        "a": agent_id,
                        "l": lead_id,
                        "e": f"tc-{uuid.uuid4().hex}",
                        "trial": trial,
                        "at": at + timedelta(minutes=minutes),
                    },
                )
                moved_by[lead_id] = call_id
            await session.execute(
                text(
                    "INSERT INTO lead_events (id, tenant_id, lead_id, type, payload, actor, "
                    "created_at, updated_at) VALUES (:id, :t, :l, 'status_change', "
                    "jsonb_build_object('status', 'hot', 'by', 'after_call_rules', "
                    "'call_id', CAST(:c AS text)), 'system', :at, :at)"
                ),
                {
                    "id": uuid7(),
                    "t": tenant_id,
                    "l": lead_id,
                    "c": str(moved_by[lead_id]),
                    "at": at + timedelta(minutes=42),
                },
            )
        ids = {
            row[0]
            for row in (
                await session.execute(
                    text(f"SELECT bl.id FROM {lead_definition.BECAME_LEADS_SQL} AS bl")
                )
            ).all()
        }
    assert by_test not in ids
    assert by_real in ids


async def test_the_fleet_view_groups_every_client_by_language() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    today = _today_ist()
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        await _call(
            session,
            tenant_id,
            agent_id,
            at=_ist(today, 0, 1),
            language="en-IN",
            quality={"answer_ms_median": 900.0, "answer_ms_p90": 1100.0},
        )
    async with admin_session() as session:
        out = await proof.fleet_reply_speed(session, window=proof.weeks_window(1))
    assert out.public_page_enabled is False
    assert out.clients >= 1
    assert any(w.language == "en-IN" and w.calls >= 1 for w in out.weeks)


async def test_the_daily_summary_is_off_until_the_owner_turns_it_on() -> None:
    tenant_id, _slug, token = await _make_tenant()
    headers = {"Authorization": f"Bearer {token}"}
    async with _client() as client:
        first = await client.get("/v1/notifications/daily-summary", headers=headers)
        assert first.status_code == 200, first.text
        assert first.json()["enabled"] is False
        turned = await client.put(
            "/v1/notifications/daily-summary", headers=headers, json={"enabled": True}
        )
    assert turned.status_code == 200, turned.text
    assert turned.json()["enabled"] is True
    async with tenant_session(tenant_id) as session:
        assert await daily_summary.read_switch(session) is True
        audited = (
            await session.execute(
                text("SELECT count(*) FROM audit_log WHERE action = :a"),
                {"a": "organization.daily_summary_set"},
            )
        ).scalar_one()
    assert audited >= 1


async def test_staff_cannot_turn_the_daily_summary_on() -> None:
    _tenant_id, _slug, token = await _make_tenant(role="staff")
    async with _client() as client:
        response = await client.put(
            "/v1/notifications/daily-summary",
            headers={"Authorization": f"Bearer {token}"},
            json={"enabled": True},
        )
    assert response.status_code == 403


class _Sent:
    def __init__(self) -> None:
        self.mails: list[dict[str, Any]] = []

    def send(self, **kwargs: Any) -> bool:
        self.mails.append(kwargs)
        return True


@pytest.mark.parametrize("accepted", [True, False])
async def test_one_summary_per_ist_day_with_the_whole_number_once_the_owner_agreed(
    monkeypatch: pytest.MonkeyPatch, accepted: bool
) -> None:
    tenant_id, _slug, _token = await _make_tenant()
    if accepted:
        await accept_agreements(tenant_id)
    else:
        monkeypatch.setattr(legal_catalogue, "announced_on", lambda _released: date.max)
    today = _today_ist()
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        await session.execute(
            text("UPDATE organizations SET owner_digest_enabled = true, billing_email = :e"),
            {"e": f"{tenant_id.hex[:8]}@example.com"},
        )
        await _call(session, tenant_id, agent_id, at=_ist(today, 0, 2))
        await _lead(
            session,
            tenant_id,
            agent_id,
            at=_ist(today, 0, 3),
            status="hot",
            name="Sita Rao",
            phone="+919876543221",
        )
    sent = _Sent()
    monkeypatch.setattr(owner_digest, "get_transport", lambda _purpose: sent)
    assert await owner_digest.send_one(tenant_id, day=today) == "sent"
    first_run = len(sent.mails)  # the billing address and the owner
    assert first_run == 2
    assert await owner_digest.send_one(tenant_id, day=today) == "not_claimed"
    assert len(sent.mails) == first_run
    for mail in sent.mails:
        shown = "+91 98765 43221" if accepted else "number ending 21"
        assert f"Sita Rao ({shown})" in mail["body"]
        assert shown in (mail["html"] or "")


async def test_the_summary_counts_missed_calls_as_the_call_log_does() -> None:
    """A caller on the line while the evening summary is written is not a missed one, and one
    the network never connected has no start time and is."""
    tenant_id, _slug, _token = await _make_tenant()
    today = _today_ist()
    at = _ist(today, 0, 2)
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        await _call(session, tenant_id, agent_id, at=at)
        await _call(session, tenant_id, agent_id, at=at, status="in_progress", duration_s=None)
        for connected in (True, False, False):
            await _call(
                session,
                tenant_id,
                agent_id,
                at=at,
                status="no_answer",
                duration_s=0,
                connected=connected,
            )
        summary = await daily_summary.build_summary(session, tenant_id=tenant_id, day=today)
    assert (summary.answered, summary.missed) == (1, 3)


async def test_an_address_the_mailer_chokes_on_loses_nobody_the_summary(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id, _slug, _token = await _make_tenant()
    today = _today_ist()
    bad = f"{tenant_id.hex[:8]}@example.com"
    async with tenant_session(tenant_id) as session:
        agent_id = await _agent(session)
        await session.execute(
            text("UPDATE organizations SET owner_digest_enabled = true, billing_email = :e"),
            {"e": bad},
        )
        await _call(session, tenant_id, agent_id, at=_ist(today, 0, 2))

    class _Chokes(_Sent):
        every = True

        def send(self, **kwargs: Any) -> bool:
            if self.every or kwargs["to"] == bad:
                raise ValueError("unwritable header")
            return super().send(**kwargs)

    sent = _Chokes()
    monkeypatch.setattr(owner_digest, "get_transport", lambda _purpose: sent)
    assert await owner_digest.send_one(tenant_id, day=today) == "undelivered"
    sent.every = False
    assert await owner_digest.send_one(tenant_id, day=today) == "sent", "the day was let go"
    assert len(sent.mails) == 1


async def test_a_quiet_day_sends_nothing(monkeypatch: pytest.MonkeyPatch) -> None:
    tenant_id, _slug, _token = await _make_tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE organizations SET owner_digest_enabled = true"))
    sent = _Sent()
    monkeypatch.setattr(owner_digest, "get_transport", lambda _purpose: sent)
    # Two days ago: the fixture's own lead was created today.
    quiet_day = _today_ist() - timedelta(days=2)
    assert await owner_digest.send_one(tenant_id, day=quiet_day) == "quiet"
    assert sent.mails == []


async def test_an_account_that_did_not_opt_in_is_never_claimed() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    assert await owner_digest.send_one(tenant_id, day=_today_ist()) == "not_claimed"
    async with tenant_session(tenant_id) as session:
        stamped = (
            await session.execute(text("SELECT owner_digest_sent_on FROM organizations"))
        ).scalar()
    assert stamped is None


async def test_the_public_rate_card_names_the_number_fee_field() -> None:
    async with _client() as client:
        response = await client.get("/v1/public/rate-card")
    assert response.status_code == 200, response.text
    assert "number_inr_per_month" in response.json()
