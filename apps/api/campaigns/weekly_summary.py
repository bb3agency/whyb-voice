"""Pip's weekly summary of an account (founder, 24-25 Nov 2026): one short paragraph about the
IST week that closed, written by `workers/weekly_summary` and shown on the Improve page.

The paragraph is written from `WeekFigures` alone: counts, rates, the name of the script step
that lost the most people and the name of the best campaign or line. No transcript, caller
word or phone number is read or sent (hard rule 6); `figures` is stored beside the paragraph
so the page shows the numbers it was written from.

THE MODEL WORKS OUT NO NUMBER. Every figure reaches it as the display string the page shows
(`insight_facts`): percentages are rounded here from the counts, and each rate travels with
the count it is out of, so the paragraph can quote rather than compute and the card and the
paragraph cannot disagree. `workers/insight_check` then holds the paragraph to those strings,
and `composed_summary` is the paragraph our own code writes when the model's still fails.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from dataclasses import MISSING, asdict, dataclass, fields, replace
from datetime import UTC, date, datetime, time, timedelta
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.plans import IST
from apps.api.campaigns import account_improve, diagnose, improve_fixes
from apps.api.campaigns.diagnose import STEPS_SQL, still_to_come_sql
from apps.api.campaigns.models import WEEKLY_SUMMARY_MAX
from apps.api.core.shares import percent_words, whole_percent
from apps.api.crm.cut_short import cut_short_sql
from apps.api.crm.goal_reached import REACHED_GOAL_SQL
from apps.api.crm.performance import CONNECTED_SQL
from apps.api.crm.stage_labels import stage_labels
from apps.api.db.base import uuid7
from apps.api.db.result import rowcount_of
from apps.api.db.session import session_tenant
from apps.api.quality.sampling import ist_week_start
from apps.api.tenancy.caller_words import caller_words_for

#: Calls placed or taken in a week before it gets a summary: below it there is nothing to say.
MIN_CALLS: Final = 5
#: Past summaries one read returns.
MAX_LISTED: Final = 26


@dataclass(frozen=True, slots=True)
class WeekFigures:
    week_start: str
    calls: int
    answered: int
    #: Outbound calls answered over outbound calls placed; None below `MIN_ANSWERED_CALLS`.
    answer_rate: float | None
    #: The script step that lost the most people across the account's judged calls.
    drop_off_step: str | None
    drop_off_lost: int
    goals: int
    #: What Pip fixed, as Improve lists it (`improve_fixes.fixes_made`).
    fixes: int
    best_name: str | None
    best_goal_rate: float | None
    #: What the business calls the people on its calls ("farmers", "customers").
    people_word: str = "people"
    #: The business's own name for a call that reached its goal (`crm.stage_labels`), or
    #: None while it has not named one.
    goal_name: str | None = None
    #: The counts `answer_rate` is out of and made of: its sample size.
    outgoing_placed: int = 0
    outgoing_answered: int = 0
    #: `answer_rate` as the whole percentage the page and the paragraph both say.
    answer_rate_pct: int | None = None
    #: The judged calls of the holder `drop_off_step` was read on.
    drop_off_judged: int = 0
    #: The best holder's answered calls, the count its goal rate is out of, and the goals.
    best_answered: int = 0
    best_goals: int = 0
    #: Calls a fault of ours ended, in `calls` and not in `answered`: why this week's answered
    #: calls are fewer than Performance shows.
    cut_short: int = 0
    best_goal_rate_pct: int | None = None
    #: The rule `goals` was counted by. A row stored before `crm/goal_reached` has none, and counted
    #: only the calls judged against a campaign's goal (`_recounted`).
    goals_by: str | None = None


def closed_week(moment: datetime) -> tuple[date, datetime, datetime]:
    """The IST week that had ended when `moment` fell: its Monday and its UTC half-open
    interval, as `kb_aggregation.closed_week` cuts it."""
    monday = ist_week_start(moment) - timedelta(days=7)
    since = datetime.combine(monday, time.min, tzinfo=IST)
    return monday, since.astimezone(UTC), (since + timedelta(days=7)).astimezone(UTC)


_AT: Final = "COALESCE(c.started_at, c.created_at)"
GOALS_BY: Final = "goal_reached"
#: A person the week's calls reached, read or not.
_ANSWERED: Final = f"{CONNECTED_SQL} AND NOT {cut_short_sql('c')}"
_REAL: Final = (
    "(c.campaign_id IS NOT NULL OR NOT (c.trial_call OR c.paid_test_call)) "
    # Nor our own check that a forwarded number reaches the client.
    "AND c.forwarding_test_id IS NULL "
    f"AND {_AT} >= :since AND {_AT} < :until"
)


async def _worst_step(
    session: AsyncSession, since: datetime, until: datetime
) -> tuple[str, int, int]:
    """Each holder's steps judged as `diagnose.drop_off` judges them, over the week; the step
    that lost the most people on any one holder, with that holder's judged calls."""
    rows = (
        await session.execute(
            text(
                "SELECT COALESCE(c.campaign_id, c.inbound_line_id) AS hid, "
                "(s->>'step')::int AS step, "
                "(array_agg(s->>'name' ORDER BY c.started_at DESC NULLS LAST))[1] AS name, "
                "count(*) FILTER (WHERE s->>'state' = 'reached') AS reached, "
                "count(*) FILTER (WHERE s->>'state' = 'not_reached') AS not_reached, "
                f"count(*) FILTER (WHERE {still_to_come_sql('s')}) AS stopped, "
                "count(*) FILTER (WHERE s->>'state' = 'unclear') AS unclear, count(*) AS judged "
                f"FROM calls c CROSS JOIN LATERAL {STEPS_SQL} s "
                f"WHERE {_REAL} AND (c.campaign_id IS NOT NULL OR c.inbound_line_id IS NOT NULL) "
                "AND (s->>'step') ~ '^[0-9]{1,3}$' "
                # Where a call we cut short had got to is no step's fault.
                f"AND NOT {cut_short_sql('c')} "
                "GROUP BY 1, 2 ORDER BY 1, 2 LIMIT :n"
            ),
            {
                "since": since,
                "until": until,
                "n": account_improve.MAX_HOLDERS * diagnose.MAX_STEPS,
            },
        )
    ).all()
    by_holder: dict[UUID, list[diagnose.StepCount]] = {}
    readings: dict[UUID, int] = {}
    for r in rows:
        readings[r.hid] = max(readings.get(r.hid, 0), int(r.judged))
        by_holder.setdefault(r.hid, []).append(
            diagnose.StepCount(
                step=int(r.step),
                name=str(r.name or ""),
                reached=int(r.reached),
                not_reached=int(r.not_reached),
                unclear=int(r.unclear),
                stopped=int(r.stopped),
            )
        )
    best: tuple[str, int, int] = ("", 0, 0)
    for hid, steps in by_holder.items():
        judged = readings[hid]
        if judged < diagnose.MIN_JUDGED_CALLS:
            continue
        for s in diagnose.with_losses(steps):
            if s.lost_here > best[1]:
                best = (s.name, s.lost_here, judged)
    return best


async def week_figures(session: AsyncSession, moment: datetime) -> WeekFigures:
    monday, since, until = closed_week(moment)
    tenant_id = await session_tenant(session)
    words = await caller_words_for(session, tenant_id)
    stages = await stage_labels(session, tenant_id=tenant_id)
    counts = (
        await session.execute(
            text(
                "SELECT count(*) FILTER (WHERE c.not_placed_reason IS NULL) AS calls, "
                # As Performance and the daily summary count it, but for the calls we cut short,
                # which are no person reached (D-1149) and are said beside it.
                f"count(*) FILTER (WHERE {_ANSWERED}) AS answered, "
                f"count(*) FILTER (WHERE {cut_short_sql('c')}) AS cut_short, "
                "count(*) FILTER (WHERE c.direction = 'outbound' "
                "AND c.not_placed_reason IS NULL) AS placed_out, "
                f"count(*) FILTER (WHERE c.direction = 'outbound' AND {_ANSWERED}) "
                "AS answered_out, "
                f"count(*) FILTER (WHERE {REACHED_GOAL_SQL}) AS goals "
                f"FROM calls c WHERE {_REAL}"
            ),
            {"since": since, "until": until},
        )
    ).one()
    step, lost, judged = await _worst_step(session, since, until)
    comparison = await account_improve.compare_holders(
        session, include_spend=False, now=until, since=since
    )
    best = comparison.best
    placed_out, answered_out = int(counts.placed_out), int(counts.answered_out)
    measured = placed_out >= diagnose.MIN_ANSWERED_CALLS
    best_measured = best is not None and best.goal_rate is not None
    return WeekFigures(
        week_start=monday.isoformat(),
        calls=int(counts.calls),
        answered=int(counts.answered),
        answer_rate=round(answered_out / placed_out, 4) if measured else None,
        drop_off_step=step or None,
        drop_off_lost=lost,
        goals=int(counts.goals),
        fixes=await improve_fixes.fixes_made(session, since=since, until=until),
        best_name=best.name if best else None,
        best_goal_rate=round(best.goal_rate, 4) if best and best.goal_rate is not None else None,
        people_word=words.callers,
        goal_name=stages.get("hot"),
        outgoing_placed=placed_out,
        outgoing_answered=answered_out,
        answer_rate_pct=whole_percent(answered_out, placed_out) if measured else None,
        drop_off_judged=judged if step else 0,
        best_answered=best.answered if best else 0,
        best_goals=best.goals if best else 0,
        cut_short=int(counts.cut_short),
        best_goal_rate_pct=(
            whole_percent(best.goals, best.answered) if best and best_measured else None
        ),
        goals_by=GOALS_BY,
    )


def _count(n: int) -> str:
    # Plain digits, no grouping: the check compares digit runs, and "1,200" is two of them.
    return str(n)


def insight_facts(figures: WeekFigures) -> dict[str, str]:
    """What the model is given: every figure as the string it must appear as, and only the
    figures that hold. A rate below its sample is left out together with the count it would
    be out of, so nothing invites the model to say it. The week's date is not a fact: the
    note says "last week", and its digits would let a stray figure pass the check."""
    facts: dict[str, str] = {
        "calls": _count(figures.calls),
        "answered": _count(figures.answered),
        "goals": _count(figures.goals),
        "fixes": _count(figures.fixes),
        "people_word": figures.people_word,
    }
    if figures.cut_short:
        facts["cut_short"] = _count(figures.cut_short)
    if figures.goal_name:
        facts["goal_name"] = figures.goal_name
    if figures.answer_rate_pct is not None:
        facts["answer_rate"] = percent_words(figures.outgoing_answered, figures.outgoing_placed)
        facts["outgoing_placed"] = _count(figures.outgoing_placed)
        facts["outgoing_answered"] = _count(figures.outgoing_answered)
    if figures.drop_off_step:
        facts["drop_off_step"] = figures.drop_off_step
        facts["drop_off_lost"] = _count(figures.drop_off_lost)
        facts["drop_off_judged"] = _count(figures.drop_off_judged)
    if figures.best_name:
        facts["best_name"] = figures.best_name
        if figures.best_goal_rate_pct is not None:
            facts["best_goal_rate"] = percent_words(figures.best_goals, figures.best_answered)
            facts["best_answered"] = _count(figures.best_answered)
    return facts


#: Facts the paragraph must say whenever they are given: the week's calls are the sample
#: everything else is out of, and the rest is what the owner reads the note for.
REQUIRED_FACTS: Final = ("calls", "cut_short", "answer_rate", "drop_off_step", "best_name")
#: A percentage is never said without the count it is out of.
PAIRED_FACTS: Final = {"answer_rate": "outgoing_placed", "best_goal_rate": "best_answered"}

#: What the model is told. The facts are the only things it may say; the owner reads the
#: result, so it names no provider (D-679) and is plain prose a phone screen shows. The
#: example's figures and names are invented and belong to no trade.
SYSTEM_PROMPT: Final = (
    "You write a short weekly note to a business owner about how their AI phone agents did "
    "last week. You are given FACTS as JSON. Every value is already worked out and written "
    "the way it must appear. Write one paragraph of at most 80 words in plain, friendly "
    "English.\n"
    "Rules:\n"
    "1. Use only the facts. Copy every number exactly as the facts write it, in digits, with "
    "its % sign where it has one. Never work out a number of your own: no totals, "
    "differences, averages, fractions or percentages, and no number written as a word.\n"
    "2. Always say how many calls there were (calls). When cut_short is given, say that we cut "
    "that many calls short.\n"
    "3. When answer_rate is given, say it with outgoing_placed, the outgoing calls it is "
    "out of.\n"
    "4. When drop_off_step is given, say it is the script step that lost the most people: "
    "drop_off_lost of drop_off_judged judged calls stopped there.\n"
    "5. When best_name is given, say it did best. When you give best_goal_rate, give "
    "best_answered beside it, the answered calls it is out of.\n"
    "6. Say how many fixes were made.\n"
    "7. Call the people on the calls people_word. goals counts calls, not people. When "
    "goal_name is given, call a reached goal by that name.\n"
    "8. Never add a name, a cause, a comparison with another week or advice the facts do "
    "not hold. A fact that is not given is not mentioned.\n"
    "9. No markdown, lists, headings, emoji or quotation marks. Do not name any company or "
    "technology provider.\n"
    "Example. FACTS: "
    '{"answer_rate": "40%", "answered": "30", "best_answered": "20", "best_goal_rate": '
    '"25%", "best_name": "Spring follow-up", "calls": "48", "fixes": "1", "goals": "6", '
    '"outgoing_answered": "16", "outgoing_placed": "40", "people_word": "customers"}\n'
    "Paragraph: Last week your agents had 48 calls and 30 were answered. 40% of 40 "
    "outgoing calls were picked up, and 6 calls reached the goal. Spring follow-up did "
    "best, reaching its goal on 25% of its 20 answered calls. 1 fix was made."
)


def prompt_facts(figures: WeekFigures) -> str:
    return json.dumps(insight_facts(figures), ensure_ascii=False, sort_keys=True)


def stored_figures(figures: WeekFigures) -> str:
    return json.dumps(asdict(figures), ensure_ascii=False, sort_keys=True)


def _plural(count: str, one: str, many: str) -> str:
    return f"{count} {one if count == '1' else many}"


def composed_summary(figures: WeekFigures) -> str:
    """The paragraph our own code writes from the same facts, for a week whose model answer
    still failed `insight_check` after its repair: plainer, and right by construction."""
    facts = insight_facts(figures)
    answered = facts["answered"]
    parts = [
        f"Last week your agents had {_plural(facts['calls'], 'call', 'calls')} and {answered} "
        f"{'was' if answered == '1' else 'were'} answered."
    ]
    if "cut_short" in facts:
        parts.append(f"We cut {_plural(facts['cut_short'], 'call', 'calls')} short.")
    if "answer_rate" in facts:
        placed = _plural(facts["outgoing_placed"], "outgoing call", "outgoing calls")
        parts.append(f"{facts['answer_rate']} of {placed} were picked up.")
    reached = _plural(facts["goals"], "call", "calls")
    parts.append(f"{reached} reached {facts.get('goal_name', 'the goal')}.")
    if "drop_off_step" in facts:
        parts.append(
            f"The step {facts['drop_off_step']} lost the most {facts['people_word']}: "
            f"{facts['drop_off_lost']} of {facts['drop_off_judged']} judged calls."
        )
    if "best_name" in facts:
        rate = ""
        if "best_goal_rate" in facts:
            base = _plural(facts["best_answered"], "answered call", "answered calls")
            rate = f", reaching its goal on {facts['best_goal_rate']} of its {base}"
        parts.append(f"{facts['best_name']} did best{rate}.")
    parts.append(f"{_plural(facts['fixes'], 'fix was', 'fixes were')} made.")
    return clean_summary(" ".join(parts))


def clean_summary(content: str | None) -> str:
    """The model's paragraph as one plain line, cut to what the column holds."""
    words = " ".join((content or "").replace("*", "").replace("#", "").split())
    return words[:WEEKLY_SUMMARY_MAX]


async def has_summary(session: AsyncSession, week_start: date) -> bool:
    return bool(
        (
            await session.execute(
                text("SELECT 1 FROM weekly_summaries WHERE week_start = :w"), {"w": week_start}
            )
        ).scalar()
    )


async def store(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    figures: WeekFigures,
    summary: str,
    model: str,
) -> bool:
    """Write the week's summary once; False when that week already has one."""
    result = await session.execute(
        text(
            "INSERT INTO weekly_summaries (id, tenant_id, week_start, summary, figures, model) "
            "VALUES (:id, :t, :w, :s, CAST(:f AS jsonb), :m) "
            "ON CONFLICT (tenant_id, week_start) DO NOTHING"
        ),
        {
            "id": uuid7(),
            "t": tenant_id,
            "w": date.fromisoformat(figures.week_start),
            "s": summary,
            "f": stored_figures(figures),
            "m": model,
        },
    )
    return bool(rowcount_of(result))


@dataclass(frozen=True, slots=True)
class StoredSummary:
    id: UUID
    week_start: date
    summary: str
    figures: dict[str, Any]
    created_at: datetime


async def list_summaries(session: AsyncSession, *, limit: int) -> Sequence[StoredSummary]:
    rows = (
        await session.execute(
            text(
                "SELECT id, week_start, summary, figures, created_at FROM weekly_summaries "
                "ORDER BY week_start DESC LIMIT :n"
            ),
            {"n": min(limit, MAX_LISTED)},
        )
    ).all()
    stored = [
        StoredSummary(
            id=r.id,
            week_start=r.week_start,
            summary=str(r.summary),
            figures=r.figures if isinstance(r.figures, dict) else {},
            created_at=r.created_at,
        )
        for r in rows
    ]
    return await _recounted(session, stored)


async def _recounted(
    session: AsyncSession, weeks: Sequence[StoredSummary]
) -> Sequence[StoredSummary]:
    """`weeks` with the ones whose goals were counted by the old rule (`WeekFigures.goals_by`) said
    again where the page's rule counts another number: one screen never gives two. Our own code
    writes those, from the stored figures without a best, which that rule named as well."""
    old = {w.week_start for w in weeks if w.figures.get("goals_by") is None}
    if not old:
        return weeks
    counted = {
        r.wk: int(r.goals)
        for r in await session.execute(
            text(
                f"SELECT (date_trunc('week', {_AT} AT TIME ZONE 'Asia/Kolkata'))::date AS wk, "
                f"count(*) FILTER (WHERE {REACHED_GOAL_SQL}) AS goals FROM calls c WHERE {_REAL} "
                "GROUP BY 1"
            ),
            {
                "since": datetime.combine(min(old), time.min, tzinfo=IST),
                "until": datetime.combine(max(old), time.min, tzinfo=IST) + timedelta(days=7),
            },
        )
    }
    known = {f.name for f in fields(WeekFigures)}
    needed = {f.name for f in fields(WeekFigures) if f.default is MISSING}
    out = []
    for w in weeks:
        goals = counted.get(w.week_start, 0)
        if w.week_start in old and needed <= w.figures.keys() and w.figures["goals"] != goals:
            kept = {k: v for k, v in w.figures.items() if k in known and not k.startswith("best_")}
            figures = WeekFigures(
                **{**kept, "goals": goals, "best_name": None, "best_goal_rate": None}
            )
            w = replace(w, summary=composed_summary(figures), figures=asdict(figures))
        out.append(w)
    return out


__all__ = [
    "MAX_LISTED",
    "MIN_CALLS",
    "PAIRED_FACTS",
    "REQUIRED_FACTS",
    "SYSTEM_PROMPT",
    "StoredSummary",
    "WeekFigures",
    "clean_summary",
    "closed_week",
    "composed_summary",
    "has_summary",
    "insight_facts",
    "list_summaries",
    "prompt_facts",
    "store",
    "stored_figures",
    "week_figures",
]
