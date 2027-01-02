"""The account-wide Improve page (founder, 24-25 Nov 2026): what would make results better
across every campaign and Inbound line, or belongs to the account itself. A campaign's or
line's own Improve tab (`diagnose.py`, `learning.py`) owns its controls; this module only
finds the patterns that span them and names the holder to fix.

What waits for the owner is `improve_needs.py`, and what Pip repaired is `improve_fixes.py`; this
module holds what both stand on and what the page says beside them: the calling numbers, the
campaigns and lines compared, the mistakes nobody has repaired yet and the contact lists.

Every reading is a bounded query under the caller's RLS session over the last `WINDOW_DAYS`
days, on the same definitions the holder tabs use (`learning.ANSWERED_SQL`,
`diagnose.EARLY_HANG_UP_S`, `diagnose.MIN_ANSWERED_CALLS`, `crm/goal_reached`), so a figure here
and the same figure on a campaign's tab cannot disagree. Only ids, counts, enum columns, step names
and the business's own names and scripts are read, never transcript words (hard rule 6).

Money is the client's charge for each holder's calls (`credit_ledger` `usage` debits keyed by
call id, as `results.summary` reads one campaign's), summed as NUMERIC into a Decimal (hard
rule 7).

Not here, on purpose: each person's best hour to be called. Reusing one campaign's call data
to time another campaign's call to the same person needs a reading of the DPDP purpose limits
first, so it waits on that decision.
"""

from __future__ import annotations

import statistics
from collections.abc import Collection, Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents import call_mistakes
from apps.api.agents.call_mistakes import LESSONS
from apps.api.agents.mistake_fixes import HolderKind
from apps.api.billing.rates import ROUNDING
from apps.api.campaigns import diagnose
from apps.api.campaigns.diagnose import STEPS_SQL, still_to_come_sql
from apps.api.campaigns.improve_fixes import Repair
from apps.api.campaigns.learning import ANSWERED_SQL, PICKED_UP_SQL, chance_better
from apps.api.compliance.caller_ref import ANONYMIZED_PREFIX
from apps.api.core.settings import get_settings
from apps.api.crm.call_times import CALLED_SINCE_SQL
from apps.api.crm.cut_short import cut_short_sql
from apps.api.crm.goal_reached import REACHED_GOAL_SQL
from apps.api.crm.lead_definition import REAL_CALL_SQL

WINDOW_DAYS: Final = diagnose.WINDOW_DAYS
#: Campaigns and lines compared, most answered calls first.
MAX_HOLDERS: Final = 30
#: Calling numbers watched, most calls first.
MAX_NUMBERS: Final = 10
#: IST weeks drawn per calling number.
NUMBER_WEEKS: Final = 8
#: A number's last week against the four before it.
RECENT_DAYS: Final = 7
BASELINE_DAYS: Final = 28
#: Calls placed before a number's answer rate is judged: in its last week, and in the four
#: weeks before. Fewer is chance.
MIN_RECENT_PLACED: Final = 30
MIN_BASELINE_PLACED: Final = 60
#: The answer rate falling to this share of its own baseline or lower is a sharp drop, the
#: pattern a number carriers have started labelling as spam shows.
SPAM_DROP_RATIO: Final = 0.6
#: Agents whose mistakes are read, the ones with the most of them first.
MAX_AGENTS: Final = 10
#: One person rung by two or more campaigns inside this many days is called too often.
TOO_OFTEN_DAYS: Final = 7
#: Opening lines differing by fewer words than this are the same length.
MIN_OPENING_WORDS_DIFF: Final = 4

_CENT: Final = Decimal("0.01")

#: Whose turn a mistake is: the owner's, Pip's, our team's, or nobody's until the next calls.
#: `owner_chose`: they put their own line back, knowing it causes it.
Turn = Literal["owner", "pip", "calls", "team", "owner_chose"]


def window_start(now: datetime | None, days: int = WINDOW_DAYS) -> datetime:
    return (now or datetime.now(UTC)) - timedelta(days=days)


def _rate(part: int, whole: int, minimum: int) -> float | None:
    return part / whole if whole >= minimum and whole > 0 else None


# --- 1. Number health ----------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class NumberWeek:
    week_start: date
    placed: int
    answered: int


@dataclass(frozen=True, slots=True)
class NumberHealth:
    e164: str
    weeks: list[NumberWeek]
    recent_placed: int
    recent_answered: int
    baseline_placed: int
    baseline_answered: int
    #: Its answer rate clearly fell: to `SPAM_DROP_RATIO` of its own four weeks before or less, on
    #: enough calls in both, by more than luck gives (`_clearly_fell`).
    dropped: bool = False

    @property
    def recent_rate(self) -> float | None:
        return _rate(self.recent_answered, self.recent_placed, MIN_RECENT_PLACED)

    @property
    def baseline_rate(self) -> float | None:
        return _rate(self.baseline_answered, self.baseline_placed, MIN_BASELINE_PLACED)


def _clearly_fell(numbers: list[NumberHealth]) -> list[NumberHealth]:
    """`numbers` with the ones whose answer rate clearly fell marked.

    The ratio alone calls luck a drop where few people ever pick up: one in ten falls to one in
    thirty on a third of such weeks. So the fall must also be likelier than the console's
    `campaign_best_false_chance`, shared among the numbers that could have shown one, as the best
    campaign is named (`best_verdict`)."""
    judged = [n for n in numbers if n.recent_rate is not None and n.baseline_rate is not None]
    if not judged:
        return numbers
    needed = 1 - get_settings().campaign_best_false_chance / len(judged)
    fell = {
        n.e164
        for n in judged
        if (n.recent_rate or 0.0) <= (n.baseline_rate or 0.0) * SPAM_DROP_RATIO
        and chance_better(
            base_successes=n.recent_answered,
            base_people=n.recent_placed,
            other_successes=n.baseline_answered,
            other_people=n.baseline_placed,
        )
        >= needed
    }
    return [replace(n, dropped=n.e164 in fell) for n in numbers]


_OUTBOUND_REAL: Final = (
    "c.direction = 'outbound' AND c.from_e164 IS NOT NULL AND c.not_placed_reason IS NULL "
    "AND NOT (c.trial_call OR c.paid_test_call)"
)
_AT: Final = "COALESCE(c.started_at, c.created_at)"


async def number_health(
    session: AsyncSession, *, now: datetime | None = None
) -> list[NumberHealth]:
    moment = now or datetime.now(UTC)
    recent_since = moment - timedelta(days=RECENT_DAYS)
    baseline_since = recent_since - timedelta(days=BASELINE_DAYS)
    weeks_since = moment - timedelta(weeks=NUMBER_WEEKS)
    totals = (
        await session.execute(
            text(
                "SELECT c.from_e164 AS e164, "
                f"count(*) FILTER (WHERE {_AT} >= :recent) AS recent_placed, "
                f"count(*) FILTER (WHERE {_AT} >= :recent AND {PICKED_UP_SQL}) "
                "AS recent_answered, "
                f"count(*) FILTER (WHERE {_AT} < :recent AND {_AT} >= :base) AS base_placed, "
                f"count(*) FILTER (WHERE {_AT} < :recent AND {_AT} >= :base "
                f"AND {PICKED_UP_SQL}) AS base_answered "
                f"FROM calls c WHERE {_OUTBOUND_REAL} AND {CALLED_SINCE_SQL} "
                "GROUP BY 1 ORDER BY count(*) DESC, 1 LIMIT :n"
            ),
            {
                "recent": recent_since,
                "base": baseline_since,
                "since": min(baseline_since, weeks_since),
                "n": MAX_NUMBERS,
            },
        )
    ).all()
    if not totals:
        return []
    numbers = [str(r.e164) for r in totals]
    week_rows = (
        await session.execute(
            text(
                f"SELECT c.from_e164 AS e164, (date_trunc('week', {_AT} AT TIME ZONE "
                "'Asia/Kolkata'))::date AS wk, count(*) AS placed, "
                f"count(*) FILTER (WHERE {PICKED_UP_SQL}) AS answered "
                f"FROM calls c WHERE {_OUTBOUND_REAL} AND {CALLED_SINCE_SQL} "
                "AND c.from_e164 = ANY(:numbers) GROUP BY 1, 2 ORDER BY 1, 2"
            ),
            {"since": weeks_since, "numbers": numbers},
        )
    ).all()
    by_number: dict[str, list[NumberWeek]] = {n: [] for n in numbers}
    for r in week_rows:
        by_number[str(r.e164)].append(NumberWeek(r.wk, int(r.placed), int(r.answered)))
    return _clearly_fell(
        [
            NumberHealth(
                e164=str(r.e164),
                weeks=by_number[str(r.e164)],
                recent_placed=int(r.recent_placed),
                recent_answered=int(r.recent_answered),
                baseline_placed=int(r.base_placed),
                baseline_answered=int(r.base_answered),
            )
            for r in totals
        ]
    )


# --- 2 and 3. Compare campaigns and lines, and what each result cost --------------------------


@dataclass(frozen=True, slots=True)
class HolderFigures:
    kind: HolderKind
    id: UUID
    name: str
    placed: int
    #: Of them, the ones somebody picked up, whatever became of the call.
    picked_up: int
    #: Of those, the ones that say something of the script (`learning.ANSWERED_SQL`), which its
    #: goal and early hang-ups are out of.
    answered: int
    goals: int
    early: int
    judged: int
    dropped: int
    #: The client's charge for the holder's calls in the window; None when the reader may not
    #: see money.
    spend_inr: Decimal | None
    opening_words: int | None
    steps: int | None
    #: The campaign's own calling hours as "HH:MM-HH:MM"; None for a line or the default window.
    calling_hours: str | None

    @property
    def answer_rate(self) -> float | None:
        return _rate(self.picked_up, self.placed, diagnose.MIN_ANSWERED_CALLS)

    @property
    def goal_rate(self) -> float | None:
        return _rate(self.goals, self.answered, diagnose.MIN_ANSWERED_CALLS)

    @property
    def early_rate(self) -> float | None:
        return _rate(self.early, self.answered, diagnose.MIN_ANSWERED_CALLS)

    @property
    def drop_off_share(self) -> float | None:
        """Judged calls that ended with steps of the script still to come."""
        return _rate(self.dropped, self.judged, diagnose.MIN_JUDGED_CALLS)

    @property
    def cost_per_goal_inr(self) -> Decimal | None:
        if self.spend_inr is None or self.goals == 0:
            return None
        return (self.spend_inr / self.goals).quantize(_CENT, rounding=ROUNDING)


DifferenceKind = Literal["opening_length", "step_count", "calling_hours"]


@dataclass(frozen=True, slots=True)
class Difference:
    kind: DifferenceKind
    best: str
    others: str
    #: What Pip is asked to write into another holder's script; None where the difference is
    #: one of the holder's own settings (its calling hours), which the owner changes there.
    instruction: str | None


BestState = Literal["too_few", "too_close", "named"]


@dataclass(frozen=True, slots=True)
class BestVerdict:
    state: BestState
    best: HolderFigures | None = None
    #: The chance the top holder's goal rate beats the other measured holders' pooled
    #: (`learning.chance_better`); None below two measured holders.
    chance: float | None = None
    chance_needed: float | None = None


@dataclass(frozen=True, slots=True)
class Comparison:
    holders: list[HolderFigures]
    verdict: BestVerdict
    differences: list[Difference] = field(default_factory=list)
    total_spend_inr: Decimal | None = None
    total_goals: int = 0

    @property
    def best(self) -> HolderFigures | None:
        return self.verdict.best

    @property
    def total_cost_per_goal_inr(self) -> Decimal | None:
        if self.total_spend_inr is None or self.total_goals == 0:
            return None
        return (self.total_spend_inr / self.total_goals).quantize(_CENT, rounding=ROUNDING)


#: As `diagnose.drop_off` judges: where a call we cut short had got to is no step's fault.
_JUDGED: Final = f"jsonb_typeof(c.step_progress->'steps') = 'array' AND NOT {cut_short_sql('c')}"
_DROPPED: Final = (
    f"{_JUDGED} AND EXISTS (SELECT 1 FROM {STEPS_SQL} s WHERE {still_to_come_sql('s')})"
)
#: A call that says something of the script, or that reached the goal all the same (a booking made
#: before we broke the call): a goal is always out of the calls it is counted among.
_COUNTED: Final = f"({ANSWERED_SQL} OR {REACHED_GOAL_SQL})"


def _figures_sql(kind: HolderKind) -> str:
    column = "c.campaign_id" if kind == "campaign" else "c.inbound_line_id"
    real = (
        "TRUE"
        if kind == "campaign"
        # A campaign's call-back placed through a line names both. It is the campaign's: its
        # goal and its charge are counted there, and counted here too it was two goals for
        # one charge.
        else "NOT (c.trial_call OR c.paid_test_call) AND c.forwarding_test_id IS NULL "
        "AND c.campaign_id IS NULL"
    )
    return (
        f"SELECT '{kind}' AS kind, {column} AS hid, "
        "count(*) FILTER (WHERE c.not_placed_reason IS NULL) AS placed, "
        f"count(*) FILTER (WHERE {PICKED_UP_SQL}) AS picked_up, "
        f"count(*) FILTER (WHERE {_COUNTED}) AS answered, "
        f"count(*) FILTER (WHERE {REACHED_GOAL_SQL}) AS goals, "
        f"count(*) FILTER (WHERE {ANSWERED_SQL} AND c.outcome_tag = 'hung_up_early' "
        "AND c.duration_s <= :early) AS early, "
        f"count(*) FILTER (WHERE {_JUDGED}) AS judged, "
        f"count(*) FILTER (WHERE {_DROPPED}) AS dropped "
        f"FROM calls c WHERE {column} IS NOT NULL AND {real} "
        f"AND {CALLED_SINCE_SQL} AND {_AT} < :until "
        "GROUP BY 2"
    )


def _script_shape(script: Any) -> tuple[int | None, int | None]:
    """Words in the opening line and the step count of a structured script; None for none."""
    if not isinstance(script, dict) or script.get("raw_override") is not None:
        return None, None
    opening = str(script.get("opening_line") or "").split()
    # `stages` since 10 Oct 2026, `steps` before (`CallScript.schema_version`).
    steps = script.get("stages") or script.get("steps")
    return (len(opening) or None), (len(steps) if isinstance(steps, list) and steps else None)


def _hours(value: Any) -> str | None:
    if isinstance(value, dict) and value.get("start") and value.get("end"):
        return f"{value['start']}-{value['end']}"
    return None


async def compare_holders(
    session: AsyncSession,
    *,
    include_spend: bool,
    now: datetime | None = None,
    since: datetime | None = None,
) -> Comparison:
    """The last `WINDOW_DAYS` days to `now`, or the calls from `since` to `now` (the weekly
    summary's closed week)."""
    until = now or datetime.now(UTC)
    since = since or window_start(until)
    rows = (
        await session.execute(
            text(
                f"SELECT * FROM ({_figures_sql('campaign')} UNION ALL "
                f"{_figures_sql('inbound_line')}) f "
                "ORDER BY f.answered DESC, f.placed DESC, f.hid LIMIT :n"
            ),
            {
                "since": since,
                "until": until,
                "early": diagnose.EARLY_HANG_UP_S,
                "n": MAX_HOLDERS,
            },
        )
    ).all()
    if not rows:
        return Comparison(
            holders=[],
            verdict=BestVerdict("too_few"),
            total_spend_inr=Decimal("0.00") if include_spend else None,
        )
    campaign_ids = [r.hid for r in rows if r.kind == "campaign"]
    line_ids = [r.hid for r in rows if r.kind == "inbound_line"]
    details: dict[UUID, Any] = {}
    for row in (
        await session.execute(
            text(
                "SELECT id, name, script, calling_hours FROM campaigns WHERE id = ANY(:c) "
                "AND archived_at IS NULL UNION ALL "
                "SELECT id, name, script, NULL FROM inbound_lines WHERE id = ANY(:l) "
                "AND archived_at IS NULL"
            ),
            {"c": campaign_ids, "l": line_ids},
        )
    ).all():
        details[row.id] = row
    spend: dict[UUID, Decimal] = {}
    if include_spend:
        for row in (
            await session.execute(
                text(
                    # The id is made text before the join: that cast may not run in an index
                    # condition under row security. No debit is older than its call, so the
                    # window's start bounds the ledger as well.
                    "WITH held AS MATERIALIZED (SELECT c.tenant_id, c.id::text AS ref, "
                    "COALESCE(c.campaign_id, c.inbound_line_id) AS hid FROM calls c "
                    "WHERE (c.campaign_id = ANY(:c) OR c.inbound_line_id = ANY(:l)) "
                    # The owner's paid test calls of a line are in none of its figures.
                    f"AND (c.campaign_id IS NOT NULL OR {REAL_CALL_SQL}) "
                    f"AND {CALLED_SINCE_SQL} AND {_AT} < :until) "
                    "SELECT k.hid, coalesce(-sum(l.delta), 0) AS spent FROM held k "
                    "JOIN credit_ledger l ON l.tenant_id = k.tenant_id AND l.reason = 'usage' "
                    "AND l.ref = k.ref WHERE l.delta < 0 AND l.occurred_at >= :since GROUP BY 1"
                ),
                {"c": campaign_ids, "l": line_ids, "since": since, "until": until},
            )
        ).all():
            spend[row.hid] = Decimal(row.spent).quantize(_CENT, rounding=ROUNDING)
    holders: list[HolderFigures] = []
    for r in rows:
        detail = details.get(r.hid)
        if detail is None:
            continue  # archived since: its own page is gone, so nothing links to it
        words, steps = _script_shape(detail.script)
        holders.append(
            HolderFigures(
                kind=r.kind,
                id=r.hid,
                name=str(detail.name),
                placed=int(r.placed),
                picked_up=int(r.picked_up),
                answered=int(r.answered),
                goals=int(r.goals),
                early=int(r.early),
                judged=int(r.judged),
                dropped=int(r.dropped),
                spend_inr=spend.get(r.hid, Decimal("0.00")) if include_spend else None,
                opening_words=words,
                steps=steps,
                calling_hours=_hours(detail.calling_hours),
            )
        )
    verdict = best_verdict(holders)
    return Comparison(
        holders=holders,
        verdict=verdict,
        differences=differences(verdict.best, holders) if verdict.best else [],
        total_spend_inr=(
            sum((h.spend_inr or Decimal("0.00") for h in holders), Decimal("0.00"))
            if include_spend
            else None
        ),
        total_goals=sum(h.goals for h in holders),
    )


def best_verdict(holders: list[HolderFigures]) -> BestVerdict:
    """The holder with the highest goal rate, named only when it is clearly ahead.

    Two or more holders need enough answered calls to have a rate: a single measured holder
    has nothing to be best against. Then the top one is named only when the chance that its
    rate beats the others' pooled reaches `1 - chance / k`, `chance` being the console's
    `campaign_best_false_chance`: the chance of naming a best that is not really ahead,
    shared among the k measured holders it could have been (Bonferroni), since the top of k
    noisy rates is the most overstated of k. Ranking raw rates
    is the error Evan Miller's "How Not To Sort By Average Rating" (evanmiller.org, 2009,
    read 29 Nov 2026) describes, a few lucky calls outranking many; and "Use what works"
    copies the best holder's opening and steps into the others, so a lucky week must not
    decide it."""
    measured = [h for h in holders if h.goal_rate is not None]
    if len(measured) < 2:
        return BestVerdict("too_few")
    top = max(measured, key=lambda h: (h.goal_rate or 0.0, h.answered))
    rest = [h for h in measured if h.id != top.id]
    chance = chance_better(
        base_successes=sum(h.goals for h in rest),
        base_people=sum(h.answered for h in rest),
        other_successes=top.goals,
        other_people=top.answered,
    )
    needed = 1 - get_settings().campaign_best_false_chance / len(measured)
    if top.goals == 0 or chance < needed:
        return BestVerdict("too_close", chance=chance, chance_needed=needed)
    return BestVerdict("named", best=top, chance=chance, chance_needed=needed)


def differences(best: HolderFigures, holders: list[HolderFigures]) -> list[Difference]:
    """What is measurably different about the best holder against the other measured ones.
    Each is computed from the scripts and settings; one with no value on either side is not
    said."""
    others = [h for h in holders if h.goal_rate is not None and h.id != best.id]
    found: list[Difference] = []
    words = [h.opening_words for h in others if h.opening_words is not None]
    if best.opening_words is not None and words:
        typical = round(statistics.median(words))
        if abs(best.opening_words - typical) >= MIN_OPENING_WORDS_DIFF:
            shorter = best.opening_words < typical
            found.append(
                Difference(
                    kind="opening_length",
                    best=f"{best.opening_words} words",
                    others=f"{typical} words",
                    instruction=(
                        f"Make the opening line {'shorter' if shorter else 'longer'}, about "
                        f"{best.opening_words} words, as on “{best.name}”, which reaches "
                        "its goal most often. Keep the AI and recording notices it says. Keep "
                        "the steps as they are."
                    ),
                )
            )
    counts = [h.steps for h in others if h.steps is not None]
    if best.steps is not None and counts:
        typical_steps = statistics.median(counts)
        if abs(best.steps - typical_steps) >= 1:
            found.append(
                Difference(
                    kind="step_count",
                    best=f"{best.steps} steps",
                    others=f"{typical_steps:g} steps",
                    instruction=(
                        f"Rework the script into {best.steps} steps, as on “{best.name}”, "
                        "which reaches its goal most often. Keep the opening line and its "
                        "notices as they are."
                    ),
                )
            )
    if best.kind == "campaign" and best.calling_hours is not None:
        other_hours = [h.calling_hours for h in others if h.kind == "campaign"]
        differ = [h for h in other_hours if h != best.calling_hours]
        if other_hours and len(differ) * 2 >= len(other_hours):
            common = statistics.mode([h or "all day" for h in differ])
            found.append(
                Difference(
                    kind="calling_hours",
                    best=best.calling_hours,
                    others=common,
                    instruction=None,
                )
            )
    return found


# --- 4. Mistakes nobody has repaired yet ----------------------------------------------------


@dataclass(frozen=True, slots=True)
class MistakeAgent:
    id: UUID
    name: str


@dataclass(frozen=True, slots=True)
class AccountMistake:
    """One kind of mistake as one agent of the account has it (`call_mistakes.agent_mistakes`)."""

    agent: MistakeAgent
    mistake: call_mistakes.AgentMistake


#: Whose turn an open mistake is. Every state left out is settled: a repair is in and no call since
#: has shown the mistake, or enough calls went by without it.
_TURN: Final[dict[call_mistakes.AgentState, Turn]] = {
    "owner_question": "owner",
    "needs_pip": "owner",
    "script_fixing": "pip",
    "script_rolled_back": "pip",
    "agent_testing": "pip",
    "agent_unseen": "calls",
    "agent_waiting": "calls",
    "script_undone": "owner_chose",
    "with_team": "team",
}


def turn_of(mistake: call_mistakes.AgentMistake) -> Turn | None:
    """Whose turn `mistake` is, None once it is settled. A repair that calls have shown the mistake
    after has not settled it, whatever its own row says."""
    if mistake.state == "script_proposed":
        return "owner" if mistake.fix_waiting else "calls"
    if mistake.state in _TURN:
        return _TURN[mistake.state]
    return "calls" if mistake.calls_since_fix else None


def turn_of_kind(mistakes: Sequence[AccountMistake], kind: str, agents: Collection[UUID]) -> Turn:
    """Whose turn `kind` is for `agents`, the ones Pip repaired it on: another agent of the account
    may have the same mistake, and whose turn it is there is not said of this repair."""
    turns = [
        turn
        for m in mistakes
        if m.mistake.kind == kind
        and m.agent.id in agents
        and (turn := turn_of(m.mistake)) is not None
    ]
    return "owner" if "owner" in turns else turns[0] if turns else "calls"


async def account_mistakes(
    session: AsyncSession, *, now: datetime | None = None, kinds: Collection[str] | None = None
) -> list[AccountMistake]:
    """Every agent's mistakes on real calls in the window, each with who has it now. `kinds` reads
    only the agents that made one of those."""
    agents = (
        await session.execute(
            text(
                "SELECT a.id, a.name FROM (SELECT m.agent_id, count(*) AS n FROM call_mistakes m "
                "WHERE m.call_started_at >= :since AND m.kind = ANY(:kinds) GROUP BY 1) shown "
                "JOIN agents a ON a.id = shown.agent_id WHERE a.deleted_at IS NULL "
                "AND a.archived_at IS NULL ORDER BY shown.n DESC, a.id LIMIT :n"
            ),
            {"since": window_start(now), "kinds": sorted(kinds or LESSONS), "n": MAX_AGENTS},
        )
    ).all()
    found: list[AccountMistake] = []
    for row in agents:
        agent = MistakeAgent(row.id, str(row.name))
        for mistake in await call_mistakes.agent_mistakes(session, agent.id, now=now):
            found.append(AccountMistake(agent, mistake))
    return found


@dataclass(frozen=True, slots=True)
class OpenMistake:
    kind: str
    label: str
    #: Real calls in the window that showed it, and the campaigns and lines they were on.
    calls: int
    holders: int
    agents: list[MistakeAgent]
    turn: Turn


async def open_mistakes(
    session: AsyncSession,
    mistakes: Sequence[AccountMistake],
    repairs: Sequence[Repair],
    *,
    now: datetime | None = None,
) -> list[OpenMistake]:
    """The mistakes being worked on that ask nothing of the owner, most calls first: the ones that
    do are cards (`improve_needs`), and the repaired ones are Pip's (`improve_fixes`). A call from
    before the repair of its own script or agent is that repair's, never one still to fix."""
    open_now = [
        (m, turn)
        for m in mistakes
        if (turn := turn_of(m.mistake)) is not None and turn != "owner" and not m.mistake.fixed_at
    ]
    if not open_now:
        return []
    rows = await session.execute(
        text(
            "SELECT m.kind, count(DISTINCT m.call_id) AS calls, "
            "count(DISTINCT COALESCE(c.campaign_id, c.inbound_line_id)) AS holders "
            "FROM unnest(CAST(:kinds AS text[]), CAST(:agents AS uuid[])) AS o(kind, agent_id) "
            "JOIN call_mistakes m ON m.kind = o.kind AND m.agent_id = o.agent_id "
            "JOIN calls c ON c.id = m.call_id WHERE m.call_started_at >= :since "
            f"AND {REAL_CALL_SQL} AND NOT EXISTS (SELECT 1 FROM unnest("
            "CAST(:repaired AS text[]), CAST(:places AS uuid[]), CAST(:ats AS timestamptz[])) "
            "AS r(kind, place, at) WHERE r.kind = m.kind AND m.call_started_at < r.at "
            "AND r.place IN (COALESCE(c.campaign_id, c.inbound_line_id), c.agent_id)) "
            "GROUP BY m.kind"
        ),
        {
            "kinds": [m.mistake.kind for m, _ in open_now],
            "agents": [m.agent.id for m, _ in open_now],
            "since": window_start(now),
            "repaired": [r.kind for r in repairs],
            "places": [r.place_id for r in repairs],
            "ats": [r.at for r in repairs],
        },
    )
    counted = {str(r.kind): (int(r.calls), int(r.holders)) for r in rows}
    found: dict[str, OpenMistake] = {}
    for m, turn in open_now:
        kind = m.mistake.kind
        calls, holders = counted.get(kind, (0, 0))
        if calls == 0:
            continue  # only the owner's own test calls showed it, or none since its repair
        had = found.get(kind)
        found[kind] = OpenMistake(
            kind=kind,
            label=m.mistake.label,
            calls=calls,
            holders=holders,
            agents=[*(had.agents if had else []), m.agent],
            turn=had.turn if had else turn,
        )
    return sorted(found.values(), key=lambda o: (-o.calls, o.kind))


# --- 5. Contact list health ----------------------------------------------------------------


async def calls_were_checked(session: AsyncSession, *, now: datetime | None = None) -> bool:
    """Whether any real call of the window was read for mistakes: without one, no mistake found
    says nothing."""
    return bool(
        await session.scalar(
            text(
                "SELECT EXISTS (SELECT 1 FROM calls c JOIN transcript_turns t ON t.call_id = c.id "
                f"WHERE {CALLED_SINCE_SQL} AND {REAL_CALL_SQL})"
            ),
            {"since": window_start(now)},
        )
    )


@dataclass(frozen=True, slots=True)
class ContactHealth:
    #: Everybody on the account's current campaign lists.
    on_lists: int
    #: People on the account's current campaign lists who are on a do-not-call list.
    on_dnc: int
    #: People on those lists whose every try failed to connect.
    unreachable: int
    #: People rung by two or more campaigns in the last `TOO_OFTEN_DAYS` days.
    called_too_often: int
    too_often_days: int


async def contact_health(session: AsyncSession, *, now: datetime | None = None) -> ContactHealth:
    row = (
        await session.execute(
            text(
                # IN and not EXISTS or a join: the list is then read once and kept, where either of
                # those may be planned as an index read or two for everybody on every list.
                "SELECT count(DISTINCT cc.phone_e164) AS listed, "
                "count(DISTINCT cc.phone_e164) FILTER (WHERE cc.status = 'dnc_blocked' "
                "OR cc.phone_e164 IN (SELECT d.phone_e164 FROM dnc_list d)) "
                "AS dnc, count(DISTINCT cc.phone_e164) FILTER (WHERE cc.status = 'failed') "
                "AS failed FROM campaign_contacts cc JOIN campaigns k ON k.id = cc.campaign_id "
                # An erased person's row is kept, numberless and blocked: nobody on any list.
                "WHERE k.archived_at IS NULL AND left(cc.phone_e164, length(:anon)) <> :anon"
            ),
            {"anon": ANONYMIZED_PREFIX},
        )
    ).one()
    often = (
        await session.execute(
            text(
                # A call held back that never rang (`not_placed_reason`) did not reach them.
                "SELECT count(*) FROM (SELECT c.to_e164 FROM calls c "
                "WHERE c.direction = 'outbound' AND c.campaign_id IS NOT NULL "
                "AND c.not_placed_reason IS NULL "
                f"AND c.to_e164 IS NOT NULL AND {CALLED_SINCE_SQL} "
                "GROUP BY 1 HAVING count(DISTINCT c.campaign_id) >= 2) x"
            ),
            {"since": window_start(now, TOO_OFTEN_DAYS)},
        )
    ).scalar_one()
    return ContactHealth(
        on_lists=int(row.listed),
        on_dnc=int(row.dnc),
        unreachable=int(row.failed),
        called_too_often=int(often),
        too_often_days=TOO_OFTEN_DAYS,
    )


__all__ = [
    "MAX_HOLDERS",
    "MAX_NUMBERS",
    "MIN_BASELINE_PLACED",
    "MIN_RECENT_PLACED",
    "NUMBER_WEEKS",
    "SPAM_DROP_RATIO",
    "TOO_OFTEN_DAYS",
    "WINDOW_DAYS",
    "AccountMistake",
    "BestState",
    "BestVerdict",
    "Comparison",
    "ContactHealth",
    "Difference",
    "HolderFigures",
    "MistakeAgent",
    "NumberHealth",
    "NumberWeek",
    "OpenMistake",
    "Turn",
    "account_mistakes",
    "best_verdict",
    "calls_were_checked",
    "compare_holders",
    "contact_health",
    "differences",
    "number_health",
    "open_mistakes",
    "turn_of",
    "turn_of_kind",
]
