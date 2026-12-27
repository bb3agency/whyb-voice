"""Repairs of an agent's call mistakes in its own call rules (D-1089, D-1156).

Most mistakes on real calls are how the agent talks, not a line of any script. The repair is one
rule against one mistake, and this module owns the rules of one agent: what each says, which are
in force, how each is judged, and whose turn it is when one does not help.

A row of `agent_speech_heals` is one TRY: one rule against one mistake. It goes in after a
replay showed that it helps (`workers/repair_replay`); one the replay did not favour is kept as
`unproven`, so the next try is a different rule and a person can read what was tried. Once those are
spent the best of them goes in once ON TRIAL (`rule_on_trial`), because some mistakes no replay can
judge, and its calls decide: a person is asked only when it comes back. The rules in
force are the rows watching or fixed, so taking one out is settling its row, and one mistake's
rule never decides another's. Together they stay inside `speech_heal_block_max_chars`: a new one
that does not fit takes the place of the oldest that held (`room_for`).

The rules are read last in the agent's call rules (`whyb_shared.engine.call_instructions`,
`AgentConfig.speech_habits`), after everything else on a call. They come from
`repair_rules.json`, from the concrete words the agent keeps using (`agents/speech_habits`), from
the model when those are spent, or from a person. None may speak of the opening, the notices, AI,
recording, do-not-call, a price or the instructions (`repair_map.rule_allowed`).

The loop runs as the healer playbook `speech_habit_fix` (`workers/speech_heal`).
"""

from __future__ import annotations

import json
from collections.abc import Collection, Iterable, Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import datetime
from math import comb
from typing import Any, Final, Literal, Protocol
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.spoken_guard import textbook_note

from apps.api.agents.live_apply import queue_live_apply
from apps.api.agents.models import SpeechHealEnding, SpeechHealSource, SpeechHealState
from apps.api.agents.repair_map import SUPERSEDED, ready_rules
from apps.api.db.base import uuid7
from apps.api.healer.playbooks import SPEECH_HABIT_FIX

#: The healer playbook that runs the loop (`healer/playbooks.PLAYBOOKS`).
PLAYBOOK: Final = SPEECH_HABIT_FIX
#: The reason a heal's republish carries on `live_apply_runs`.
LIVE_APPLY_REASON: Final = "speech_habits"

#: The kinds whose first rule names the agent's own words: the opener it keeps using, the line it
#: said twice.
HABIT_KINDS: Final = frozenset(
    {
        "same_opening",
        "same_closing",
        "said_again",
        "asked_again",
        "formal_words",
        "brackets",
        "opened_again",
    }
)

#: The longest single phrase the block quotes: a habit is a few words or one sentence, and a
#: longer quote would spend the budget on one item.
ITEM_MAX_CHARS: Final = 120


@dataclass(frozen=True, slots=True)
class Phrase:
    text: str
    #: How many times the agent said it across the calls read (or calls, for a line).
    count: int


@dataclass(frozen=True, slots=True)
class Swap:
    formal: str
    spoken: str
    count: int


@dataclass(frozen=True, slots=True)
class Habits:
    """The concrete words of each habit, most used first."""

    openers: tuple[Phrase, ...] = ()
    closers: tuple[Phrase, ...] = ()
    lines: tuple[Phrase, ...] = ()
    words: tuple[Swap, ...] = ()
    brackets: tuple[Phrase, ...] = ()
    greetings: tuple[Phrase, ...] = ()

    def as_json(self) -> dict[str, Any]:
        return {
            "openers": [[p.text, p.count] for p in self.openers],
            "closers": [[p.text, p.count] for p in self.closers],
            "lines": [[p.text, p.count] for p in self.lines],
            "words": [[s.formal, s.spoken, s.count] for s in self.words],
            "brackets": [[p.text, p.count] for p in self.brackets],
            "greetings": [[p.text, p.count] for p in self.greetings],
        }

    @classmethod
    def from_json(cls, raw: Mapping[str, Any] | None) -> Habits:
        if not raw:
            return cls()

        def phrases(key: str) -> tuple[Phrase, ...]:
            return tuple(Phrase(str(t), int(n)) for t, n in raw.get(key) or ())

        return cls(
            openers=phrases("openers"),
            closers=phrases("closers"),
            lines=phrases("lines"),
            words=tuple(Swap(str(f), str(s), int(n)) for f, s, n in raw.get("words") or ()),
            brackets=phrases("brackets"),
            greetings=phrases("greetings"),
        )


# --- the rules ---------------------------------------------------------------------------

#: What the agent's rules open with. English like every platform rule; the engine reads them on
#: every turn, so every word costs on every turn.
BLOCK_LEAD: Final = "Learned from your own calls:"
#: The block's old opening, on rows from before D-1156.
OLD_LEAD: Final = "Habits from your own calls, to stop:"
_OPENERS: Final = "Never start a reply with {items}."
_CLOSERS: Final = "Never end a reply with {items}."
_LINES: Final = "Say each of these at most once a call: {items}."
_WORDS: Final = "Never use {items}."
_BRACKETS: Final = "Never say anything in brackets, as you did with {items}."
_GREETINGS: Final = "Greet only in your first turn, never again with {items}."

#: The longest rule built from the agent's own words: it may quote several.
WORDS_RULE_MAX_CHARS: Final = 260


def _quoted(items: Sequence[Phrase]) -> str:
    return ", ".join(f"“{p.text}”" for p in items)


def _sentences(h: Habits) -> list[str]:
    parts: list[str] = []
    if h.openers:
        parts.append(_OPENERS.format(items=_quoted(h.openers)))
    if h.closers:
        parts.append(_CLOSERS.format(items=_quoted(h.closers)))
    if h.lines:
        parts.append(_LINES.format(items=_quoted(h.lines)))
    if h.words:
        pairs = [(s.formal, s.spoken) for s in h.words]
        parts.append(_WORDS.format(items=textbook_note(pairs)))
    if h.brackets:
        parts.append(_BRACKETS.format(items=_quoted(h.brackets)))
    if h.greetings:
        parts.append(_GREETINGS.format(items=_quoted(h.greetings)))
    return parts


_LISTS: Final = ("openers", "closers", "lines", "words", "brackets", "greetings")


def words_rule(habits: Habits, max_chars: int = WORDS_RULE_MAX_CHARS) -> tuple[str, Habits]:
    """The rule naming the words of `habits` within `max_chars`, and the words it kept: over
    budget, the least-used of the longest list goes first. '' when there are none to name."""
    kept = habits
    while True:
        rule = " ".join(_sentences(kept))
        if len(rule) <= max_chars:
            return rule, kept
        longest = max(_LISTS, key=lambda name: (len(getattr(kept, name)), -_LISTS.index(name)))
        kept = replace(kept, **{longest: getattr(kept, longest)[:-1]})


def compose(rules: Iterable[str]) -> str:
    """The agent's rules as its calls carry them, each said once; '' for none. One we no longer
    stand by (`repair_map.SUPERSEDED`) is left out."""
    said = [
        rule
        for rule in dict.fromkeys(rule.strip() for rule in rules)
        if rule and rule not in SUPERSEDED
    ]
    return " ".join([BLOCK_LEAD, *said]) if said else ""


@dataclass(frozen=True, slots=True)
class Rule:
    """One rule a try may put in: its words, where they come from, and which of its source."""

    text: str
    source: SpeechHealSource
    key: str
    habits: Habits = field(default_factory=Habits)


def taken_out[T: Try](heals: Sequence[T], kind: str) -> list[T]:
    """The rules against `kind` a person took out of this agent: none is offered to it again. A
    dismissal, which took nothing out, is none (`close_tries`)."""
    return [
        h
        for h in heals
        if kind in h.kinds and h.ended_because == "by_person" and h.rule_key != DISMISSED
    ]


def rules_to_try(
    kind: str,
    tries: Sequence[Heal],
    *,
    words: Habits | None,
    in_force: str,
    refused: Sequence[Heal] = (),
) -> list[Rule]:
    """The rules against `kind` not among its `tries` (`counted`) or `refused` (`taken_out`), best
    first: the agent's own words, then the ready ones. One it already carries is no change, so it
    is left out."""
    used = {h.rule_key for h in (*tries, *refused)}
    out = {h.rule for h in refused}
    found: list[Rule] = []
    if words is not None:
        rule, kept = words_rule(words)
        if rule:
            found.append(Rule(rule, "words", "words", kept))
    found += [Rule(r, "ready", f"ready:{n}") for n, r in enumerate(ready_rules(kind), 1)]
    return [r for r in found if r.key not in used and r.text not in in_force and r.text not in out]


# --- the watch ---------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class Tally:
    """Checked calls of one agent and what they showed, before a rule or after it."""

    calls: int = 0
    #: Calls showing each kind asked about.
    kinds: Mapping[str, int] = field(default_factory=dict)
    #: Mistake rows of every kind no rule in force is against.
    other: int = 0

    def as_json(self) -> dict[str, Any]:
        return {"calls": self.calls, "kinds": dict(self.kinds), "other": self.other}

    @classmethod
    def from_json(cls, raw: Mapping[str, Any] | None) -> Tally:
        raw = raw or {}
        kinds = raw.get("kinds") or {}
        return cls(
            calls=int(raw.get("calls") or 0),
            kinds={str(k): int(v) for k, v in kinds.items()},
            other=int(raw.get("other") or 0),
        )


def tally(
    calls: Iterable[Sequence[str]], kinds: Iterable[str], *, beside: Iterable[str] = ()
) -> Tally:
    """A `Tally` of `calls`, each the mistake kinds it showed. Kinds in `beside` have a rule of
    their own in force, so they are neither asked about nor counted as other mistakes."""
    wanted, ruled = frozenset(kinds), frozenset(beside)
    count = 0
    by: dict[str, int] = {}
    other = 0
    for shown in calls:
        count += 1
        for kind in set(shown):
            if kind in wanted:
                by[kind] = by.get(kind, 0) + 1
            elif kind not in ruled:
                other += 1
    return Tally(calls=count, kinds=by, other=other)


def rise_by_luck(before: Tally, after: Tally) -> float:
    """How likely luck alone puts so many of the other mistakes on the calls after: were a call as
    likely to show one as before, each would fall on either side by the number of calls there (the
    exact test of two Poisson rates)."""
    calls, rows = before.calls + after.calls, before.other + after.other
    if not before.calls or not after.calls:
        return 1.0
    share = after.calls / calls
    return sum(
        comb(rows, n) * share**n * (1 - share) ** (rows - n) for n in range(after.other, rows + 1)
    )


Verdict = Literal["fixed", "came_back", "worse"]


def _per_100(rows: int, calls: int) -> float:
    return rows * 100 / calls if calls else 0.0


def verdict(
    kind: str,
    baseline: Tally,
    after: Tally,
    *,
    enough_calls: int,
    fixed_max_calls: int,
    worse_per_100_calls: int,
    chance_percent: int,
) -> Verdict | None:
    """What the watched calls say of a rule against `kind`; None while they say nothing yet. A
    mistake on more calls than a repaired one may show is back at once: no number of calls after
    that would keep the rule. Whether the agent's other mistakes rose needs `enough_calls`, and a
    rise that luck seldom explains: a new agent's rule often has one call before it, and one
    call's count says little of the next eight. Harm is undone on half the proof a win needs, so
    twice `chance_percent`."""
    if after.kinds.get(kind, 0) > fixed_max_calls:
        return "came_back"
    if after.calls < enough_calls:
        return None
    rise = _per_100(after.other, after.calls) - _per_100(baseline.other, baseline.calls)
    rose = rise > worse_per_100_calls and rise_by_luck(baseline, after) <= 2 * chance_percent / 100
    return "worse" if rose else "fixed"


# --- the rows ----------------------------------------------------------------------------

_COLUMNS: Final = (
    "id, agent_id, kinds, block, habits, state, ended_because, baseline, outcome, "
    "applied_at, settled_at, engine, source, rule_key, proof, watched_from, live_apply_run_id"
)

IN_FORCE: Final = ("watching", "fixed")
#: The key of the row that closes a mistake's tries without taking a rule out.
DISMISSED: Final = "dismissed"
#: What a `not_judged` row's proof says when what the calls ran on is gone (`Standing` `waiting`).
CALLS_GONE: Final[Mapping[str, bool]] = {"calls_gone": True}
#: The endings that count as a try of the mistake: the rule did not help, or the replay could not
#: show that any would.
TRIED: Final = frozenset(
    {"came_back", "worse", "no_win", "not_reproduced", "not_judged", "no_wording"}
)


@dataclass(frozen=True, slots=True)
class Heal:
    """One try: one rule against one mistake of one agent."""

    id: UUID
    agent_id: UUID
    kinds: frozenset[str]
    block: str
    habits: Habits
    state: SpeechHealState
    ended_because: SpeechHealEnding | None
    baseline: Tally
    outcome: Mapping[str, Any]
    applied_at: datetime
    settled_at: datetime | None
    #: None on a row from before D-1156.
    engine: str | None = None
    source: SpeechHealSource | None = None
    rule_key: str | None = None
    proof: Mapping[str, Any] | None = None
    watched_from: datetime | None = None
    live_apply_run_id: UUID | None = None

    @property
    def rule(self) -> str:
        """The rule as the agent's rules carry it, without the old block's own opening."""
        return self.block.removeprefix(OLD_LEAD).strip()

    @property
    def since(self) -> datetime:
        return self.watched_from or self.applied_at

    @property
    def last_at(self) -> datetime:
        return self.settled_at or self.applied_at


def _heal(row: Any) -> Heal:
    return Heal(
        id=row[0],
        agent_id=row[1],
        kinds=frozenset(str(k) for k in row[2] or ()),
        block=str(row[3] or ""),
        habits=Habits.from_json(row[4]),
        state=row[5],
        ended_because=row[6],
        baseline=Tally.from_json(row[7]),
        outcome=row[8] or {},
        applied_at=row[9],
        settled_at=row[10],
        engine=row[11],
        source=row[12],
        rule_key=row[13],
        proof=row[14],
        watched_from=row[15],
        live_apply_run_id=row[16],
    )


@dataclass(frozen=True, slots=True)
class PlatformRule:
    """A rule every client's agents carry, and when an operator accepted it."""

    text: str
    accepted_at: datetime


async def platform_rules(session: AsyncSession) -> dict[str, PlatformRule]:
    """The rules an operator accepted for every client's agents, by the mistake each is against."""
    rows = await session.execute(
        text(
            "SELECT kind, rule, accepted_at FROM platform_call_rules WHERE retired_at IS NULL "
            "ORDER BY accepted_at, id"
        )
    )
    return {str(kind): PlatformRule(str(rule), at) for kind, rule, at in rows}


async def live_block(session: AsyncSession, *, agent_id: UUID) -> str:
    """The rules on the agent's calls now: the ones every agent carries, then its own in the order
    they went in. '' when there is none. Of the blocks from before D-1156 only the newest counts."""
    rows = await session.execute(
        text(
            "SELECT block FROM agent_speech_heals WHERE agent_id = :a "
            "AND state IN ('watching', 'fixed') AND (engine IS NOT NULL OR id = (SELECT id FROM "
            "agent_speech_heals WHERE agent_id = :a AND state IN ('watching', 'fixed') "
            "AND engine IS NULL ORDER BY applied_at DESC, id DESC LIMIT 1)) "
            "ORDER BY applied_at, id"
        ),
        {"a": agent_id},
    )
    own = [str(block).removeprefix(OLD_LEAD) for (block,) in rows]
    shared = [rule.text for rule in (await platform_rules(session)).values()]
    return compose([*shared, *own])


async def heals_of(session: AsyncSession, agent_id: UUID, *, since: datetime) -> list[Heal]:
    """The agent's tries made or settled since `since`, and from before it whichever rule is still
    in force or was taken out by a person, newest first."""
    rows = (
        await session.execute(
            text(
                f"SELECT {_COLUMNS} FROM agent_speech_heals WHERE agent_id = :a "
                "AND (applied_at >= :since OR settled_at >= :since "
                "OR state IN ('watching', 'fixed') OR ended_because = 'by_person') "
                "ORDER BY applied_at DESC, id DESC"
            ),
            {"a": agent_id, "since": since},
        )
    ).all()
    return [_heal(r) for r in rows]


def rules_in_force[T: Try](heals: Sequence[T]) -> list[T]:
    """The rules the agent's calls carry, oldest first, among `heals` (newest first)."""
    return [h for h in reversed(heals) if h.state in IN_FORCE and h.engine is not None]


def in_force[T: Try](heals: Sequence[T], kind: str) -> T | None:
    return next((h for h in rules_in_force(heals) if kind in h.kinds), None)


def decided_at(
    heals: Sequence[Try], kind: str, shared: Mapping[str, PlatformRule]
) -> datetime | None:
    """When a person last decided about `kind` for this agent: dismissed it, or gave every agent a
    rule against it. Calls and tries from before then say nothing about what callers hear now."""
    told = [h.last_at for h in heals if kind in h.kinds and h.ended_because == "by_person"]
    if kind in shared:
        told.append(shared[kind].accepted_at)
    return max(told, default=None)


def counted[T: Try](heals: Sequence[T], kind: str, *, since: datetime | None = None) -> list[T]:
    """The tries of `kind` that did not help, newest first, since a person last decided about it
    (`decided_at`). One judged before D-1156 is none: several mistakes were judged by one block
    then, on an engine that is gone."""
    return [
        h
        for h in heals
        if h.engine is not None
        and kind in h.kinds
        and h.ended_because in TRIED
        and not _calls_gone(h)
        and (since is None or h.last_at > since)
    ]


#: The key of a rule put in once the replays were spent, before the key it was tried under.
ON_TRIAL: Final = "trial:"


def was_on_trial(tries: Iterable[Try]) -> bool:
    return any((h.rule_key or "").startswith(ON_TRIAL) for h in tries)


def failed_rules(tries: Iterable[Heal | FleetHeal]) -> frozenset[str]:
    """The rules callers heard the mistake after, or that made another one likelier."""
    return frozenset(h.rule for h in tries if h.rule and h.ended_because in ("came_back", "worse"))


def _made(heal: Try, arm: str) -> float | None:
    """The share of a try's replayed replies that made the mistake; None where none was replayed."""
    counts = (heal.proof or {}).get(arm) or {}
    replies = int(counts.get("replies") or 0)
    return int(counts.get("made") or 0) / replies if replies else None


def rule_on_trial(
    kind: str, tries: Sequence[Heal], refused: Sequence[Heal], *, in_force: str
) -> Rule | None:
    """The rule a mistake gets once its replays are spent (`counted` tries). Of the ones replayed,
    the one that made it rarer by most without spoiling another reply. Where no replay could judge
    any, the first rule we ship against it. None where every replay said it does not help."""
    out = {h.rule for h in refused} | failed_rules(tries)
    helped: list[tuple[float, Heal]] = []
    judged = False
    for heal in tries:
        after, before = _made(heal, "after"), _made(heal, "before")
        if after is None or before is None:
            continue
        judged = True
        if heal.ended_because == "no_win" and after < before and heal.rule not in out:
            helped.append((after, heal))
    if helped:
        _share, best = min(helped, key=lambda found: found[0])
        assert best.source is not None
        return Rule(best.rule, best.source, f"{ON_TRIAL}{best.rule_key}", best.habits)
    if judged:
        return None
    return next(
        (
            Rule(rule, "ready", f"{ON_TRIAL}ready:{n}")
            for n, rule in enumerate(ready_rules(kind), 1)
            if rule not in out and rule not in in_force
        ),
        None,
    )


def _calls_gone(heal: Try) -> bool:
    return bool((heal.proof or {}).get("calls_gone"))


#: Where the repair of one mistake of one agent stands:
#: - `watching`: a proved rule is in, and calls are being counted.
#: - `held`: enough calls went by without it.
#: - `unseen`: replayed as it happened, the agent did not do it again; the next calls will say.
#: - `waiting`: the campaign or line whose calls showed it has ended, so there is nothing to
#:   replay them on; the next call that shows it begins the repair. Not a try.
#: - `testing`: the next rule is about to be, or is being, replayed.
#: - `spent`: the tries are used up, so a person has it.
Standing = Literal["watching", "held", "unseen", "waiting", "testing", "spent"]


def standing(
    kind: str,
    heals: Sequence[Try],
    *,
    last_seen: datetime,
    max_tries: int,
    since: datetime | None = None,
) -> Standing:
    """`heals` newest first; `last_seen` is the newest call on the engine in use that showed it,
    and `since` when a person last decided about it (`decided_at`)."""
    current = in_force(heals, kind)
    if current is not None:
        return "held" if current.state == "fixed" else "watching"
    if since is not None and last_seen <= since:
        return "unseen"
    tries = counted(heals, kind, since=since)
    if len(tries) >= max_tries:
        return "spent"
    if tries and last_seen <= tries[0].last_at:
        if tries[0].ended_because == "not_reproduced":
            return "unseen"
        if tries[0].ended_because == "not_judged":
            # The same call again would say the same: nothing there can prove a repair.
            return "spent"
    gone = next((h for h in heals if kind in h.kinds and _calls_gone(h)), None)
    if gone is not None and last_seen <= gone.last_at:
        return "waiting"
    return "testing"


def room_for(rule: str, heals: Sequence[Heal], shared: Iterable[str], max_chars: int) -> list[Heal]:
    """The rules to take out so that `rule` fits beside the agent's others and the ones every agent
    carries (`shared`): the ones that held, oldest first. Raises `ValueError` when it does not fit
    even then: the rest are being watched, and their calls decide first."""
    everywhere = list(shared)
    kept = rules_in_force(heals)
    out: list[Heal] = []
    while len(compose([*everywhere, *(h.rule for h in kept), rule])) > max_chars:
        oldest = next((h for h in kept if h.state == "fixed"), None)
        if oldest is None:
            raise ValueError("no room")
        kept.remove(oldest)
        out.append(oldest)
    return out


async def _insert(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID,
    kind: str,
    rule: Rule,
    engine: str,
    baseline: Tally,
    proof: Mapping[str, Any] | None,
    ended_because: SpeechHealEnding | None,
) -> UUID | None:
    inserted = (
        await session.execute(
            text(
                "INSERT INTO agent_speech_heals (id, tenant_id, agent_id, kinds, block, habits, "
                "state, ended_because, baseline, engine, source, rule_key, proof, applied_at, "
                "watched_from, settled_at, created_at, updated_at) VALUES (:id, :t, :a, "
                "ARRAY[CAST(:k AS text)], :b, CAST(:h AS jsonb), CAST(:s AS text), "
                "CAST(:e AS text), CAST(:base AS jsonb), :engine, :source, :key, "
                "CAST(:proof AS jsonb), now(), now(), "
                "CASE WHEN CAST(:s AS text) = 'watching' THEN NULL ELSE now() END, now(), now()) "
                "ON CONFLICT (agent_id, (kinds[1])) WHERE state IN ('watching', 'fixed') "
                "AND engine IS NOT NULL DO NOTHING RETURNING id"
            ),
            {
                "id": uuid7(),
                "t": tenant_id,
                "a": agent_id,
                "k": kind,
                "b": rule.text,
                "h": json.dumps(rule.habits.as_json(), ensure_ascii=False),
                "s": "watching" if ended_because is None else "unproven",
                "e": ended_because,
                "base": json.dumps(baseline.as_json()),
                "engine": engine,
                "source": rule.source,
                "key": rule.key,
                "proof": None if proof is None else json.dumps(dict(proof)),
            },
        )
    ).scalar_one_or_none()
    return None if inserted is None else UUID(str(inserted))


async def republish(
    session: AsyncSession, *, tenant_id: UUID, agent_id: UUID, heal_id: UUID | None = None
) -> None:
    """Put the agent's rules as they now stand on its lines and campaigns."""
    run_id = await queue_live_apply(
        session, scope="agent", reason=LIVE_APPLY_REASON, tenant_id=tenant_id, agent_id=agent_id
    )
    if heal_id is not None:
        await session.execute(
            text("UPDATE agent_speech_heals SET live_apply_run_id = :r WHERE id = :id"),
            {"r": run_id, "id": heal_id},
        )


async def put_in(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID,
    kind: str,
    rule: Rule,
    engine: str,
    baseline: Tally,
    proof: Mapping[str, Any] | None,
    making_room: Sequence[Heal] = (),
) -> UUID | None:
    """Put `rule` into the agent's call rules and republish it, in this transaction. None when a
    rule against the mistake is in already, which the partial unique index decides."""
    heal_id = await _insert(
        session,
        tenant_id=tenant_id,
        agent_id=agent_id,
        kind=kind,
        rule=rule,
        engine=engine,
        baseline=baseline,
        proof=proof,
        ended_because=None,
    )
    if heal_id is None:
        return None
    for heal in making_room:
        await take_out(session, heal, state="retired", because="made_room")
    await republish(session, tenant_id=tenant_id, agent_id=agent_id, heal_id=heal_id)
    return heal_id


async def keep_unproven(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID,
    kind: str,
    rule: Rule,
    engine: str,
    because: SpeechHealEnding,
    proof: Mapping[str, Any] | None,
) -> None:
    """Keep a try no caller heard, with what the replay showed of it."""
    await _insert(
        session,
        tenant_id=tenant_id,
        agent_id=agent_id,
        kind=kind,
        rule=rule,
        engine=engine,
        baseline=Tally(),
        proof=proof,
        ended_because=because,
    )


async def take_out(
    session: AsyncSession,
    heal: Heal,
    *,
    state: Literal["rolled_back", "retired"],
    because: SpeechHealEnding,
    after: Tally | None = None,
) -> bool:
    """Take a rule out of the agent's call rules, as a CAS on the state it was read in. The caller
    republishes. False when another run settled it first."""
    outcome = {**(after.as_json() if after is not None else dict(heal.outcome)), "was": heal.state}
    result = await session.execute(
        text(
            "UPDATE agent_speech_heals SET state = :s, ended_because = :e, "
            "outcome = CAST(:o AS jsonb), settled_at = now(), updated_at = now() "
            "WHERE id = :id AND state = :was"
        ),
        {"s": state, "e": because, "o": json.dumps(outcome), "id": heal.id, "was": heal.state},
    )
    return bool(getattr(result, "rowcount", 0))


async def keep(session: AsyncSession, heal: Heal, *, after: Tally) -> bool:
    """Settle a watched rule as held, as a CAS on it still watching."""
    result = await session.execute(
        text(
            "UPDATE agent_speech_heals SET state = 'fixed', outcome = CAST(:o AS jsonb), "
            "settled_at = now(), updated_at = now() WHERE id = :id AND state = 'watching'"
        ),
        {"o": json.dumps(after.as_json()), "id": heal.id},
    )
    return bool(getattr(result, "rowcount", 0))


@dataclass(frozen=True, slots=True)
class Published:
    """Where a rule's way onto the agent's lines stands."""

    #: When its calls begin; None while no call is known to carry it.
    at: datetime | None
    #: The publish gave up on this agent: its calls still run on the rules from before.
    refused: bool = False


async def published(session: AsyncSession, heal: Heal) -> Published:
    """Whether `heal`'s rule reached the agent's lines, read off the live apply that carries it or
    the newer one that took that one's place. A run gone from the books finished long ago."""
    if heal.live_apply_run_id is None:
        return Published(heal.since)
    row = (
        await session.execute(
            text(
                "WITH RECURSIVE runs AS (SELECT id, superseded_by, finished_at, failures, 1 AS n "
                "FROM live_apply_runs WHERE id = :r UNION ALL SELECT l.id, l.superseded_by, "
                "l.finished_at, l.failures, runs.n + 1 FROM live_apply_runs l "
                "JOIN runs ON l.id = runs.superseded_by WHERE runs.n < 50) "
                "SELECT finished_at, EXISTS (SELECT 1 FROM jsonb_array_elements(failures) f "
                "WHERE f->>'agent_id' = :a) FROM runs ORDER BY n DESC LIMIT 1"
            ),
            {"r": heal.live_apply_run_id, "a": str(heal.agent_id)},
        )
    ).first()
    if row is None:
        return Published(heal.since)
    finished, refused = row
    if refused:
        return Published(None, refused=True)
    return Published(None if finished is None else max(heal.since, finished))


async def watch_again(session: AsyncSession, heal: Heal, *, engine: str) -> None:
    """The agent moved to another voice engine: what callers of the old one heard says nothing
    about this one, so the rule's calls are counted from now."""
    await session.execute(
        text(
            "UPDATE agent_speech_heals SET engine = :engine, state = 'watching', "
            "settled_at = NULL, watched_from = now(), updated_at = now() "
            "WHERE id = :id AND state = :was"
        ),
        {"engine": engine, "id": heal.id, "was": heal.state},
    )


async def close_tries(
    session: AsyncSession, *, tenant_id: UUID, agent_id: UUID, kind: str, engine: str
) -> None:
    """A person dismissed the mistake: the tries so far are closed, and the healer begins again if
    callers hear it after now."""
    await session.execute(
        text(
            "INSERT INTO agent_speech_heals (id, tenant_id, agent_id, kinds, block, habits, state, "
            "ended_because, baseline, engine, source, rule_key, applied_at, settled_at, "
            "created_at, updated_at) VALUES (:id, :t, :a, ARRAY[CAST(:k AS text)], 'dismissed', "
            "'{}', 'retired', 'by_person', '{}', :engine, 'team', :dismissed, now(), now(), "
            "now(), now())"
        ),
        {
            "id": uuid7(),
            "t": tenant_id,
            "a": agent_id,
            "k": kind,
            "engine": engine,
            "dismissed": DISMISSED,
        },
    )


@dataclass(frozen=True, slots=True)
class FleetHeal:
    """`Heal` as the operator's board reads it across clients. `rule` is None where it quotes the
    agent's own words, which stay on its account."""

    id: UUID
    tenant_id: UUID
    client_slug: str
    agent_id: UUID
    agent_name: str
    kinds: tuple[str, ...]
    state: SpeechHealState
    ended_because: SpeechHealEnding | None
    block_chars: int
    calls_watched: int
    applied_at: datetime
    settled_at: datetime | None
    engine: str | None
    source: SpeechHealSource | None
    rule_key: str | None
    rule: str | None
    proof: Mapping[str, Any] | None

    @property
    def last_at(self) -> datetime:
        return self.settled_at or self.applied_at


class Try(Protocol):
    """What a try is judged by, wherever it was read: `Heal` in the client's own session,
    `FleetHeal` across clients."""

    @property
    def kinds(self) -> Collection[str]: ...

    @property
    def state(self) -> SpeechHealState: ...

    @property
    def ended_because(self) -> SpeechHealEnding | None: ...

    @property
    def engine(self) -> str | None: ...

    @property
    def rule_key(self) -> str | None: ...

    @property
    def proof(self) -> Mapping[str, Any] | None: ...

    @property
    def last_at(self) -> datetime: ...


async def fleet_heals(
    session: AsyncSession, *, since: datetime, limit: int, decisions: bool = False
) -> list[FleetHeal]:
    """Every client's tries made since `since` or still in force, the ones being watched first.
    Called from an `admin_session()`: `agent_speech_heal_scan` enters each client under its own
    tenant id. A dismissal is not a try, so it is left out unless `decisions`."""
    rows = (
        await session.execute(
            text(
                "SELECT s.heal_id, s.scanned_tenant_id, o.slug, s.agent_id, s.agent_name, s.kinds, "
                "s.state, s.ended_because, s.block_chars, s.calls_watched, s.applied_at, "
                "s.settled_at, s.engine, s.source, s.rule_key, s.rule, s.proof "
                "FROM agent_speech_heal_scan(:since) s "
                "JOIN organizations o ON o.id = s.scanned_tenant_id "
                "WHERE :decisions OR s.ended_because IS DISTINCT FROM 'by_person' "
                "ORDER BY (s.state = 'watching') DESC, s.applied_at DESC LIMIT :n"
            ),
            {"since": since, "n": limit, "decisions": decisions},
        )
    ).all()
    return [
        FleetHeal(
            id=r[0],
            tenant_id=r[1],
            client_slug=str(r[2]),
            agent_id=r[3],
            agent_name=str(r[4] or ""),
            kinds=tuple(sorted(r[5] or ())),
            state=r[6],
            ended_because=r[7],
            block_chars=int(r[8] or 0),
            calls_watched=int(r[9] or 0),
            applied_at=r[10],
            settled_at=r[11],
            engine=r[12],
            source=r[13],
            rule_key=r[14],
            rule=r[15],
            proof=r[16],
        )
        for r in rows
    ]


__all__ = [
    "BLOCK_LEAD",
    "CALLS_GONE",
    "HABIT_KINDS",
    "ITEM_MAX_CHARS",
    "LIVE_APPLY_REASON",
    "PLAYBOOK",
    "FleetHeal",
    "Habits",
    "Heal",
    "Phrase",
    "PlatformRule",
    "Published",
    "Rule",
    "Standing",
    "Swap",
    "Tally",
    "Verdict",
    "close_tries",
    "compose",
    "counted",
    "decided_at",
    "fleet_heals",
    "heals_of",
    "in_force",
    "keep",
    "keep_unproven",
    "live_block",
    "platform_rules",
    "published",
    "put_in",
    "republish",
    "room_for",
    "rules_in_force",
    "rules_to_try",
    "standing",
    "take_out",
    "taken_out",
    "tally",
    "verdict",
    "watch_again",
    "words_rule",
]
