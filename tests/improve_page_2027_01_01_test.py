"""The account's Improve page (D-1417): one meaning of "this call reached the goal" on every screen
that counts one, what waits for the owner, and what Pip repaired with the calls before and since.

The repairs are made by the real repair pass with Pip's writer replaced at its seam, so no model is
called. Every account is minted here.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, time, timedelta
from typing import Any
from uuid import UUID

import pytest
from apps.api.agents import call_mistakes, repair_cases, script_heal
from apps.api.analytics import data_figures, proof, today
from apps.api.analytics.data_query import DataQuery
from apps.api.billing.plans import IST
from apps.api.callbacks import service as callbacks
from apps.api.campaigns import (
    account_improve,
    improve_fixes,
    improve_needs,
    results,
    script_history,
    weekly_summary,
)
from apps.api.campaigns.account_improve_routes import account_improve as page_of
from apps.api.campaigns.account_improve_routes import list_weekly_summaries
from apps.api.core.errors import ProblemError
from apps.api.crm.lens import LeadRowFilters
from apps.api.crm.service import lead_ids_matching
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.api.inbound import lines
from apps.workers import script_heal as heal_job
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.holder_diagnosis_test import _mistake
from tests.script_heal_2026_11_24_test import (
    BRACKETED,
    PLAIN,
    _account,
    _line,
    _payload,
    _queue,
    _stage,
    _writer,
)
from whyb_shared.business_outcomes import PAST_STARTING_OUTCOMES, STARTING_OUTCOMES
from whyb_shared.call_script import CallScript

pytestmark = pytest.mark.anyio

NOW = datetime.now(UTC)
GOAL = [
    {"key": "visit", "label": "Visit booked", "meaning": "x", "lead_status": "hot"},
    {"key": "asked", "label": "Asked the price", "meaning": "x", "lead_status": "interested"},
]


def _everything(_permission: str) -> bool:
    return True


async def _campaign(
    session: AsyncSession, tenant: UUID, agent: UUID, *, goal: str | None = None
) -> UUID:
    campaign = uuid7()
    await session.execute(
        text(
            "INSERT INTO campaigns (id, tenant_id, agent_id, name, classification, goal, "
            "business_outcomes) VALUES (:id, :t, :a, 'January camp', 'service', :g, "
            "CAST(:o AS jsonb))"
        ),
        {"id": campaign, "t": tenant, "a": agent, "g": goal, "o": json.dumps(GOAL)},
    )
    return campaign


async def _call(
    session: AsyncSession, tenant: UUID, agent: UUID, at: datetime, **columns: Any
) -> UUID:
    call = uuid7()
    given = {
        "direction": "outbound" if columns.get("campaign_id") else "inbound",
        "status": "completed",
        "outcome_tag": "answered",
        "duration_s": 60,
        "to_e164": f"+9198{uuid.uuid4().int % 10**8:08d}",
        **columns,
        "id": call,
        "tenant_id": tenant,
        "agent_id": agent,
        "engine_call_id": f"exec_{uuid.uuid4().hex[:12]}",
        "started_at": at,
        "created_at": at,
    }
    if "business_outcome" in columns:
        given["business_outcome_label"] = columns["business_outcome"]
    names = ", ".join(given)
    await session.execute(
        text(f"INSERT INTO calls ({names}) VALUES ({', '.join(':' + n for n in given)})"), given
    )
    return call


async def _spoken(session: AsyncSession, tenant: UUID, call: UUID) -> None:
    """A call somebody spoke on, so it was checked for mistakes."""
    for n, speaker in enumerate(("caller", "agent")):
        await session.execute(
            text(
                "INSERT INTO transcript_turns (id, tenant_id, call_id, idx, speaker, text, "
                "text_redacted) VALUES (:id, :t, :c, :n, :s, 'Hello', 'Hello')"
            ),
            {"id": uuid7(), "t": tenant, "c": call, "n": n, "s": speaker},
        )


async def _booked(session: AsyncSession, tenant: UUID, call: UUID, state: str = "booked") -> None:
    await session.execute(
        text(
            "INSERT INTO appointments (id, tenant_id, source_call_id, source, state, starts_at, "
            "ends_at) VALUES (:id, :t, :c, 'call', :s, now() + interval '2 days', "
            "now() + interval '2 days 1 hour')"
        ),
        {"id": uuid7(), "t": tenant, "c": call, "s": state},
    )


# --- one meaning of a goal --------------------------------------------------------------------


def test_no_starting_outcome_is_a_goal() -> None:
    """`goal_reached` reads only a job's own list, which stands on this."""
    assert all(o.lead_status != "hot" for o in (*STARTING_OUTCOMES, *PAST_STARTING_OUTCOMES))


async def test_every_screen_counts_the_calls_that_reached_the_goal_alike() -> None:
    """FAILS IF: Improve, the week's note, Billing, Performance and Pip's own questions count
    different calls. Each used its own rule: a judged campaign goal, the person's stage, or an
    outcome marked as the goal; an Inbound line could never reach one on the first."""
    tenant, agent = await _account("goals")
    monday, since, _until = weekly_summary.closed_week(NOW)
    at = since + timedelta(hours=34)
    async with tenant_session(tenant) as session:
        judged = await _campaign(session, tenant, agent, goal="Install the app and add a farm")
        line = await lines.create_line(
            session, tenant_id=tenant, agent_id=agent, name="Front desk", created_by=None
        )
        await session.execute(
            text("UPDATE inbound_lines SET business_outcomes = CAST(:o AS jsonb) WHERE id = :l"),
            {"o": json.dumps(GOAL), "l": line},
        )
        # Reached: judged met in words no outcome says; the goal outcome on a line, which nothing
        # judges; and a booking made on a call whose campaign's goal was judged not met.
        await _call(session, tenant, agent, at, campaign_id=judged, goal_reached="yes")
        await _call(session, tenant, agent, at, inbound_line_id=line, business_outcome="visit")
        booked = await _call(session, tenant, agent, at, campaign_id=judged, goal_reached="no")
        await _booked(session, tenant, booked)
        # Not reached: judged not met and unclear whatever outcome it chose, an outcome that is no
        # goal, a booking since cancelled, and nobody picking up.
        for verdict in ("no", "unclear"):
            await _call(
                session, tenant, agent, at,
                campaign_id=judged, goal_reached=verdict, business_outcome="visit",
            )  # fmt: skip
        await _call(session, tenant, agent, at, inbound_line_id=line, business_outcome="asked")
        gone = await _call(session, tenant, agent, at, inbound_line_id=line)
        await _booked(session, tenant, gone, "cancelled")
        await _call(
            session, tenant, agent, at,
            campaign_id=judged, status="no_answer", outcome_tag="missed",
        )  # fmt: skip

    async with tenant_session(tenant) as session:
        compared = await account_improve.compare_holders(session, include_spend=True)
        week = await weekly_summary.week_figures(session, NOW)
        days = (NOW.astimezone(IST).date() - monday).days + 1
        cost = await proof.cost_window(
            session, tenant_id=tenant, days=days, today=NOW.astimezone(IST).date()
        )
        asked = DataQuery(measures=["goal_calls"], dates=f"last_{days}_days")
        told = await data_figures.answer(session, tenant_id=tenant, query=asked)
        weeks = await today.quality_weeks(session, weeks=2)
        screen = {"goal": await results._goal_counts(session, judged)}
        names = await proof.account_goal_labels(session)
    assert {h.kind: (h.goals, h.answered) for h in compared.holders} == {
        "campaign": (2, 4),
        "inbound_line": (1, 3),
    }
    assert compared.total_goals == week.goals == cost.goals_reached == 3
    assert told.cell("goal_calls").value == 3
    assert sum(w.goal_reached for w in weeks.weeks) in (0, 3)
    assert screen["goal"] is not None and screen["goal"]["reached"] == 2
    assert sum(screen["goal"].values()) == 4
    assert names == ["Visit booked", proof.CAMPAIGN_GOAL_MET, proof.BOOKING_MADE]


async def test_a_note_counted_by_the_old_rule_is_said_again_by_this_one() -> None:
    """FAILS IF: last week's stored note says nobody reached the goal beside a comparison that
    counts them, or an older week is shown as last week's."""
    tenant, agent = await _account("old-note")
    monday, since, _until = weekly_summary.closed_week(NOW)
    async with tenant_session(tenant) as session:
        campaign = await _campaign(session, tenant, agent)
        for _ in range(6):
            await _call(
                session, tenant, agent, since + timedelta(hours=30),
                campaign_id=campaign, business_outcome="visit",
            )  # fmt: skip
        fresh = await weekly_summary.week_figures(session, NOW)
        old = {
            **json.loads(weekly_summary.stored_figures(fresh)),
            "goals": 0,
            "best_name": "January camp",
        }
        del old["goals_by"]
        for week, figures in (
            (monday, old),
            (monday - timedelta(days=14), {**old, "week_start": "x"}),
        ):
            await session.execute(
                text(
                    "INSERT INTO weekly_summaries (id, tenant_id, week_start, summary, figures, "
                    "model) VALUES (:id, :t, :w, '0 reached the goal.', CAST(:f AS jsonb), 'm')"
                ),
                {"id": uuid7(), "t": tenant, "w": week, "f": json.dumps(figures)},
            )
    async with tenant_session(tenant) as session:
        last, past = await list_weekly_summaries(session, None, limit=5)  # type: ignore[arg-type]
    assert last.last_week and not past.last_week
    assert last.figures.goals == 6 and "6 calls reached the goal." in last.paragraph
    assert "January camp" not in last.paragraph
    assert past.paragraph == "0 reached the goal.", "nobody did that week, so it was right"


async def test_a_step_the_call_went_past_is_not_where_it_stopped() -> None:
    """FAILS IF: a question the caller passed over counts as the call stopping early, when it went
    on to the script's last step."""
    tenant, agent = await _account("steps")

    def steps(*states: str) -> str:
        return json.dumps(
            {"steps": [{"step": n, "name": f"S{n}", "state": s} for n, s in enumerate(states, 1)]}
        )

    went_on = steps("reached", "not_reached", "reached")
    stopped = steps("reached", "not_reached", "not_reached")
    async with tenant_session(tenant) as session:
        campaign = await _campaign(session, tenant, agent)
        since = weekly_summary.closed_week(NOW)[1] + timedelta(days=1)
        for progress, calls in ((went_on, 9), (stopped, 2)):
            for _ in range(calls):
                call = await _call(session, tenant, agent, since, campaign_id=campaign)
                await session.execute(
                    text("UPDATE calls SET step_progress = CAST(:p AS jsonb) WHERE id = :c"),
                    {"p": progress, "c": call},
                )
        (holder,) = (await account_improve.compare_holders(session, include_spend=False)).holders
        week = await weekly_summary.week_figures(session, NOW)
    assert (holder.dropped, holder.judged) == (2, 11)
    assert (week.drop_off_step, week.drop_off_lost, week.drop_off_judged) == ("S2", 2, 11)


# --- what waits for the owner -------------------------------------------------------------------


async def _cards(tenant: UUID, may: improve_needs.May = _everything) -> list[improve_needs.Card]:
    async with tenant_session(tenant) as session:
        return await improve_needs.needs_you(session, tenant_id=tenant, may=may, now=NOW)


async def _ready(
    session: AsyncSession, tenant: UUID, agent: UUID, name: str | None, ago: int
) -> None:
    await session.execute(
        text(
            "INSERT INTO leads (id, tenant_id, agent_id, phone_e164, name, source, status, data, "
            "status_set_at) VALUES (:id, :t, :a, :p, :n, 'inbound_call', 'hot', '{}'::jsonb, :at)"
        ),
        {
            "id": uuid7(),
            "t": tenant,
            "a": agent,
            "p": f"+9197{uuid.uuid4().int % 10**8:08d}",
            "n": name,
            "at": NOW - timedelta(hours=ago),
        },
    )


async def _promised(session: AsyncSession, tenant: UUID, agent: UUID, at: datetime) -> None:
    await callbacks.book(
        session,
        callback_id=uuid7(),
        tenant_id=tenant,
        agent_id=agent,
        source_call_id=None,
        source_execution_id=f"ex-{uuid.uuid4().hex}",
        lead_id=None,
        phone_e164=f"+9196{uuid.uuid4().int % 10**8:08d}",
        requested_at=at,
        booked_at=NOW - timedelta(days=1),
        note=None,
        language=None,
    )


async def _asked(
    session: AsyncSession, tenant: UUID, agent: UUID, topic: str, calls: int, status: str = "open"
) -> None:
    await session.execute(
        text(
            "INSERT INTO knowledge_gaps (id, tenant_id, agent_id, topic_key, topic_label, "
            "call_count, occurrence_count, status, example_question_redacted, "
            "example_answer_redacted, top_signal, first_seen_at, last_seen_at) VALUES (:id, :t, "
            ":a, :k, :k, :n, :n, :s, :q, 'I do not know.', 'dont_know', now(), now())"
        ),
        {
            "id": uuid7(),
            "t": tenant,
            "a": agent,
            "k": topic,
            "n": calls,
            "s": status,
            "q": f"Tell me about {topic}?",
        },
    )


async def test_a_new_account_needs_nothing_from_anybody() -> None:
    tenant, _agent = await _account("new")
    assert await _cards(tenant) == []
    async with tenant_session(tenant) as session:
        page = await page_of(session, include_spend=True)
    assert page.fixes == [] and page.changes == [] and page.mistakes.checked is False
    assert page.numbers.numbers == [] and page.contacts.on_lists == 0


async def test_the_cards_are_what_is_true_now_the_most_pressing_first() -> None:
    """FAILS IF: a card counts other people than the list its button opens, a call-back for next
    week asks for the owner today, an answered question is asked, or a bigger but later thing
    stands over somebody already waiting."""
    tenant, agent = await _account("cards")
    end_of_today = datetime.combine(NOW.astimezone(IST).date() + timedelta(days=1), time.min, IST)
    async with tenant_session(tenant) as session:
        for n, name in enumerate(("Ramesh Kumar", "Lakshmi", None, "Dr. Rao")):
            await _ready(session, tenant, agent, name, ago=n)
        await _promised(session, tenant, agent, NOW - timedelta(minutes=5))
        await _promised(session, tenant, agent, end_of_today + timedelta(hours=10))
        await _asked(session, tenant, agent, "pricing", 9, status="taught")
        await _asked(session, tenant, agent, "without internet", 6)
        await _asked(session, tenant, agent, "for how long", 2)
        listed = await lead_ids_matching(session, more=LeadRowFilters(waiting=True))
    cards = await _cards(tenant)
    assert [(c.kind, c.people, c.now) for c in cards] == [
        ("ready", 4, True),
        ("callbacks", 1, True),
        ("question", 6, False),
    ]
    assert cards[0].people == len(listed)
    assert cards[0].names == ("Ramesh", "Lakshmi") and cards[0].stage is None
    assert cards[2].question is not None and cards[2].question.key == "without internet"


async def test_a_reader_is_asked_only_what_their_role_may_do(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    monkeypatch.setattr(repair_cases, "repairs_on", lambda: True)
    tenant, agent = await _account("staff", pip_on=False)
    async with tenant_session(tenant) as session:
        await _asked(session, tenant, agent, "without internet", 6)
        call = await _call(session, tenant, agent, NOW - timedelta(hours=1))
        await _spoken(session, tenant, call)
    await _mistake(tenant, agent, call, "same_opening", NOW - timedelta(hours=1))
    assert [c.kind for c in await _cards(tenant)] == ["question", "pip_off"]
    assert await _cards(tenant, lambda p: p == "leads:read") == []


async def test_another_account_reads_none_of_the_cards() -> None:
    tenant, agent = await _account("mine")
    async with tenant_session(tenant) as session:
        await _ready(session, tenant, agent, "Ramesh", ago=1)
        await _asked(session, tenant, agent, "without internet", 6)
    assert len(await _cards(tenant)) == 2
    stranger, _ = await _account("stranger")
    assert await _cards(stranger) == []


# --- what Pip repaired ----------------------------------------------------------------------------


def _script(first: str = BRACKETED, last: str = "Thank you for your time.") -> CallScript:
    return CallScript(
        schema_version=2,
        opening_line="Hello, this is Asha from Sunrise Homes. Can we talk for a minute now?",
        stages=[_stage("install", first), _stage("close", last, mode="say")],
    )


class Repaired:
    tenant: UUID
    agent: UUID
    line: UUID
    at: datetime


async def _repaired(monkeypatch: pytest.MonkeyPatch, name: str, *, shown: int, of: int) -> Repaired:
    """A line whose bracketed step Pip repaired, after `of` calls of which `shown` read it out."""
    place = Repaired()
    place.tenant, place.agent = await _account(name)
    place.line = await _line(place.tenant, place.agent, _script())
    await _heard(place, NOW - timedelta(days=2), shown=shown, of=of)
    _writer(monkeypatch, _script(PLAIN))
    await _queue(place.tenant, "line", place.line)
    done = await heal_job.repair_holder_script({}, _payload(place.tenant, "line", place.line))
    assert done == "repaired"
    async with tenant_session(place.tenant) as session:
        place.at = await session.scalar(
            text("SELECT max(created_at) FROM script_versions WHERE author = 'pip_repair'")
        )
    return place


async def _heard(place: Repaired, at: datetime, *, shown: int, of: int) -> list[UUID]:
    made = []
    async with tenant_session(place.tenant) as session:
        for _ in range(of):
            call = await _call(session, place.tenant, place.agent, at, inbound_line_id=place.line)
            await _spoken(session, place.tenant, call)
            made.append(call)
    for call in made[:shown]:
        await _mistake(place.tenant, place.agent, call, "brackets", at)
    return made


async def _fix(place: Repaired) -> Any:
    async with tenant_session(place.tenant) as session:
        (found,) = (await page_of(session, include_spend=False)).fixes
    return found


async def test_a_fix_no_call_has_met_says_so_and_claims_nothing(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: a repair with no call since is called fixed, or the mistakes before it are still
    counted as ones to fix."""
    place = await _repaired(monkeypatch, "waits", shown=3, of=10)
    async with tenant_session(place.tenant) as session:
        # A call nobody spoke on shows nothing, so it is out of neither count.
        await _call(
            session, place.tenant, place.agent, NOW - timedelta(days=1), inbound_line_id=place.line
        )
        page = await page_of(session, include_spend=False)
    (fix,) = page.fixes
    assert (fix.kind, fix.state) == ("brackets", "waiting")
    assert (fix.before.shown, fix.before.of) == (3, 10)
    assert (fix.since.shown, fix.since.of) == (0, 0)
    assert page.mistakes.checked and page.mistakes.items == []
    assert page.changes == [], "the write is this mistake's, so it is not told twice"


async def test_a_fix_is_called_fixed_only_after_enough_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await _repaired(monkeypatch, "holds", shown=3, of=10)
    await _heard(place, place.at + timedelta(seconds=1), shown=0, of=2)
    assert (await _fix(place)).state == "watching"
    await _heard(place, place.at + timedelta(seconds=2), shown=0, of=6)
    fix = await _fix(place)
    assert (fix.state, fix.since.shown, fix.since.of) == ("fixed", 0, 8)
    assert (fix.before.shown, fix.before.of) == (3, 10)


async def test_a_mistake_heard_since_its_fix_is_never_shown_as_fixed(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: one call in many since is called fixed, or the mistake is said twice on the page:
    under Pip's fixes and as one being worked on."""
    place = await _repaired(monkeypatch, "back", shown=3, of=10)
    await _heard(place, place.at + timedelta(seconds=1), shown=1, of=18)
    async with tenant_session(place.tenant) as session:
        page = await page_of(session, include_spend=False)
    (fix,) = page.fixes
    assert (fix.state, fix.since.shown, fix.since.of) == ("back", 1, 18)
    assert fix.turn is not None and fix.turn != "owner"
    assert page.mistakes.items == []


async def test_calls_on_a_refused_script_are_not_on_the_repair(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: calls that went on saying the last script that went live, because the newer one
    was refused, count as calls on the repaired one."""
    place = await _repaired(monkeypatch, "refused", shown=3, of=10)
    async with tenant_session(place.tenant) as session:
        await session.execute(
            text("UPDATE inbound_lines SET published_at = :at WHERE id = :l"),
            {"at": place.at - timedelta(days=5), "l": place.line},
        )
    await _heard(place, place.at + timedelta(seconds=1), shown=1, of=4)
    fix = await _fix(place)
    assert (fix.state, fix.since.of) == ("waiting", 0)
    assert (fix.before.shown, fix.before.of) == (4, 14)


async def test_opening_a_fix_shows_its_own_lines_and_its_calls(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await _repaired(monkeypatch, "lines", shown=3, of=10)
    async with tenant_session(place.tenant) as session:
        opened = await improve_fixes.fix_detail(session, "brackets")
    (where,) = opened.places
    assert [(c.label, c.before, c.after) for c in where.lines] == [
        ("Step 1 · install", BRACKETED, PLAIN)
    ]
    assert where.put_back is not None and where.put_back.also == ()
    assert len(opened.calls) == 3 and not any(c.since_repair for c in opened.calls)


async def _put_back(place: Repaired) -> None:
    async with tenant_session(place.tenant) as session:
        (where,) = (await improve_fixes.fix_detail(session, "brackets")).places
    assert where.put_back is not None and where.put_back.expects is not None
    async with tenant_session(place.tenant) as session:
        await improve_fixes.put_back(
            session,
            tenant_id=place.tenant,
            kind="brackets",
            place="inbound_line",
            place_id=place.line,
            expects=where.put_back.expects,
            by=None,
        )


async def test_putting_one_fix_back_keeps_every_later_change(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: taking one fix back brings a whole older script with it, so what the owner changed
    since is lost, or the next pass repairs the line again within the minute."""
    place = await _repaired(monkeypatch, "undo", shown=3, of=10)
    later = _script(PLAIN, "Thanks a lot. Bye now.")
    async with tenant_session(place.tenant) as session:
        await lines.save_script(session, place.line, later, author="owner")
    await _put_back(place)
    async with tenant_session(place.tenant) as session:
        now = (await lines.read_line(session, place.line)).script
        left_alone = await script_history.put_back_by_owner(session, "line", place.line)
        page = await page_of(session, include_spend=False)
        queued = await session.scalar(
            text("SELECT count(*) FROM outbox_messages WHERE job = 'put_job_notes_live'")
        )
    assert now is not None
    assert [s.sounds_like for s in now.stages] == [BRACKETED, "Thanks a lot. Bye now."]
    assert left_alone and page.fixes == [] and queued


async def test_a_fix_whose_line_changed_again_cannot_be_put_back_alone(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: the page claims a fix that no script holds any more."""
    place = await _repaired(monkeypatch, "moved", shown=3, of=10)
    async with tenant_session(place.tenant) as session:
        await lines.save_script(
            session, place.line, _script("Press the button you see."), author="owner"
        )
    async with tenant_session(place.tenant) as session:
        assert (await page_of(session, include_spend=False)).fixes == []
        with pytest.raises(ProblemError) as refused:
            await improve_fixes.fix_detail(session, "brackets")
    assert refused.value.code == "not_found"


async def test_a_put_back_from_a_page_read_before_another_save_is_refused(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await _repaired(monkeypatch, "stale", shown=3, of=10)
    async with tenant_session(place.tenant) as session:
        with pytest.raises(ProblemError) as refused:
            await improve_fixes.put_back(
                session,
                tenant_id=place.tenant,
                kind="brackets",
                place="inbound_line",
                place_id=place.line,
                expects=uuid7(),
                by=None,
            )
    assert refused.value.code == "fix_changed"


async def test_lines_are_left_out_once_the_older_version_is_gone(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    """FAILS IF: with the version before the repair pruned, lines are made up from another one."""
    place = await _repaired(monkeypatch, "pruned", shown=3, of=10)
    async with tenant_session(place.tenant) as session:
        await session.execute(text("DELETE FROM script_versions WHERE author <> 'pip_repair'"))
    async with tenant_session(place.tenant) as session:
        (where,) = (await improve_fixes.fix_detail(session, "brackets")).places
    assert where.lines == () and where.put_back is None


async def test_a_rule_in_the_agents_own_rules_is_a_fix_and_can_be_taken_out() -> None:
    """FAILS IF: a repair that changed no script is not shown, or putting it back leaves it in."""
    tenant, agent = await _account("rule")
    place = Repaired()
    place.tenant, place.agent = tenant, agent
    place.line = await _line(tenant, agent, _script(PLAIN))
    await _heard(place, NOW - timedelta(days=2), shown=0, of=5)
    async with tenant_session(tenant) as session:
        calls = (await session.execute(text("SELECT id FROM calls ORDER BY id LIMIT 2"))).scalars()
        showed = list(calls)
        heal = uuid7()
        await session.execute(
            text(
                "INSERT INTO agent_speech_heals (id, tenant_id, agent_id, kinds, block, habits, "
                "baseline, engine, source, rule_key, applied_at) VALUES (:id, :t, :a, "
                "ARRAY['suggested_answer'], 'Say a point once.', '{}', '{}', 'fake', 'ready', "
                "'ready:1', :at)"
            ),
            {"id": heal, "t": tenant, "a": agent, "at": NOW - timedelta(days=1)},
        )
    for call in showed:
        await _mistake(tenant, agent, call, "suggested_answer", NOW - timedelta(days=2))
    await _heard(place, NOW - timedelta(hours=1), shown=0, of=9)
    fix = await _fix(place)
    assert (fix.kind, fix.state) == ("suggested_answer", "fixed")
    assert (fix.before.shown, fix.before.of, fix.since.of) == (2, 5, 9)
    async with tenant_session(tenant) as session:
        (where,) = (await improve_fixes.fix_detail(session, "suggested_answer")).places
        assert where.repair.rule == "Say a point once." and where.lines == ()
        await improve_fixes.put_back(
            session,
            tenant_id=tenant,
            kind="suggested_answer",
            place="agent",
            place_id=agent,
            expects=heal,
            by=None,
        )
        assert (await page_of(session, include_spend=False)).fixes == []
        state = await session.scalar(
            text("SELECT ended_because FROM agent_speech_heals WHERE id = :h"), {"h": heal}
        )
    assert state == "by_person"


async def test_another_account_reads_and_puts_back_none_of_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    place = await _repaired(monkeypatch, "owner", shown=3, of=10)
    stranger, _ = await _account("other")
    async with tenant_session(stranger) as session:
        assert (await page_of(session, include_spend=False)).fixes == []
        with pytest.raises(ProblemError):
            await improve_fixes.fix_detail(session, "brackets")
        with pytest.raises(ProblemError):
            await improve_fixes.put_back(
                session,
                tenant_id=stranger,
                kind="brackets",
                place="inbound_line",
                place_id=place.line,
                expects=uuid7(),
                by=None,
            )


def test_every_mistake_is_attributed_to_its_own_lines_only() -> None:
    """A write repairs several mistakes: a line is this one's only where its own check named it."""
    before = _script(BRACKETED, "Thank you for your time.")
    after = _script(PLAIN, "Thank you. Goodbye now.")
    changes = improve_fixes._changed(before, after)
    assert len(changes) == 2
    lint = script_heal.LintContext()
    mine = improve_fixes._lines_of("brackets", before, changes, lint)
    assert [c.line.after for c in mine] == [PLAIN]


def test_what_a_search_found_is_never_called_made_up() -> None:
    """FAILS IF: a real call whose agent looked the answer up is read as one whose agent made it up.
    The call keeps how many replies searched and not which, so none of it is judged."""
    known = "We sell farm diaries."
    call = [
        call_mistakes.StoredTurn(0, "agent", "Hello, this is Asha."),
        call_mistakes.StoredTurn(1, "caller", "How do I add it?"),
        call_mistakes.StoredTurn(2, "agent", "Tap 'Install now'."),
    ]
    context = call_mistakes.CallContext(known=known)
    made_up = call_mistakes.mistakes_in(call, language="en-IN", context=context)
    assert made_up["invented_label"] == 2
    looked_up = call_mistakes.mistakes_in(call, language="en-IN", context=context, searched=True)
    assert looked_up == {k: at for k, at in made_up.items() if k != "invented_label"}
    assert call_mistakes.lookup_figures(call, knowledge_turns=1).searched
    assert not call_mistakes.lookup_figures(call, knowledge_turns=0).searched
    assert not call_mistakes.lookup_figures(call, knowledge_turns=None).searched


@pytest.mark.parametrize(
    ("since", "state"),
    [((0, 0), "waiting"), ((0, 7), "watching"), ((0, 8), "fixed"), ((1, 80), "back")],
)
def test_where_a_fix_stands(since: tuple[int, int], state: str) -> None:
    assert improve_fixes.fix_state(improve_fixes.Count(*since), enough=8) == state
