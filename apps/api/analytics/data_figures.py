"""The figures behind a `DataQuery`: every one counted by our database, none by a model (D-1317).

EVERY FIGURE IS ONE THE SCREENS ALREADY SHOW, and is built from the same constants they are:
`analytics/service` (which calls a stretch covers, who one person is, the rates), `crm/performance`
(what answered means), `crm/lead_definition` (who is a lead and when they became one),
`campaigns/results` (D-913: a person counts once, by their latest answered call), `analytics/proof`
(what a result cost) and `billing/history` (what left the credit). A second spelling here would be
a second answer to one question.

ONE STATEMENT PER SOURCE. The calls, the people who became leads, the people on record, the
call-backs and the credit each have their own rows and their own clock, so each is read once, with
`GROUPING SETS` giving the groups and the totals of the same snapshot. A total is counted, never
added up: a person rung in two campaigns is one person in the total.

A CALL BELONGS TO THE MOMENT IT STARTED, a lead to the moment they became one and to the call that
first reached them, a call-back to the moment it was booked and to the call it was promised on, and
a rupee to the moment it left the credit. That is where each already stands on its own screen.

WHAT CANNOT BE SPLIT IS LEFT OUT AND COUNTED: "by campaign" is about campaign calls, so the calls
of no campaign are in `left_out` and in no row and no total.

Every statement runs in the caller's own tenant session, so row security is the scope. A bounded
statement timeout and `MAX_GROUPS` keep one question from holding a connection.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.exc import DBAPIError
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.analytics.data_measures import MEASURE_DEFS, Source, Unit, sources_of
from apps.api.analytics.data_names import Directory, Resolved, language_name, resolve
from apps.api.analytics.data_query import (
    CALENDAR,
    PREVIOUS,
    TIME_DIMENSIONS,
    DataQuery,
    DataQueryError,
    Dimension,
    Measure,
    days_before,
    hour_name,
    is_all_time,
    resolve_days,
)
from apps.api.analytics.data_sql import (
    FIRST_SQL,
    ISO_DAY,
    JOB_OUTCOMES_SQL,
    NAMES_SQL,
    key_sql,
    spend_statement,
    statement,
    wallet_statement,
    wanted_flags,
    where_sql,
)
from apps.api.analytics.proof import per_unit, reaches_goal
from apps.api.analytics.service import Window, summary_buckets, today_ist
from apps.api.billing.ai_quota import OVERAGE_META_KIND
from apps.api.billing.history import spend_series
from apps.api.billing.plans import billing_month_of_ist_date
from apps.api.billing.service import to_paise
from apps.api.compliance.optout import OPTOUT_PURPOSE
from apps.api.core.settings import get_settings
from apps.api.core.shares import percent_tenths, rounded_seconds
from apps.api.crm.export_words import CALL_STATUS_WORDS, OUTCOME_WORDS, lead_source
from apps.api.crm.lead_definition import GOAL_BAND, stage_name

#: The most groups one source answers with. Past it the busiest are kept and the answer says so.
MAX_GROUPS: Final = 2000
#: The most days, weeks or months one answer lists; a longer stretch is told in the next size up.
MAX_BUCKETS: Final = 31
#: The most groups shown down the side, and across.
MAX_ROWS: Final = 40
MAX_COLUMNS: Final = 6

#: A group with no value for what it is split by ("not from a list", "nothing noted").
NONE_KEY: Final = ""

_ONE_DP: Final = Decimal("0.1")


# --- the answer ------------------------------------------------------------------------------

#: (first group, second group); None is "all of them".
GroupKey = tuple[str | None, str | None]


@dataclass(frozen=True, slots=True)
class Cell:
    """One figure. `part` of `whole` for a rate, `whole` alone for an average or a price: how many
    it rests on, which is what says whether it means anything."""

    value: Decimal | None
    part: int | None = None
    whole: int | None = None

    @property
    def few(self) -> bool:
        return self.whole is not None and 0 < self.whole < get_settings().pip_data_small_sample


@dataclass(frozen=True, slots=True)
class Member:
    key: str
    label: str


@dataclass(frozen=True, slots=True)
class Answer:
    """What a question came to. `cells` holds a figure for every group and total of `window`;
    `before` the same for `earlier`, under the same keys."""

    asked: DataQuery
    scope: Resolved
    window: Window
    earlier: Window | None
    dims: tuple[Dimension, ...]
    #: The groups of each dimension, in the order they are shown.
    members: tuple[tuple[Member, ...], ...]
    #: How many groups there were before `top` and the caps.
    found: tuple[int, ...]
    cells: Mapping[tuple[GroupKey, Measure], Cell]
    before: Mapping[tuple[GroupKey, Measure], Cell] = field(default_factory=dict)
    #: Rows with nothing to split by, by source.
    left_out: Mapping[Source, int] = field(default_factory=dict)
    #: The credit is the calls' own, not everything that left it.
    call_credit_only: bool = False
    notes: tuple[str, ...] = ()

    def cell(self, measure: Measure, first: str | None = None, second: str | None = None) -> Cell:
        return self.cells.get(((first, second), measure), _NOTHING[MEASURE_DEFS[measure].unit])

    def cell_before(self, measure: Measure, first: str | None = None) -> Cell:
        return self.before.get(((first, None), measure), _NOTHING[MEASURE_DEFS[measure].unit])

    @property
    def empty(self) -> bool:
        return all(cell.value is None or cell.value == 0 for cell in self.cells.values())


#: A group nothing was counted in: no calls is nought, and a rate over none is not a number.
_NOTHING: Final[Mapping[Unit, Cell]] = {
    "count": Cell(Decimal(0)),
    "minutes": Cell(Decimal("0.0")),
    "inr": Cell(Decimal("0.00")),
    "percent": Cell(None, 0, 0),
    "seconds": Cell(None, None, 0),
}

_Raw = dict[GroupKey, dict[str, Any]]


def _group_key(row: Any) -> GroupKey:
    return (None if row.g1 else str(row.k1), None if row.g2 else str(row.k2))


async def _goal_pairs(
    session: AsyncSession, binds: Mapping[str, Any]
) -> tuple[list[UUID], list[str]]:
    """Each (job, outcome key) of the stretch's calls that the job marks as its goal, by the rule
    "Cost per result" counts goals with (`proof.reaches_goal`)."""
    rows = (await session.execute(text(JOB_OUTCOMES_SQL), dict(binds))).all()
    found = [
        (r.job, str(r.business_outcome)) for r in rows if reaches_goal(r.list, r.business_outcome)
    ]
    return [job for job, _ in found], [key for _, key in found]


async def _read(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    scope: Resolved,
    window: Window,
    dims: tuple[Dimension, ...],
) -> tuple[_Raw, dict[Source, int], bool]:
    """Every source the measures need, for one stretch: rows by group, what was left out, and
    whether a source had more groups than it may answer with."""
    raw: _Raw = {}
    left_out: dict[Source, int] = {}
    cut = False
    sources = sources_of(scope.query.measures)
    for source in sources:
        measures = [m for m in scope.query.measures if source in MEASURE_DEFS[m].sources]
        binds: dict[str, Any] = {
            "tid": tenant_id,
            "start": window.start_at,
            "end": window.end_at,
            "aid": None,
            "cid": None,
            "lid": None,
            "dir": None,
            "test": False,
            "detail_key": scope.query.detail or "",
            "optout": OPTOUT_PURPOSE,
            "goal_band": list(GOAL_BAND),
            "ai_kind": OVERAGE_META_KIND,
            "cap": MAX_GROUPS + 1,
        }
        where = where_sql(source, scope, binds)
        if source == "spend":
            if _wallet(scope, dims):
                await _read_wallet(session, raw, tenant_id, window, dims, binds)
                continue
            sql = spend_statement(dims, scope, where)
        else:
            if source == "calls" and "goal" in wanted_flags(measures):
                binds["goal_jobs"], binds["goal_keys"] = await _goal_pairs(session, binds)
            sql = statement(source, dims, measures, scope, where)
        rows = (await session.execute(text(sql), binds)).all()
        cut = cut or len(rows) > MAX_GROUPS
        for row in rows[:MAX_GROUPS]:
            into = raw.setdefault(_group_key(row), {})
            named = dict(row._mapping)
            into[source] = named.pop("n")
            left_out[source] = int(named.pop("left_out"))
            into |= {k: v for k, v in named.items() if k not in ("g1", "g2", "k1", "k2")}
    return raw, {s: n for s, n in left_out.items() if n}, cut


def _wallet(scope: Resolved, dims: Sequence[Dimension]) -> bool:
    """Whether the question is about all the credit that was spent, or only what calls took."""
    return not scope.query.where.narrowed and all(d in TIME_DIMENSIONS for d in dims)


async def _read_wallet(
    session: AsyncSession,
    raw: _Raw,
    tenant_id: UUID,
    window: Window,
    dims: tuple[Dimension, ...],
    binds: dict[str, Any],
) -> None:
    if len(dims) == 1 and dims[0] in CALENDAR:
        # The Billing screen's own days, whose paise already add up to its total.
        series = await spend_series(
            session, tenant_id=tenant_id, start=window.start, end=window.end, agents=False
        )
        raw.setdefault((None, None), {})["spend"] = series.spent_inr
        for day in series.days:
            into = raw.setdefault((_calendar_key(dims[0], day.day), None), {})
            into["spend"] = into.get("spend", Decimal(0)) + day.spent_inr
        return
    for row in (await session.execute(text(wallet_statement(dims)), binds)).all():
        spent = sum((Decimal(amount) for amount in row[4:8]), Decimal(0))
        raw.setdefault(_group_key(row), {})["spend"] = to_paise(spent)


def _calendar_key(dim: Dimension, day: date) -> str:
    if dim == "month":
        return billing_month_of_ist_date(day)
    return (day - timedelta(days=day.weekday()) if dim == "week" else day).isoformat()


def _cell(measure: Measure, row: Mapping[str, Any]) -> Cell:
    """One measure from one group's counted columns, by the screens' own arithmetic."""

    def n(name: str) -> int:
        return int(row.get(name) or 0)

    def share(part: int, whole: int) -> Cell:
        return Cell(percent_tenths(part, whole) if whole else None, part, whole)

    def price(count: int) -> Cell:
        return Cell(per_unit(Decimal(row.get("spend") or 0), count), None, count)

    if measure == "answer_rate":
        return share(n("answered"), n("calls"))
    if measure == "conversion_rate":
        return share(n("interested"), n("reached"))
    if measure == "talk_minutes":
        minutes = (Decimal(n("talk_s")) / 60).quantize(_ONE_DP, rounding=ROUND_HALF_UP)
        return Cell(minutes)
    if measure == "average_seconds":
        average = rounded_seconds(row.get("average_s"))
        return Cell(None if average is None else Decimal(average), None, n("averaged"))
    if measure == "spent":
        return Cell(to_paise(Decimal(row.get("spend") or 0)))
    if measure == "cost_per_answered":
        return price(n("answered"))
    if measure == "cost_per_lead":
        return price(n("leads"))
    if measure == "cost_per_goal":
        return price(n("goal_calls"))
    return Cell(Decimal(n(measure)))


async def _labels(
    session: AsyncSession, dim: Dimension, keys: Sequence[str], scope: Resolved
) -> dict[str, str]:
    """What a person reads for each group of `dim`."""
    if dim in ("campaign", "line", "agent", "list", "owner"):
        wanted = [k for k in keys if k != NONE_KEY]
        rows = (
            (await session.execute(text(NAMES_SQL[dim]), {"ids": wanted})).all() if wanted else []
        )
        names = {str(r[0]): str(r[1]) for r in rows if r[1]}
        seen: dict[str, int] = {}
        out: dict[str, str] = {}
        for key in keys:
            name = _UNNAMED[dim] if key == NONE_KEY else names.get(key, "Removed")
            seen[name] = seen.get(name, 0) + 1
            # Two campaigns may share a name; two rows may not.
            out[key] = name if seen[name] == 1 else f"{name} ({seen[name]})"
        return out
    return {key: _label(dim, key, scope) for key in keys}


_DAY_NAMES: Final = {
    1: "Monday",
    2: "Tuesday",
    3: "Wednesday",
    4: "Thursday",
    5: "Friday",
    6: "Saturday",
    7: "Sunday",
}
_UNNAMED: Final[Mapping[Dimension, str]] = {
    "list": "Not from a list",
    "owner": "Nobody",
    "stage": "Not on record",
    "language": "Not known",
    "mood": "Not read",
    "detail": "Not noted",
}
_MOODS: Final = {"positive": "Positive", "neutral": "Neutral", "negative": "Negative"}


def _ordinal(n: int) -> str:
    end = "th" if 10 <= n % 100 <= 20 else {1: "st", 2: "nd", 3: "rd"}.get(n % 10, "th")
    return f"{n}{end} call"


def _label(dim: Dimension, key: str, scope: Resolved) -> str:
    if key == NONE_KEY and dim in _UNNAMED:
        return _UNNAMED[dim]
    if dim == "hour":
        return hour_name(int(key))
    if dim == "weekday":
        return _DAY_NAMES[int(key)]
    if dim == "month":
        return f"{date.fromisoformat(key + '-01'):%b %Y}"
    if dim in ("day", "week"):
        day = date.fromisoformat(key)
        return f"{day.day} {day:%b %Y}"
    if dim == "direction":
        return "Incoming" if key == "inbound" else "Outgoing"
    if dim == "stage":
        return stage_name(key, scope.stage_names)
    if dim == "source":
        return lead_source(key) or key
    if dim == "language":
        return language_name(key)
    if dim == "try":
        return _ordinal(int(key))
    if dim == "mood":
        return _MOODS.get(key, key)
    if dim == "outcome":
        whose, _, word = key.partition(":")
        return (
            word if whose == "b" else OUTCOME_WORDS.get(word) or CALL_STATUS_WORDS.get(word, word)
        )
    declared = {} if scope.detail is None else {v.lower(): v for v in scope.detail.enum_values}
    return declared.get(key, key)


def _calendar(dim: Dimension, window: Window) -> list[Member]:
    """Every day, week or month of `window`, oldest first: one with nothing in it is a nought."""
    bucket: Literal["day", "week", "month"] = (
        "day" if dim == "day" else "week" if dim == "week" else "month"
    )
    out: list[Member] = []
    for first, _last in summary_buckets(window, bucket):
        label = f"{first:%b %Y}" if dim == "month" else f"{first.day} {first:%b %Y}"
        out.append(Member(_calendar_key(dim, first), label))
    return out


def _fitted(dims: tuple[Dimension, ...], window: Window) -> tuple[tuple[Dimension, ...], str]:
    """The dimensions, with days told as weeks or months when there would be too many to read."""
    note = ""
    fitted: list[Dimension] = []
    for dim in dims:
        size = dim
        if size == "day" and window.days > MAX_BUCKETS:
            size = "week"
        if size == "week" and window.days > MAX_BUCKETS * 7:
            size = "month"
        if size != dim:
            note = f"Shown by {size}, because {window.days} days are too many to list by {dim}."
        fitted.append(size)
    return tuple(fitted), note


def _partly(dims: tuple[Dimension, ...], window: Window) -> str:
    """Says so when the first or last week or month is cut by the days asked for, or still going
    on: beside whole ones it reads as a fall."""
    size = next((dim for dim in dims if dim in ("week", "month")), None)
    if size is None:
        return ""
    after = window.end + timedelta(days=1)
    cut_first = window.start.weekday() != 0 if size == "week" else window.start.day != 1
    cut_last = after.weekday() != 0 if size == "week" else after.day != 1
    which = " and ".join(w for w, cut in (("first", cut_first), ("last", cut_last)) if cut)
    if not which:
        return ""
    one = f"{size} is" if cut_first != cut_last else f"{size}s are"
    return f"The {which} {one} not whole."


_DIRECTORIES: Final[Mapping[Dimension, Directory]] = {
    "campaign": "campaign",
    "line": "line",
    "agent": "agent",
    "list": "list",
}


def _laid_out(dims: tuple[Dimension, ...]) -> tuple[Dimension, ...]:
    """The clock or the calendar down the side and the names across, whichever was said first."""
    if len(dims) < 2:
        return dims
    first, second = dims
    turned = second in TIME_DIMENSIONS and first not in TIME_DIMENSIONS
    return (second, first) if turned or dims == ("hour", "weekday") else dims


async def _members(
    session: AsyncSession, dim: Dimension, at: int, raw: _Raw, scope: Resolved, window: Window
) -> list[Member]:
    if dim in CALENDAR:
        return _calendar(dim, window)
    present = {key[at] for key in raw if key[at] is not None and key[1 - at] is None}
    keys = [k for k in present if k is not None]
    if dim == "weekday":
        only = [str(ISO_DAY[d]) for d in scope.query.where.weekday or ()]
        return [Member(k, _label(dim, k, scope)) for k in only or [str(d) for d in range(1, 8)]]
    if dim == "hour":
        # The hours of the working day in one run, so an empty one between two busy ones is seen.
        hours = list(scope.hours) or _run(sorted(int(k) for k in keys))
        return [Member(str(h), hour_name(h)) for h in hours]
    if dim in _DIRECTORIES:
        # One asked for by name is answered even when it had nothing.
        keys += [row.key for row in scope.ids.get(_DIRECTORIES[dim], ()) if row.key not in present]
    labels = await _labels(session, dim, keys, scope)
    if dim == "try":
        return [Member(k, labels[k]) for k in sorted(keys, key=int)]
    return [Member(k, labels[k]) for k in keys]


def _run(hours: list[int]) -> list[int]:
    return list(range(hours[0], hours[-1] + 1)) if hours else []


def _ranked(
    members: list[Member], at: int, query: DataQuery, cells: Mapping[tuple[GroupKey, Measure], Cell]
) -> list[Member]:
    """Groups by the first measure, biggest first unless the lowest was asked for. A group with no
    figure comes last, and of two alike the one that rests on more comes first."""
    lowest = query.sort == "lowest"

    def rank(member: Member) -> tuple[bool, Decimal, int, str]:
        key: GroupKey = (member.key, None) if at == 0 else (None, member.key)
        cell = cells.get((key, query.measures[0]), Cell(None))
        size = (cell.value or Decimal(0)) * (1 if lowest else -1)
        return (cell.value is None, size, -(cell.whole or 0), member.label)

    return sorted(members, key=rank)


async def answer(session: AsyncSession, *, tenant_id: UUID, query: DataQuery) -> Answer:
    """What `query` comes to, in the account the session is scoped to. Raises `DataQueryError`
    with what to ask instead."""
    _refuse_what_cannot_be(query)
    scope = await resolve(session, query)
    query = scope.query
    today = today_ist()
    everything = is_all_time(query.dates) or is_all_time(query.compare)
    first = await _first_day(session, sources_of(query.measures)) if everything else None
    days = resolve_days(query.dates, today=today, first_day=first)
    notes = [days.note] if days.note else []
    dims, coarser = _fitted(_laid_out(query.by), days.window)
    if coarser:
        notes.append(coarser)
    partly = _partly(dims, days.window)
    if partly:
        notes.append(partly)
    earlier: Window | None = None
    if query.compare is not None:
        if query.compare.strip().lower() == PREVIOUS:
            earlier = days_before(query.dates, days.window)
        else:
            other = resolve_days(query.compare, today=today, first_day=first)
            earlier = other.window
            if other.note:
                notes.append(f"Before: {other.note}")
    try:
        await session.execute(
            text("SELECT set_config('statement_timeout', :ms, true)"),
            {"ms": str(get_settings().pip_data_timeout_ms)},
        )
        raw, left_out, cut = await _read(
            session, tenant_id=tenant_id, scope=scope, window=days.window, dims=dims
        )
        past: _Raw = {}
        if earlier is not None:
            past, _, _ = await _read(
                session, tenant_id=tenant_id, scope=scope, window=earlier, dims=dims
            )
            past = _lined_up(past, dims, days.window, earlier)
    except DBAPIError as exc:
        if getattr(exc.orig, "sqlstate", None) == _CANCELLED:
            raise DataQueryError(
                "That is too much to count at once. Ask about fewer days, or one campaign."
            ) from exc
        raise
    if cut:
        notes.append(f"Only the {MAX_GROUPS} busiest groups were read.")
    cells = {(key, m): _cell(m, row) for key, row in raw.items() for m in query.measures}
    before = {(key, m): _cell(m, row) for key, row in past.items() for m in query.measures}
    members: list[tuple[Member, ...]] = []
    found: list[int] = []
    both = raw | {k: v for k, v in past.items() if k not in raw}
    # What "highest" and "top" are about: the names, unless the clock is all there is.
    names_at = (
        1 if len(dims) == 2 and dims[0] in TIME_DIMENSIONS and dims[1] not in TIME_DIMENSIONS else 0
    )
    for at, dim in enumerate(dims):
        groups = await _members(session, dim, at, both, scope, days.window)
        in_order = dim in TIME_DIMENSIONS or dim == "try"
        if not in_order or (at == names_at and query.sort is not None):
            groups = _ranked(groups, at, query, cells)
        limit = MAX_COLUMNS if at == 1 and dim != "hour" else MAX_ROWS
        if at == names_at and query.top is not None:
            limit = min(limit, query.top)
        found.append(len(groups))
        members.append(tuple(groups[:limit]))
    return Answer(
        asked=query,
        scope=scope,
        window=days.window,
        earlier=earlier,
        dims=dims,
        members=tuple(members),
        found=tuple(found),
        cells=cells,
        before=before,
        left_out=left_out,
        call_credit_only="spend" in sources_of(query.measures) and not _wallet(scope, dims),
        notes=tuple(notes),
    )


#: PostgreSQL's `query_canceled`: the statement ran past its timeout.
_CANCELLED: Final = "57014"


def _refuse_what_cannot_be(query: DataQuery) -> None:
    if len(set(query.by)) != len(query.by):
        raise DataQueryError("`by` names the same thing twice.")
    if len(CALENDAR.intersection(query.by)) > 1:
        raise DataQueryError("Pick one of day, week and month in `by`.")
    if len(query.by) == 2 and query.compare is not None:
        raise DataQueryError("`compare` works with one thing in `by`. Leave one out.")
    if len(query.by) == 2 and len(query.measures) > 2:
        raise DataQueryError("With two things in `by`, ask for one or two measures at a time.")
    for source in sources_of(query.measures):
        for dim in query.by:
            key_sql(source, dim)


def _lined_up(raw: _Raw, dims: tuple[Dimension, ...], now: Window, then: Window) -> _Raw:
    """The earlier stretch under this stretch's keys: its first day beside this one's first day."""
    if not dims or dims[0] not in CALENDAR:
        return raw
    here, there = _calendar(dims[0], now), _calendar(dims[0], then)
    keys = {old.key: new.key for old, new in zip(there, here, strict=False)}
    return {
        (None if key[0] is None else keys[key[0]], key[1]): row
        for key, row in raw.items()
        if key[0] is None or key[0] in keys
    }


async def _first_day(session: AsyncSession, sources: Sequence[Source]) -> date | None:
    """The IST day of the first thing the question counts. Each source has its own: people are
    added to the list, and credit leaves it, before an account's first call."""
    firsts = [await session.scalar(text(FIRST_SQL[source])) for source in sources]
    return min((today_ist(at) for at in firsts if at is not None), default=None)


__all__ = [
    "MAX_BUCKETS",
    "MAX_COLUMNS",
    "MAX_GROUPS",
    "MAX_ROWS",
    "NONE_KEY",
    "Answer",
    "Cell",
    "GroupKey",
    "Member",
    "answer",
]
