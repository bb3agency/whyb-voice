"""What Pip repaired by itself, on the account's Improve page: each mistake once, however many
writes and places it took, with the calls that showed it before and since.

TWO KINDS OF REPAIR. A line of a campaign's or Inbound line's script that caused the mistake,
written again (`script_heal_fixed` on the holder, the write kept as a `pip_repair` version), and a
rule in the agent's own call rules (`agents/speech_heal`). A mistake may have had both, and in
several places; they are one card with a place each (`Repair`).

BEFORE AND SINCE are counted calls out of the calls that could have shown the mistake
(`_COUNTS_SQL`): checked calls of that place on the engine in use, and for a kind read off something
a call may not have (its steps, its look-ups, an urgent caller), only the calls that had it. A call
counts as since only when it ran on the repaired script or rule: one on a campaign whose newest
script was refused, or an agent whose rule has not reached its lines, is before.

A repair stands while its words do. A script the owner changed there, or put back, no longer holds
it, and a card for it would claim a repair no caller hears.

PUT BACK takes back this mistake's lines and nothing else: each line still standing as Pip wrote it
becomes what it was, in today's script, so every later change stays (`_undone`). One line may have
repaired two mistakes, and the card says so first. Where a line cannot be taken back alone, the page
sends the owner to the script's versions instead.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from dataclasses import dataclass, field
from datetime import UTC, datetime, timedelta
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.call_script import CallScript

from apps.api.agents import script_heal, speech_heal
from apps.api.agents.call_mistakes import LESSONS, WINDOW_DAYS
from apps.api.agents.mistake_states import live_handles
from apps.api.agents.mistake_titles import TITLES
from apps.api.agents.script_lint import LintContext
from apps.api.agents.script_proposals import LineChange, script_diff, script_lines
from apps.api.campaigns.script_history import KEEP
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.crm.call_times import CALLED_SINCE_SQL
from apps.api.crm.lead_definition import REAL_CALL_SQL

PlaceKind = Literal["campaign", "inbound_line", "agent"]

#: The holders and agents whose repairs are read, latest first.
MAX_PLACES: Final = 30
#: The calls one card lists to hear, newest first.
MAX_CALLS: Final = 50
#: The save of a repair and the time it noted on the holder are two clocks, this far apart at most.
_SAME_WRITE: Final = timedelta(minutes=2)
#: The kinds read off where the call got to, which only a call on a script with steps has.
_BY_STEPS: Final = ("moved_on_unconfirmed", "claimed_complete")
#: The saves that replace the script or a part of it by somebody's choice.
_REPLACES: Final = ("owner", "pip_draft", "restored", "copied")


@dataclass(frozen=True, slots=True)
class Repair:
    """One repair of one mistake in one place."""

    kind: str
    place: PlaceKind
    place_id: UUID
    name: str
    agent_id: UUID
    at: datetime
    #: When calls began to run on it; None while none does.
    heard_from: datetime | None
    #: The script version the repair saved, when it is still kept.
    version_id: UUID | None = None
    #: The rule, for a repair in the agent's own call rules.
    heal_id: UUID | None = None
    rule: str | None = None


@dataclass(frozen=True, slots=True)
class Count:
    shown: int = 0
    of: int = 0


#: Where a repaired mistake stands. `waiting`: no call has run on the repair. `watching`: some have,
#: none showed it, and too few to say it is gone. `fixed`: enough have. `back`: one showed it since.
FixState = Literal["waiting", "watching", "fixed", "back"]


@dataclass(frozen=True, slots=True)
class FixedMistake:
    kind: str
    title: str
    label: str
    state: FixState
    before: Count
    since: Count
    repairs: tuple[Repair, ...]

    @property
    def at(self) -> datetime:
        return max(r.at for r in self.repairs)


def fix_state(since: Count, *, enough: int) -> FixState:
    """`enough` is the console's `speech_heal_watch_calls`: the calls after a repair that decide
    whether it held."""
    if since.shown:
        return "back"
    if since.of == 0:
        return "waiting"
    return "fixed" if since.of >= enough else "watching"


# --- the repairs standing now --------------------------------------------------------------

#: The holders Pip repaired a line of in the window. `went_live` is when what it says on calls went
#: live: a newer script that was refused is on no call (`agents/script_on_calls`).
_HOLDERS_SQL: Final = (
    "SELECT * FROM ("
    "SELECT 'campaign' AS kind, k.id, k.name, k.agent_id, k.script, k.script_heal_fixed AS fixed, "
    "k.engine_agent_at AS went_live, (SELECT max(v.created_at) FROM script_versions v "
    "WHERE v.campaign_id = k.id AND v.author = 'pip_repair') AS repaired "
    "FROM campaigns k WHERE k.archived_at IS NULL AND k.script IS NOT NULL "
    "UNION ALL SELECT 'inbound_line', l.id, l.name, l.agent_id, l.script, l.script_heal_fixed, "
    "l.published_at, (SELECT max(v.created_at) FROM script_versions v "
    "WHERE v.inbound_line_id = l.id AND v.author = 'pip_repair') "
    "FROM inbound_lines l WHERE l.archived_at IS NULL AND l.script IS NOT NULL) h "
    "WHERE h.repaired >= :since ORDER BY h.repaired DESC, h.id LIMIT :n"
)
#: Every version of those holders without its script, and the one it was written over. Of a history
#: that has been pruned, the oldest of the newest `KEEP` was written over a version that is gone.
_VERSIONS_SQL: Final = (
    "SELECT v.id, v.author, v.created_at, COALESCE(v.campaign_id, v.inbound_line_id) AS holder, "
    "CASE WHEN row_number() OVER newest < :keep THEN lead(v.id) OVER newest END AS over_id "
    "FROM script_versions v WHERE v.campaign_id = ANY(:ids) OR v.inbound_line_id = ANY(:ids) "
    "WINDOW newest AS (PARTITION BY v.campaign_id, v.inbound_line_id "
    "ORDER BY v.created_at DESC, v.id DESC) ORDER BY v.created_at, v.id"
)


@dataclass(frozen=True, slots=True)
class _Version:
    id: UUID
    author: str
    created_at: datetime
    over_id: UUID | None


async def _versions_of(session: AsyncSession, ids: list[UUID]) -> dict[UUID, list[_Version]]:
    found: dict[UUID, list[_Version]] = {i: [] for i in ids}
    for r in (await session.execute(text(_VERSIONS_SQL), {"ids": ids, "keep": KEEP})).all():
        found[r.holder].append(_Version(r.id, str(r.author), r.created_at, r.over_id))
    return found


async def _scripts(session: AsyncSession, ids: Iterable[UUID | None]) -> dict[UUID, CallScript]:
    wanted = sorted({i for i in ids if i is not None})
    if not wanted:
        return {}
    rows = await session.execute(
        text("SELECT id, script FROM script_versions WHERE id = ANY(:ids)"), {"ids": wanted}
    )
    return {r.id: CallScript.model_validate(r.script) for r in rows}


def _moment(value: object) -> datetime | None:
    try:
        moment = datetime.fromisoformat(str(value))
    except ValueError:
        return None
    return moment if moment.tzinfo else moment.replace(tzinfo=UTC)


def _write_of(versions: Sequence[_Version], at: datetime) -> _Version | None:
    """The `pip_repair` version the repair noted at `at` was saved as; None once it is pruned."""
    near = [
        v for v in versions if v.author == "pip_repair" and abs(v.created_at - at) <= _SAME_WRITE
    ]
    return min(near, key=lambda v: abs(v.created_at - at), default=None)


def _spoken(line: str) -> str:
    return " ".join(line.split())


@dataclass(frozen=True, slots=True)
class _Changed:
    """A line a repair changed, by the key that finds it in any later script (`ScriptLine.key`)."""

    key: str
    line: LineChange


def _changed(before: CallScript, after: CallScript) -> list[_Changed]:
    new = {line.path: line.key for line in script_lines(after)}
    old = {line.path: line.key for line in script_lines(before)}
    return [
        _Changed((old if c.op == "removed" else new)[c.path], c)
        for c in script_diff(before, after)
        if c.op != "same"
    ]


def _standing(script: CallScript, changes: Iterable[_Changed]) -> list[_Changed]:
    """Those of `changes` that `script` still has as the repair left them."""
    says = {line.key: _spoken(line.text) for line in script_lines(script)}
    return [
        c
        for c in changes
        if says.get(c.key) == (None if c.line.after is None else _spoken(c.line.after))
    ]


def _replaced_since(versions: Sequence[_Version], at: datetime) -> bool:
    return any(v.created_at > at and v.author in _REPLACES for v in versions)


async def _script_repairs(
    session: AsyncSession, *, since: datetime, until: datetime
) -> list[Repair]:
    holders = (await session.execute(text(_HOLDERS_SQL), {"since": since, "n": MAX_PLACES})).all()
    if not holders:
        return []
    versions = await _versions_of(session, [h.id for h in holders])
    noted: list[tuple[Any, str, datetime, _Version | None]] = []
    for h in holders:
        for kind, value in (h.fixed or {}).items():
            at = _moment(value) if kind in LESSONS else None
            if at is not None and since <= at < until:
                noted.append((h, kind, at, _write_of(versions[h.id], at)))
    scripts = await _scripts(
        session, [i for *_rest, v in noted if v is not None for i in (v.id, v.over_id)]
    )
    found: list[Repair] = []
    for h, kind, at, write in noted:
        before = None if write is None or write.over_id is None else scripts.get(write.over_id)
        after = None if write is None else scripts.get(write.id)
        if before is not None and after is not None:
            # Only part of a write's lines may be this mistake's; while any stands, it is on calls.
            if not _standing(CallScript.model_validate(h.script), _changed(before, after)):
                continue
        elif _replaced_since(versions[h.id], at):
            continue
        saved = at if write is None else write.created_at
        refused = h.went_live is not None and h.went_live < saved
        found.append(
            Repair(
                kind=kind,
                place=h.kind,
                place_id=h.id,
                name=str(h.name),
                agent_id=h.agent_id,
                at=saved,
                heard_from=None if refused else saved,
                version_id=None if write is None else write.id,
            )
        )
    return found


async def _rule_repairs(session: AsyncSession, *, since: datetime, until: datetime) -> list[Repair]:
    agents = (
        await session.execute(
            text(
                "SELECT a.id, a.name FROM agents a WHERE a.archived_at IS NULL "
                "AND a.deleted_at IS NULL AND a.id IN (SELECT h.agent_id FROM agent_speech_heals h "
                "WHERE h.applied_at >= :since AND h.state = ANY(:in_force) "
                "AND h.engine IS NOT NULL) ORDER BY a.id LIMIT :n"
            ),
            {"since": since, "in_force": list(speech_heal.IN_FORCE), "n": MAX_PLACES},
        )
    ).all()
    found: list[Repair] = []
    for agent in agents:
        heals = await speech_heal.heals_of(session, agent.id, since=since)
        for heal in speech_heal.rules_in_force(heals):
            kind = next(iter(heal.kinds))
            if kind not in LESSONS or not since <= heal.applied_at < until:
                continue
            out = await speech_heal.published(session, heal)
            found.append(
                Repair(
                    kind=kind,
                    place="agent",
                    place_id=agent.id,
                    name=str(agent.name),
                    agent_id=agent.id,
                    at=heal.applied_at,
                    heard_from=out.at,
                    heal_id=heal.id,
                    rule=heal.rule,
                )
            )
    return found


async def standing_repairs(
    session: AsyncSession, *, since: datetime, until: datetime
) -> list[Repair]:
    """Every repair Pip made in the stretch that still stands."""
    return [
        *await _script_repairs(session, since=since, until=until),
        *await _rule_repairs(session, since=since, until=until),
    ]


# --- before and since ------------------------------------------------------------------------

#: The checked calls of the places asked about, each once: what one may have shown is read off it
#: here, and its campaign's script is the one it ran on even where a line placed it.
_SEEN_SQL: Final = (
    "seen AS MATERIALIZED (SELECT c.id, COALESCE(c.campaign_id, c.inbound_line_id) AS holder, "
    "c.agent_id, COALESCE(c.started_at, c.created_at) AS at, "
    "COALESCE(jsonb_typeof(c.step_progress->'steps') = 'array', false) AS by_steps, "
    "COALESCE(c.step_progress->'urgent' IS NOT NULL, false) AS urgent, "
    "COALESCE(c.engine_quality->'knowledge_turns' IS NOT NULL, false) AS looks_up FROM calls c "
    "WHERE (c.campaign_id = ANY(:places) OR c.inbound_line_id = ANY(:places) "
    f"OR c.agent_id = ANY(:places)) AND {CALLED_SINCE_SQL} "
    f"AND c.engine_call_id ~ :handles AND {REAL_CALL_SQL} "
    # A call nobody spoke on shows nothing, whatever the agent said.
    "AND (EXISTS (SELECT 1 FROM transcript_turns t WHERE t.call_id = c.id "
    "AND t.speaker = 'caller') OR EXISTS (SELECT 1 FROM call_mistakes m WHERE m.call_id = c.id)))"
)
#: Each (mistake, call) pair once, under the latest repair the call could have met.
_PAIRS_SQL: Final = (
    "WITH repair AS (SELECT * FROM unnest(CAST(:kinds AS text[]), CAST(:where AS uuid[]), "
    f"CAST(:heard AS timestamptz[])) AS r(kind, place, heard)), {_SEEN_SQL}, "
    "pair AS (SELECT r.kind, s.id, s.at, max(r.heard) AS heard FROM repair r "
    "JOIN seen s ON r.place IN (s.holder, s.agent_id) "
    "WHERE (NOT r.kind = ANY(:by_steps) OR s.by_steps) "
    "AND (r.kind <> 'missed_urgent' OR s.urgent) AND (r.kind <> 'missed_lookup' OR s.looks_up) "
    "GROUP BY r.kind, s.id, s.at) "
)
_COUNTS_SQL: Final = (
    f"{_PAIRS_SQL}SELECT p.kind, count(*) FILTER (WHERE p.at < p.heard) AS before_of, "
    "count(m.call_id) FILTER (WHERE p.at < p.heard) AS before_shown, "
    "count(*) FILTER (WHERE p.at >= p.heard) AS since_of, "
    "count(m.call_id) FILTER (WHERE p.at >= p.heard) AS since_shown "
    "FROM pair p LEFT JOIN call_mistakes m ON m.call_id = p.id AND m.kind = p.kind "
    # As far back from the repair as the page looks back from now.
    "WHERE p.at >= LEAST(p.heard, now()) - make_interval(days => :days) GROUP BY p.kind"
)
_CALLS_SQL: Final = (
    f"{_PAIRS_SQL}SELECT p.id, p.at, p.at >= p.heard AS since_repair, l.name "
    "FROM pair p JOIN call_mistakes m ON m.call_id = p.id AND m.kind = p.kind "
    "JOIN calls k ON k.id = p.id LEFT JOIN leads l ON l.id = k.lead_id AND l.deleted_at IS NULL "
    "WHERE p.at >= LEAST(p.heard, now()) - make_interval(days => :days) "
    "ORDER BY p.at DESC, p.id LIMIT :n"
)
_NEVER: Final = datetime(9999, 1, 1, tzinfo=UTC)


def _binds(repairs: Sequence[Repair]) -> dict[str, Any]:
    first = min(r.at for r in repairs)
    return {
        "kinds": [r.kind for r in repairs],
        "where": [r.place_id for r in repairs],
        "heard": [r.heard_from or _NEVER for r in repairs],
        "places": sorted({r.place_id for r in repairs}),
        "since": first - timedelta(days=WINDOW_DAYS),
        "handles": live_handles(),
        "by_steps": list(_BY_STEPS),
        "days": WINDOW_DAYS,
    }


async def _counts(
    session: AsyncSession, repairs: Sequence[Repair]
) -> dict[str, tuple[Count, Count]]:
    if not repairs:
        return {}
    rows = (await session.execute(text(_COUNTS_SQL), _binds(repairs))).all()
    return {
        str(r.kind): (
            Count(int(r.before_shown), int(r.before_of)),
            Count(int(r.since_shown), int(r.since_of)),
        )
        for r in rows
    }


def _grouped(
    repairs: Sequence[Repair], counts: Mapping[str, tuple[Count, Count]]
) -> list[FixedMistake]:
    enough = get_settings().speech_heal_watch_calls
    by_kind: dict[str, list[Repair]] = {}
    for repair in repairs:
        by_kind.setdefault(repair.kind, []).append(repair)
    found = []
    for kind, made in by_kind.items():
        before, since = counts.get(kind, (Count(), Count()))
        found.append(
            FixedMistake(
                kind=kind,
                title=TITLES[kind],
                label=LESSONS[kind].label,
                state=fix_state(since, enough=enough),
                before=before,
                since=since,
                repairs=tuple(sorted(made, key=lambda r: (r.at, str(r.place_id)), reverse=True)),
            )
        )
    # The one more callers met first, as a repair of it is worth the most.
    return sorted(found, key=lambda f: (-f.before.shown, -f.at.timestamp(), f.kind))


async def fixed_mistakes(
    session: AsyncSession, *, now: datetime | None = None
) -> list[FixedMistake]:
    """Each mistake Pip repaired in the window and where it stands."""
    until = now or datetime.now(UTC)
    repairs = await standing_repairs(
        session, since=until - timedelta(days=WINDOW_DAYS), until=until
    )
    return _grouped(repairs, await _counts(session, repairs))


# --- what Pip changed with no mistake behind it -----------------------------------------------

ChangeKind = Literal["pip_repair", "pip_outcomes", "pip_notices", "best_hours", "opening_winner"]
_WRITES: Final = ("pip_repair", "pip_outcomes", "pip_notices")


@dataclass(frozen=True, slots=True)
class Change:
    """One thing Pip changed in one place, however many writes it took."""

    kind: ChangeKind
    holder_kind: Literal["campaign", "inbound_line"]
    holder_id: UUID
    holder_name: str
    at: datetime
    #: For an opening test, the opening that won; for best hours, the hours set.
    detail: str | None = None


def _hours(value: object) -> str | None:
    if isinstance(value, dict) and value.get("start") and value.get("end"):
        return f"{value['start']}-{value['end']}"
    return None


async def other_changes(
    session: AsyncSession, repairs: Sequence[Repair], *, since: datetime, until: datetime
) -> list[Change]:
    """`repairs` are the writes a mistake already tells of."""
    found = [
        Change(r.author, r.kind, r.holder, str(r.name), r.at)
        for r in await session.execute(
            text(
                "SELECT v.author, CASE WHEN v.campaign_id IS NULL THEN 'inbound_line' "
                "ELSE 'campaign' END AS kind, COALESCE(k.id, l.id) AS holder, "
                "COALESCE(k.name, l.name) AS name, max(v.created_at) AS at FROM script_versions v "
                "LEFT JOIN campaigns k ON k.id = v.campaign_id "
                "LEFT JOIN inbound_lines l ON l.id = v.inbound_line_id "
                "WHERE v.author = ANY(:writes) AND v.created_at >= :since "
                "AND v.created_at < :until AND NOT (v.id = ANY(CAST(:told AS uuid[]))) "
                "AND COALESCE(k.archived_at, l.archived_at) IS NULL "
                "GROUP BY 1, 2, 3, 4 ORDER BY at DESC LIMIT :n"
            ),
            {
                "writes": list(_WRITES),
                "since": since,
                "until": until,
                "told": [r.version_id for r in repairs if r.version_id is not None],
                "n": MAX_PLACES,
            },
        )
    ]
    for r in await session.execute(
        text(
            "SELECT id, name, best_hours_applied, opening_test_result FROM campaigns "
            "WHERE archived_at IS NULL AND (best_hours_applied->>'by' = 'pip' "
            "OR opening_test_result->>'applied' = 'true') ORDER BY updated_at DESC LIMIT :n"
        ),
        {"n": MAX_PLACES},
    ):
        hours = r.best_hours_applied if isinstance(r.best_hours_applied, dict) else {}
        at = _moment(hours.get("at")) if hours.get("by") == "pip" else None
        if at is not None and since <= at < until:
            found.append(
                Change("best_hours", "campaign", r.id, str(r.name), at, _hours(hours.get("block")))
            )
        test = r.opening_test_result if isinstance(r.opening_test_result, dict) else {}
        won = _moment(test.get("at")) if test.get("applied") and not test.get("undone_at") else None
        if won is not None and since <= won < until:
            opening = str(test.get("opening_b") or "") if test.get("winner") == "b" else None
            found.append(Change("opening_winner", "campaign", r.id, str(r.name), won, opening))
    return sorted(found, key=lambda c: c.at, reverse=True)


async def fixes_made(session: AsyncSession, *, since: datetime, until: datetime) -> int:
    """How many things Pip fixed in the stretch, counted as the page lists them."""
    repairs = await standing_repairs(session, since=since, until=until)
    changes = await other_changes(session, repairs, since=since, until=until)
    return len({r.kind for r in repairs}) + len(changes)


# --- one card, opened -------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class PutBack:
    #: The kinds that come back with this one, because the same lines repaired them.
    also: tuple[str, ...] = ()
    #: What a put-back names, so that one saved since the page was read refuses it: the script's
    #: newest version, or the rule.
    expects: UUID | None = None


@dataclass(frozen=True, slots=True)
class RepairDetail:
    repair: Repair
    #: The lines this mistake's repair changed and that still say what Pip wrote.
    lines: tuple[LineChange, ...]
    #: None when this repair cannot be taken back alone.
    put_back: PutBack | None


@dataclass(frozen=True, slots=True)
class FixCall:
    id: UUID
    at: datetime
    name: str | None
    since_repair: bool


@dataclass(frozen=True, slots=True)
class FixDetail:
    fix: FixedMistake
    places: list[RepairDetail] = field(default_factory=list)
    calls: list[FixCall] = field(default_factory=list)


def _within(path: str, faults: Iterable[str]) -> bool:
    return any(path == at or path.startswith(f"{at}.") for at in faults)


def _lines_of(
    kind: str, before: CallScript, changes: Iterable[_Changed], lint: LintContext
) -> list[_Changed]:
    """Those of a write's `changes` that were on a line this mistake's own check faulted in the
    script it was written over. A write repairs several mistakes at once, so a line no check names
    is never said to be this one's."""
    faults = [f.partition(": ")[0] for f in script_heal.kind_findings(before, lint, kind)]
    return [c for c in changes if _within(c.line.path, faults)]


def _undone(script: CallScript, lines: Sequence[_Changed]) -> CallScript | None:
    """`script` with each of `lines`, still standing as Pip wrote it, as it was before. None when
    one of them cannot be taken back alone: a line added or taken out changes the step around it."""
    from apps.workers.script_writer import with_parts

    at = {line.key: line.path for line in script_lines(script)}
    parts = {at[c.key]: c.line.before for c in lines if c.line.op == "changed" and c.line.before}
    if not parts or len(parts) < len(lines):
        return None
    undone = with_parts(script, parts)
    says = {line.path: line.text for line in script_lines(undone)}
    return undone if all(says.get(path) == said for path, said in parts.items()) else None


async def _read_holder(session: AsyncSession, repair: Repair, *, lock: bool = False) -> Any:
    table = script_heal.table_of(script_heal.holder_kind(repair.place))
    return (
        await session.execute(
            text(f"SELECT script FROM {table} WHERE id = :h{' FOR UPDATE' if lock else ''}"),
            {"h": repair.place_id},
        )
    ).one()


async def _script_detail(
    session: AsyncSession, repair: Repair, others: Sequence[Repair], *, lock: bool = False
) -> tuple[RepairDetail, CallScript | None]:
    """The repair's own lines, and the script putting it back would save."""
    nothing = RepairDetail(repair, (), None)
    row = await _read_holder(session, repair, lock=lock)
    versions = (await _versions_of(session, [repair.place_id]))[repair.place_id]
    write = next((v for v in versions if v.id == repair.version_id), None)
    if write is None or write.over_id is None or not row.script:
        return nothing, None
    scripts = await _scripts(session, [write.id, write.over_id])
    before, after = scripts[write.over_id], scripts[write.id]
    script = CallScript.model_validate(row.script)
    lint = await script_heal.holder_lint_context(
        session, script_heal.holder_kind(repair.place), repair.place_id, repair.agent_id
    )
    changes = _standing(script, _changed(before, after))
    mine = _lines_of(repair.kind, before, changes, lint)
    lines = tuple(c.line for c in mine)
    undone = _undone(script, mine)
    if undone is None:
        return RepairDetail(repair, lines, None), None
    also = tuple(
        o.kind
        for o in others
        if o.version_id == repair.version_id
        and o.kind != repair.kind
        and any(c in mine for c in _lines_of(o.kind, before, changes, lint))
    )
    return RepairDetail(repair, lines, PutBack(also, versions[-1].id)), undone


async def _one(
    session: AsyncSession, kind: str, *, now: datetime | None
) -> tuple[list[Repair], list[Repair]]:
    until = now or datetime.now(UTC)
    every = await standing_repairs(session, since=until - timedelta(days=WINDOW_DAYS), until=until)
    mine = [r for r in every if r.kind == kind]
    if not mine:
        raise ProblemError.not_found("Fix")
    return mine, every


async def fix_detail(session: AsyncSession, kind: str, *, now: datetime | None = None) -> FixDetail:
    """One mistake's card opened: where it was repaired, what changed there, and its calls."""
    mine, every = await _one(session, kind, now=now)
    (fix,) = _grouped(mine, await _counts(session, mine))
    places = []
    for repair in fix.repairs:
        if repair.heal_id is not None:
            places.append(RepairDetail(repair, (), PutBack(expects=repair.heal_id)))
        else:
            detail, _undone_script = await _script_detail(session, repair, every)
            places.append(detail)
    rows = await session.execute(text(_CALLS_SQL), {**_binds(mine), "n": MAX_CALLS})
    return FixDetail(
        fix=fix,
        places=places,
        calls=[
            FixCall(r.id, r.at, (r.name or "").strip() or None, bool(r.since_repair)) for r in rows
        ],
    )


# --- putting one back -------------------------------------------------------------------------


def _cannot_alone() -> ProblemError:
    return ProblemError.conflict(
        "fix_cannot_be_undone_alone",
        "These lines changed after Pip's fix, so they cannot be put back on their own.",
        remediation="Open the script's versions and pick the one you want.",
    )


def _changed_since() -> ProblemError:
    return ProblemError.conflict(
        "fix_changed",
        "This changed since you opened it.",
        remediation="Look at it again, then put it back.",
    )


async def put_back(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    kind: str,
    place: PlaceKind,
    place_id: UUID,
    expects: UUID,
    by: UUID | None,
) -> Repair:
    """Take one repair of one mistake back, and put the result on calls. The automatic passes leave
    a script its owner put back alone (`script_history.put_back_by_owner`), and an agent is not
    offered a rule a person took out again (`speech_heal.taken_out`)."""
    mine, every = await _one(session, kind, now=None)
    repair = next((r for r in mine if (r.place, r.place_id) == (place, place_id)), None)
    if repair is None:
        raise ProblemError.not_found("Fix")
    if repair.heal_id is not None:
        heals = await speech_heal.heals_of(session, repair.agent_id, since=datetime.now(UTC))
        held = next((h for h in speech_heal.rules_in_force(heals) if h.id == expects), None)
        if held is None or not await speech_heal.take_out(
            session, held, state="retired", because="by_person"
        ):
            raise _changed_since()
        await speech_heal.republish(session, tenant_id=tenant_id, agent_id=repair.agent_id)
        return repair
    detail, script = await _script_detail(session, repair, every, lock=True)
    if detail.put_back is None or script is None:
        raise _cannot_alone()
    if detail.put_back.expects != expects:
        raise _changed_since()
    kinds = [kind, *detail.put_back.also]
    await _save(session, tenant_id=tenant_id, repair=repair, script=script, kinds=kinds, by=by)
    return repair


async def _save(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    repair: Repair,
    script: CallScript,
    kinds: list[str],
    by: UUID | None,
) -> None:
    from apps.api.campaigns import workspace
    from apps.api.campaigns.notes_live import queue_put_live
    from apps.api.inbound import lines

    holder = script_heal.holder_kind(repair.place)
    reason = f"You put back what Pip changed: {TITLES[repair.kind]}."
    if holder == "campaign":
        await workspace.save_script(
            session, repair.place_id, script, author="restored", made_by=by, reason=reason
        )
    else:
        await lines.save_script(
            session, repair.place_id, script, author="restored", made_by=by, reason=reason
        )
    await session.execute(
        text(
            f"UPDATE {script_heal.table_of(holder)} "
            "SET script_heal_fixed = script_heal_fixed - CAST(:kinds AS text[]) WHERE id = :h"
        ),
        {"kinds": kinds, "h": repair.place_id},
    )
    await session.execute(
        text(
            "UPDATE agent_mistake_fixes SET state = 'rolled_back', ended_because = 'owner', "
            "settled_at = now(), undone_by = :by, updated_at = now() WHERE state = 'fixed' "
            "AND kind = ANY(:kinds) AND COALESCE(campaign_id, inbound_line_id) = :h"
        ),
        {"kinds": kinds, "h": repair.place_id, "by": by},
    )
    await queue_put_live(session, tenant_id=tenant_id, jobs=[(holder, repair.place_id)])


__all__ = [
    "Change",
    "Count",
    "FixCall",
    "FixDetail",
    "FixState",
    "FixedMistake",
    "PlaceKind",
    "PutBack",
    "Repair",
    "RepairDetail",
    "fix_detail",
    "fix_state",
    "fixed_mistakes",
    "fixes_made",
    "other_changes",
    "put_back",
    "standing_repairs",
]
