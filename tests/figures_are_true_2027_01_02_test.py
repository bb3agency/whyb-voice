"""Figures an owner or an admin reads that said more, or other, than the calls did: a campaign's own
Improve tab, an Inbound line's, whose turn a returned mistake is, what a line's results cost, and
the days the alarm list covers. Every account is minted here.
"""

from __future__ import annotations

import json
import uuid
from datetime import UTC, datetime, time, timedelta
from types import SimpleNamespace
from typing import Any, cast
from uuid import UUID

import pytest
from apps.api.agents.call_mistakes import mistakes_in
from apps.api.agents.mistake_fixes import Holder
from apps.api.analytics.window import today_ist
from apps.api.billing.plans import IST
from apps.api.campaigns import account_improve, diagnose
from apps.api.campaigns.account_improve import AccountMistake, MistakeAgent
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.inbound import lines
from apps.api.ops.alerts_service import alert_report
from sqlalchemy import text
from tests.improve_page_2027_01_01_test import _call, _campaign
from tests.script_heal_2026_11_24_test import _account
from whyb_shared.events import TranscriptTurn

pytestmark = pytest.mark.anyio

NOW = datetime.now(UTC)


def _steps(*states: str) -> str:
    return json.dumps(
        {"steps": [{"step": n, "name": f"S{n}", "state": s} for n, s in enumerate(states, 1)]}
    )


async def test_a_campaigns_own_page_blames_no_step_the_caller_passed_over() -> None:
    """FAILS IF: a question most callers passed over, going on to the end, is named as the step
    that loses the most people."""
    tenant, agent = await _account("passed-over")
    async with tenant_session(tenant) as session:
        campaign = await _campaign(session, tenant, agent)
        for progress, calls in (
            (_steps("reached", "not_reached", "reached"), 9),
            (_steps("reached", "reached", "not_reached"), 2),
        ):
            for _ in range(calls):
                await _call(session, tenant, agent, NOW, campaign_id=campaign)
                await session.execute(
                    text(
                        "UPDATE calls SET step_progress = CAST(:p AS jsonb) "
                        "WHERE campaign_id = :c AND step_progress IS NULL"
                    ),
                    {"p": progress, "c": campaign},
                )
        found = await diagnose.drop_off(session, Holder("campaign", campaign))
    assert (found.judged_calls, found.worst_step) == (11, 3)
    assert [s.lost_here for s in found.steps] == [0, 0, 2]
    assert [s.not_reached for s in found.steps] == [0, 9, 2], "the bar still says who reached it"


async def test_a_lines_figures_are_of_its_own_callers() -> None:
    """FAILS IF: a campaign's call-back placed through a line is read as the line's, whose script it
    never ran on, or the owner's paid test calls are in what the line's results cost."""
    tenant, agent = await _account("own-callers")
    async with tenant_session(tenant) as session:
        campaign = await _campaign(session, tenant, agent)
        line = await lines.create_line(
            session, tenant_id=tenant, agent_id=agent, name="Front desk", created_by=None
        )
        theirs = await _call(session, tenant, agent, NOW, inbound_line_id=line, goal_reached="yes")
        tested = await _call(session, tenant, agent, NOW, inbound_line_id=line, paid_test_call=True)
        again = await _call(
            session, tenant, agent, NOW,
            inbound_line_id=line, campaign_id=campaign, refusal_reason="price",
        )  # fmt: skip
        for call, rupees in ((theirs, 6), (tested, 30), (again, 4)):
            await session.execute(
                text(
                    "INSERT INTO credit_ledger (id, tenant_id, delta, reason, ref, balance_after, "
                    "occurred_at, created_at) VALUES (:id, :t, :d, 'usage', :ref, 0, now(), now())"
                ),
                {"id": uuid7(), "t": tenant, "d": -rupees, "ref": str(call)},
            )
        compared = await account_improve.compare_holders(session, include_spend=True)
        on_line = await diagnose.refusal_reasons(session, Holder("inbound_line", line))
        on_campaign = await diagnose.refusal_reasons(session, Holder("campaign", campaign))
    spent = {h.kind: int(h.spend_inr or 0) for h in compared.holders}
    assert spent == {"inbound_line": 6, "campaign": 4}
    assert on_line == []
    assert [r.reason for r in on_campaign] == ["price"]


def _turn(idx: int, speaker: str, words: str, start: int, end: int | None) -> TranscriptTurn:
    return TranscriptTurn(
        call_id="c", idx=idx, speaker=cast(Any, speaker), text=words, start_ms=start, end_ms=end
    )


def _after_the_answer(silence_ms: int, *, timed: bool = True) -> set[str]:
    answer = "The camp is on Sunday. It starts at ten."
    return set(
        mistakes_in(
            [
                _turn(0, "agent", "Hello, this is Asha.", 0, 2_000),
                _turn(1, "caller", "When is the camp?", 2_500, 4_000),
                _turn(2, "agent", answer, 4_500, 10_000 if timed else None),
                _turn(3, "agent", "The camp is on Sunday. Shall I note your name?",
                      10_000 + silence_ms, 15_000 + silence_ms),
                _turn(4, "caller", "Yes please.", 30_000, 31_000),
            ],
            language="en-IN",
        )
    )  # fmt: skip


def test_what_is_said_after_a_silence_is_not_one_long_reply() -> None:
    """FAILS IF: an answer, a silence the caller says nothing in and the agent's next words are
    read as one reply, which was too long and said a thing twice."""
    both = {"too_long", "repeated_turn"}
    assert both <= _after_the_answer(200), "in one breath it is one reply"
    assert not both & _after_the_answer(8_000)
    assert both <= _after_the_answer(8_000, timed=False), "no end is known, so no silence is"


def _mistake(agent: UUID, kind: str, state: str) -> AccountMistake:
    mistake = SimpleNamespace(kind=kind, state=state, calls_since_fix=0, fix_waiting=False)
    return AccountMistake(MistakeAgent(agent, "Asha"), cast(Any, mistake))


def test_whose_turn_a_returned_mistake_is_asks_only_the_agents_it_was_repaired_on() -> None:
    """FAILS IF: a fix Pip is at work on again is hidden as the owner's, because another agent has
    the same mistake and needs the owner."""
    fixed_on, another = uuid.uuid4(), uuid.uuid4()
    mistakes = [
        _mistake(fixed_on, "brackets", "script_fixing"),
        _mistake(another, "brackets", "owner_question"),
    ]
    turn = account_improve.turn_of_kind
    assert turn(mistakes, "brackets", {fixed_on}) == "pip"
    assert turn(mistakes, "brackets", {fixed_on, another}) == "owner"
    assert turn(mistakes, "too_long", {fixed_on}) == "calls"


async def test_the_alarm_list_covers_the_days_its_calendar_names() -> None:
    """FAILS IF: the usual days also list what was last seen the evening before they begin."""
    ours = f"days_{uuid.uuid4().hex[:8]}"
    evening = datetime.combine(today_ist() - timedelta(days=1), time(23, 59), tzinfo=IST)
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO platform_alerts (id, fingerprint, code, stage, severity, service, "
                "first_seen_at, last_seen_at, occurrences, cleared_at) VALUES (:id, :c, :c, "
                "'CORE_LOGIC', 'attention', 'workers', :at, :at, 1, :at)"
            ),
            {"id": uuid7(), "c": ours, "at": evening},
        )
    try:
        async with untenanted_session() as session:
            today = await alert_report(session, days=1, code_prefixes=(ours,))
            two_days = await alert_report(session, days=2, code_prefixes=(ours,))
        assert today.episodes == []
        assert [e.code for e in two_days.episodes] == [ours]
    finally:
        async with untenanted_session() as session:
            await session.execute(text("DELETE FROM platform_alerts WHERE code = :c"), {"c": ours})
