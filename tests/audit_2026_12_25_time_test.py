"""The right day and the right moment, across modules (audit of 25 Dec 2026).

1. Credit that is still low is heard about again in the morning, never as the date changes.
2. "Call me later today" rings the same day while there is a day left.
3. A weekly email and summary missed on Monday are made up on the days after.
4. Pip and the dashboard say one number for today's calls and the week's.
5. An email about a week that has ended calls it last week.
6. A lead sender's empty date is no date, and no error.
7. Three months of consent are counted on India's calendar.
8. A caller who says only "today" is offered a time in every minute of the hour.
9. "Today" in the operators' client list is the India day.
"""

from __future__ import annotations

import uuid
from datetime import UTC, datetime, timedelta

import pytest
from apps.api.copilot import admin_tools, context
from apps.api.crm.attention import AttentionItem
from apps.api.crm.service import dashboard
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.ingest import portals
from apps.api.ingest.lead_policy import LeadCallPlan
from apps.api.ingest.service import _record_dial_consent_granted
from apps.workers import kb_aggregation, push_alerts
from apps.workers.after_call_callbacks import caller_slot
from apps.workers.settings import CRON_TIMEZONE, WorkerSettings
from arq.cron import next_cron
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from whyb_shared.calling_window import IST, Slot, offer_on_day
from whyb_shared.extraction import ExtractionOutput


def _ist(day: int, hour: int, minute: int = 0, second: int = 0, month: int = 12) -> datetime:
    return datetime(2026, month, day, hour, minute, second, tzinfo=IST)


# --- 1. low credit on the phone ----------------


def _credit_key(at: datetime) -> str:
    item = AttentionItem(
        kind="credit_low",
        id="credit-low",
        title="Your credit is running low",
        detail="",
        rule="low_balance",
        occurred_at=at,
        href="/credits",
    )
    return push_alerts.dedupe_key(item, now=at)


def test_low_credit_is_not_heard_about_again_at_midnight() -> None:
    evening = _credit_key(_ist(10, 18))
    assert _credit_key(_ist(11, 0, 0, 30)) == evening
    assert _credit_key(_ist(11, 8, 59, 59)) == evening
    assert _credit_key(_ist(11, 9)) != evening, "still low the next morning: said again"


def test_low_credit_is_heard_about_once_a_day() -> None:
    assert _credit_key(_ist(11, 9)) == _credit_key(_ist(11, 23, 59, 59))


# --- 2. "call me later today" ----------------


def _today(at: datetime, *, read_after: timedelta = timedelta(minutes=2)) -> datetime | None:
    said = ExtractionOutput(callback_requested=True, requested_callback_date=f"{at:%Y-%m-%d}")
    slot = caller_slot(said, at, now=at.astimezone(UTC) + read_after)
    return None if slot is None else slot.astimezone(IST)


def test_later_today_with_no_time_is_the_same_day() -> None:
    assert _today(_ist(10, 11, 20, 40)) == _ist(10, 13, 20)


def test_later_today_keeps_to_the_business_hours() -> None:
    # Two hours after 18:10 is past 19:00, the latest a default call-back is booked at.
    assert _today(_ist(10, 18, 10)) == _ist(10, 19)
    # Asked before the business opens.
    assert _today(_ist(10, 6)) == _ist(10, 10)


def test_later_today_with_no_day_left_is_left_to_the_default() -> None:
    assert _today(_ist(10, 19, 30)) is None
    assert _today(_ist(10, 11), read_after=timedelta(days=1)) is None


def test_later_today_read_late_is_never_in_the_past() -> None:
    assert _today(_ist(10, 11), read_after=timedelta(hours=4)) == _ist(10, 15, 5)


def test_later_today_follows_a_shorter_day() -> None:
    at = _ist(10, 11)
    said = ExtractionOutput(callback_requested=True, requested_callback_date="2026-12-10")
    plan = LeadCallPlan(hours_end=datetime(2026, 1, 1, 14).time())
    slot = caller_slot(said, at, now=at.astimezone(UTC), plan=plan)
    assert slot == _ist(10, 12).astimezone(UTC), "two hours before a 2 PM close"


# --- 3. the weekly jobs ----------------


@pytest.mark.parametrize(
    "name", ["cron:write_weekly_summaries", "cron:send_agent_knowledge_digests"]
)
def test_a_weekly_job_missed_on_monday_runs_again_that_week(name: str) -> None:
    """The scheduler never makes up a run the workers were down for, and next Monday's run is
    about the next week."""
    job = next(j for j in WorkerSettings.cron_jobs if j.name == name)
    at = datetime(2026, 12, 13, 12, tzinfo=CRON_TIMEZONE)  # a Sunday
    fired = []
    for _ in range(4):
        at = next_cron(at, weekday=job.weekday, hour=job.hour, minute=job.minute, microsecond=0)
        fired.append(at.date().isoformat())
    assert fired == ["2026-12-14", "2026-12-15", "2026-12-16", "2026-12-21"]
    weeks = {kb_aggregation.closed_week(datetime.fromisoformat(f"{d}T12:30+05:30")) for d in fired}
    assert len(weeks) == 2, "the three runs of one week are about the same closed week"


# --- 4. Pip's counts ----------------


async def test_pip_and_the_dashboard_count_the_same_calls() -> None:
    tenant_id, _slug, _token = await _make_tenant()
    now = datetime.now(UTC)
    midnight = now.astimezone(IST).replace(hour=0, minute=0, second=0, microsecond=0)
    rows: list[tuple[str, datetime | None, datetime, bool]] = [
        ("completed", now, now, False),
        # The owner's own test call.
        ("completed", now, now, True),
        # A dial that ended before it rang, and one still queued.
        ("failed", None, now, False),
        ("queued", None, now, False),
        # The last second of yesterday in India.
        ("completed", midnight - timedelta(seconds=1), midnight - timedelta(seconds=1), False),
        # Made eight days ago and connected inside the week.
        ("completed", now - timedelta(days=6, hours=23), now - timedelta(days=8), False),
    ]
    async with tenant_session(tenant_id) as session:
        agent_id = (await session.execute(text("SELECT id FROM agents LIMIT 1"))).scalar_one()
        for status, started, created, trial in rows:
            await session.execute(
                text(
                    "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
                    "status, started_at, trial_call, created_at, updated_at) VALUES (:i, :t, :a, "
                    ":e, 'outbound', :s, :at, :trial, :made, now())"
                ),
                {
                    "i": uuid7(),
                    "t": tenant_id,
                    "a": agent_id,
                    "e": f"time_{uuid.uuid4().hex}",
                    "s": status,
                    "at": started,
                    "trial": trial,
                    "made": created,
                },
            )
        shown = await dashboard(session)
        pip = await context.read_live_state(session, tenant_id=tenant_id)
    assert pip.counts is not None
    assert (shown.calls_today, shown.calls_7d) == (1, 3)
    assert pip.counts.calls_today == shown.calls_today
    assert pip.counts.calls_last_7_days == shown.calls_7d


# --- 5. the name of the week ----------------


def test_the_knowledge_email_calls_a_week_that_ended_last_week() -> None:
    mail = kb_aggregation.compose_digest("Title\n\nBody", business="A shop", slug="a-shop")
    assert mail.subject == "What your callers asked last week"
    assert "this week" not in mail.text


# --- 6. an empty date ----------------


@pytest.mark.parametrize("empty", ["0001-01-01T00:00:00", "9999-12-31T23:59:59-12:00"])
def test_a_date_with_no_utc_twin_is_no_date(empty: str) -> None:
    assert portals.enquiry_instant(empty) is None


def test_an_enquiry_time_without_a_zone_is_still_india_time() -> None:
    assert portals.enquiry_instant("2026-12-10 10:00:00") == _ist(10, 10).astimezone(UTC)


# --- 7. three months ----------------


@pytest.mark.parametrize(
    ("basis", "given", "until"),
    [
        # 31 August plus three months is 30 November; counted in UTC it was 1 December.
        ("application", _ist(31, 3, month=8), _ist(30, 3, month=11)),
        # 1 October plus three months is 1 January; counted in UTC it was 31 December.
        ("application", _ist(1, 3, month=10), datetime(2027, 1, 1, 3, tzinfo=IST)),
        ("inquiry", _ist(24, 3, month=11), _ist(1, 3)),
    ],
)
async def test_months_of_consent_are_counted_in_india(
    basis: str, given: datetime, until: datetime
) -> None:
    tenant_id, _slug, _token = await _make_tenant()
    phone = f"+9198{uuid.uuid4().int % 100000000:08d}"
    async with tenant_session(tenant_id) as session:
        await _record_dial_consent_granted(
            session,
            tenant_id=tenant_id,
            phone_e164=phone,
            consent_field="ok",
            source="website",
            consent_basis=basis,
            given_at=given,
        )
        held = (
            await session.execute(
                text("SELECT expires_at FROM consent_ledger WHERE phone_e164 = :p"), {"p": phone}
            )
        ).scalar_one()
    assert held == until


# --- 8. "today" with no time, in a call ----------------


@pytest.mark.parametrize("second", [0, 30])
def test_today_with_no_time_is_offered_one_on_the_stroke_of_a_step(second: int) -> None:
    offered = offer_on_day("today", now=_ist(10, 14, 0, second), round_minutes=10)
    assert isinstance(offered, Slot)
    assert offered.at_ist == _ist(10, 14, 10)


def test_a_day_that_has_gone_is_still_refused() -> None:
    assert not isinstance(offer_on_day("2026-12-09", now=_ist(10, 14), round_minutes=10), Slot)


# --- 9. "today" in the operators' list ----------------


def test_a_call_of_yesterday_evening_is_not_today(monkeypatch: pytest.MonkeyPatch) -> None:
    class _Clock(datetime):
        @classmethod
        def now(cls, tz: object = None) -> datetime:  # type: ignore[override]
            return _ist(11, 10).astimezone(tz)  # type: ignore[arg-type]

    monkeypatch.setattr(admin_tools, "datetime", _Clock)
    assert admin_tools._when(_ist(10, 23)) == "1 day ago"
    assert admin_tools._when(_ist(11, 0)) == "today"
    assert admin_tools._when(_ist(9, 23)) == "2 days ago"
