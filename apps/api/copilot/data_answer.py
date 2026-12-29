"""An answer about the account's own numbers, as the model reads it and as the person sees it
(D-1317).

`analytics/data_figures` counts; this module only writes down. The model gets a small table it can
quote from exactly, with every difference and percentage already worked out, because an answer may
give no figure the conversation did not show it (`grounding.py`). The person gets the same figures
as a chart with a full table behind it.

A RATE NEVER STANDS ALONE. It is written with what it is made of ("41.2% (7 of 17)"), and one that
rests on fewer than the console's `pip_data_small_sample` is marked, in the table the model reads
and in the sentence under the chart.
"""

from __future__ import annotations

import json
from collections.abc import Sequence
from decimal import Decimal
from typing import Final, NamedTuple

from apps.api.analytics.data_figures import Answer, Cell, GroupKey, Member
from apps.api.analytics.data_measures import DIMENSION_LABELS, MEASURE_DEFS, Unit
from apps.api.analytics.data_query import (
    CALENDAR,
    TIME_DIMENSIONS,
    DataQuery,
    Dimension,
    Measure,
    day_span,
)
from apps.api.analytics.service import change_pct
from apps.api.copilot.chart_spec import (
    DATA_CHART,
    ChartArgs,
    ChartAxis,
    ChartBucket,
    ChartColumn,
    ChartKind,
    ChartOpen,
    ChartSeries,
    ChartSpec,
    ChartUnit,
)
from apps.api.copilot.pin_models import MAX_PIN_TITLE
from apps.api.copilot.screens import PEOPLE
from apps.api.core.owner_text import group_indian
from apps.api.core.settings import get_settings

#: The most lines a grouped chart tells apart by colour, and the most named rows it draws.
_MAX_SERIES: Final = 4
_MAX_BARS: Final = 12
#: The most thin groups the note under a chart names; past it they are counted.
_FEW_NAMED: Final = 6

_CHART_UNIT: Final[dict[Unit, ChartUnit]] = {
    "count": "count",
    "percent": "percent",
    "minutes": "minutes",
    "seconds": "seconds",
    "inr": "inr",
}
_COLUMN_UNIT: Final[dict[Unit, str]] = {
    "count": "",
    "percent": " (%)",
    "minutes": "",
    "seconds": " (seconds)",
    "inr": " (₹)",
}
OPENS: Final[dict[str, ChartOpen]] = {
    "calls": ChartOpen(screen="Performance", path="/performance"),
    "leads": ChartOpen(screen=PEOPLE, path="/leads"),
    "contacts": ChartOpen(screen=PEOPLE, path="/leads"),
    "callbacks": ChartOpen(screen="Call-backs", path="/callbacks"),
    "spend": ChartOpen(screen="Billing", path="/billing", query={"tab": "usage"}),
}


class Entry(NamedTuple):
    """One place in the table: as the model reads it, and bare for the card and the CSV."""

    text: str
    bare: str


class Column(NamedTuple):
    label: str
    numeric: bool = True


class Table(NamedTuple):
    title: str
    columns: list[Column]
    rows: list[list[Entry]]


_BLANK: Final = Entry("-", "-")
_NONE: Final = Cell(None)


def _grouped(value: Decimal) -> str:
    whole, _, fraction = format(abs(value), "f").partition(".")
    return ("-" if value < 0 else "") + group_indian(whole) + (f".{fraction}" if fraction else "")


def _amount(value: Decimal, unit: Unit) -> str:
    if unit == "percent":
        return f"{value}%"
    if unit == "inr":
        return ("-" if value < 0 else "") + "₹" + _grouped(abs(value))
    if unit == "seconds":
        return f"{_grouped(value)} s"
    return _grouped(value)


def _entry(cell: Cell, unit: Unit) -> Entry:
    if cell.value is None:
        return _BLANK
    text = _amount(cell.value, unit)
    if cell.part is not None:
        text += f" ({_grouped(Decimal(cell.part))} of {_grouped(Decimal(cell.whole or 0))})"
    elif cell.few:
        text += f" (over {cell.whole})"
    return Entry(f"{text} few" if cell.few else text, format(cell.value, "f"))


def change(now: Cell, before: Cell, unit: Unit) -> Entry:
    """`now` less `before`: points between two rates, and for the rest the percentage too."""
    if now.value is None or before.value is None:
        return _BLANK
    gap = now.value - before.value
    sign = "+" if gap > 0 else ""
    if unit == "percent":
        return Entry(f"{sign}{gap} points", format(gap, "f"))
    share = change_pct(now.value, before.value)
    text = sign + _amount(gap, unit)
    if share is not None and gap != 0:
        text += f" ({'+' if share > 0 else ''}{share}%)"
    return Entry(text, format(gap, "f"))


def _said(text: str) -> Entry:
    return Entry(text, text)


def _heading(measure: Measure) -> str:
    known = MEASURE_DEFS[measure]
    return known.label + _COLUMN_UNIT[known.unit]


def _of(measure: Measure) -> str | None:
    """What a rate is out of, for the column beside it."""
    if measure == "answer_rate":
        return "Out of calls"
    if measure == "conversion_rate":
        return "Out of people who answered"
    return None


def _dimension(answer: Answer, at: int) -> str:
    dim = answer.dims[at]
    if dim == "detail" and answer.scope.detail is not None:
        return answer.scope.detail.label
    return DIMENSION_LABELS[dim]


# --- the tables ----------------------------------------------------------------------------


def _figures(answer: Answer, first: str | None) -> list[Entry]:
    """One row's figures: each measure, and beside it what it was before and the change."""
    out: list[Entry] = []
    for measure in answer.asked.measures:
        unit = MEASURE_DEFS[measure].unit
        cell = answer.cell(measure, first)
        out.append(_entry(cell, unit))
        if _of(measure) is not None:
            out.append(_said(str(cell.whole or 0)))
        if answer.earlier is not None:
            before = answer.cell_before(measure, first)
            out += [_entry(before, unit), change(cell, before, unit)]
    return out


def _figure_columns(answer: Answer) -> list[Column]:
    out: list[Column] = []
    for measure in answer.asked.measures:
        name = _heading(measure)
        out.append(Column(name))
        of = _of(measure)
        if of is not None:
            out.append(Column(of))
        if answer.earlier is not None:
            out += [Column(f"{name} before"), Column(f"{name} change")]
    return out


def _by_nothing(answer: Answer) -> Table:
    columns = [Column("Figure", False), Column("Value")]
    if answer.earlier is not None:
        columns = [
            Column("Figure", False),
            Column(day_span(answer.window)),
            Column(day_span(answer.earlier)),
            Column("Change"),
        ]
    rows: list[list[Entry]] = []
    for measure in answer.asked.measures:
        unit = MEASURE_DEFS[measure].unit
        cell = answer.cell(measure)
        row = [_said(_heading(measure)), _entry(cell, unit)]
        if answer.earlier is not None:
            before = answer.cell_before(measure)
            row += [_entry(before, unit), change(cell, before, unit)]
        rows.append(row)
    return Table("", columns, rows)


def _two_names(answer: Answer) -> tuple[Member, Member] | None:
    """The two groups, when a question split by name came to exactly two."""
    at = len(answer.dims) - 1
    if at < 0 or answer.earlier is not None or answer.found[at] != 2:
        return None
    if answer.dims[at] in CALENDAR or answer.dims[at] in ("hour", "weekday"):
        return None
    groups = answer.members[at]
    return (groups[0], groups[1]) if len(groups) == 2 else None


def _less(pair: tuple[Member, Member]) -> str:
    return f"{pair[0].label} less {pair[1].label}"


def _with_any(answer: Answer, at: int) -> list[Member]:
    """The groups of one dimension that go in a table. An hour of the day nothing happened in is
    left out, as the Performance screen's own table of hours leaves it; every other nought stays."""
    if answer.dims[at] != "hour":
        return list(answer.members[at])

    def any_at(key: str) -> bool:
        where: GroupKey = (key, None) if at == 0 else (None, key)
        cells = [
            found.get((where, m), _NONE)
            for found in (answer.cells, answer.before)
            for m in answer.asked.measures
        ]
        # A rate of nought over some calls is a finding; one over no calls is not.
        return any(cell.value or (cell.value is not None and cell.whole) for cell in cells)

    return [member for member in answer.members[at] if any_at(member.key)]


def _by_one(answer: Answer) -> Table:
    rows = [[_said(m.label), *_figures(answer, m.key)] for m in _with_any(answer, 0)]
    pair = _two_names(answer)
    if pair is not None:
        gap = [_said(f"Difference ({_less(pair)})")]
        for measure in answer.asked.measures:
            unit = MEASURE_DEFS[measure].unit
            gap.append(
                change(answer.cell(measure, pair[0].key), answer.cell(measure, pair[1].key), unit)
            )
            if _of(measure) is not None:
                gap.append(_BLANK)
        rows.append(gap)
    rows.append([_said("All"), *_figures(answer, None)])
    return Table("", [Column(_dimension(answer, 0), False), *_figure_columns(answer)], rows)


def _by_two(answer: Answer, measure: Measure) -> Table:
    unit = MEASURE_DEFS[measure].unit
    down, across = _with_any(answer, 0), _with_any(answer, 1)
    pair = _two_names(answer)
    columns = [Column(_dimension(answer, 0), False), *(Column(m.label) for m in across)]
    if pair is not None:
        columns.append(Column(f"Difference ({_less(pair)})"))
    columns.append(Column("All"))
    rows: list[list[Entry]] = []
    for member in (*down, None):
        key = None if member is None else member.key
        row = [_said("All" if member is None else member.label)]
        row += [_entry(answer.cell(measure, key, m.key), unit) for m in across]
        if pair is not None:
            row.append(
                change(
                    answer.cell(measure, key, pair[0].key),
                    answer.cell(measure, key, pair[1].key),
                    unit,
                )
            )
        row.append(_entry(answer.cell(measure, key), unit))
        rows.append(row)
    return Table(_heading(measure), columns, rows)


def tables(answer: Answer) -> list[Table]:
    if not answer.dims:
        return [_by_nothing(answer)]
    if len(answer.dims) == 1:
        return [_by_one(answer)]
    return [_by_two(answer, measure) for measure in answer.asked.measures]


# --- the words around them -----------------------------------------------------------------


def title(answer: Answer) -> str:
    """ "Answer rate and leads by campaign", short enough to name a card with."""
    names = [MEASURE_DEFS[m].label for m in answer.asked.measures]
    names = [names[0], *(n[:1].lower() + n[1:] for n in names[1:])]
    said = names[0] if len(names) == 1 else f"{', '.join(names[:-1])} and {names[-1]}"
    if answer.dims:
        said += " by " + " and ".join(
            _dimension(answer, at).removesuffix(" from").lower() for at in range(len(answer.dims))
        )
    return said if len(said) <= MAX_PIN_TITLE else said[: MAX_PIN_TITLE - 1].rstrip() + "…"


def _few(answer: Answer) -> list[str]:
    """Each shown group whose rate, average or price rests on too few to mean much."""
    found: list[str] = []
    for measure in answer.asked.measures:
        firsts = [*answer.members[0]] if answer.dims else [None]
        seconds = [*answer.members[1]] if len(answer.dims) == 2 else [None]
        for first in firsts:
            for second in seconds:
                cell = answer.cell(
                    measure, None if first is None else first.key, second.key if second else None
                )
                if cell.few:
                    name = " ".join(m.label for m in (first, second) if m is not None)
                    found.append(f"{name or MEASURE_DEFS[measure].label} ({cell.whole})")
    return list(dict.fromkeys(found))


def _left_out(answer: Answer) -> str:
    nouns = {"calls": "calls", "leads": "leads", "contacts": "people", "callbacks": "call-backs"}
    said = [f"{_grouped(Decimal(n))} {nouns[source]}" for source, n in answer.left_out.items() if n]
    if not said:
        return ""
    # Only a name can be missing: every call has its hour and its day.
    kinds = " or ".join(
        _dimension(answer, at).lower()
        for at, dim in enumerate(answer.dims)
        if dim not in TIME_DIMENSIONS
    )
    return f"{' and '.join(said)} with no {kinds} are in none of these."


def _more(answer: Answer) -> str:
    said = [
        f"{len(groups)} of {found} shown by {_dimension(answer, at).lower()}; more are not shown."
        for at, (groups, found) in enumerate(zip(answer.members, answer.found, strict=True))
        if found > len(groups)
    ]
    return " ".join(said)


def counted(answer: Answer) -> str:
    """How it was counted: the days, the narrowing, what is left out and what is thin."""
    days = f"{day_span(answer.window)}, India time"
    if answer.earlier is not None:
        days += (
            f" ({answer.window.days} days), against {day_span(answer.earlier)} "
            f"({answer.earlier.days} days)"
        )
    out = [f"{days}."]
    if answer.scope.words:
        out.append(f"Only {'; '.join(answer.scope.words)}.")
    few = _few(answer)
    if few:
        out.append(
            f"Too few to judge by: {', '.join(few)}."
            if len(few) <= _FEW_NAMED
            else f"{len(few)} of these rest on fewer than "
            f"{get_settings().pip_data_small_sample}, too few to judge by."
        )
    sources = {s for m in answer.asked.measures for s in MEASURE_DEFS[m].sources}
    if sources & {"calls", "leads", "callbacks"}:
        out.append("Your own test calls are left out.")
    if "spend" in sources:
        out.append(
            "Credit is what the calls themselves took, without number rental or AI help."
            if answer.call_credit_only
            else "Credit is everything that left it: calls, AI help, number rental, corrections."
        )
    out += [_left_out(answer), _more(answer), *answer.notes]
    return " ".join(part for part in out if part)


def handle(query: DataQuery) -> str:
    """The question as the JSON the model copies to pin it."""
    return json.dumps(
        query.model_dump(mode="json", exclude_defaults=True, exclude_none=True),
        ensure_ascii=False,
        separators=(",", ":"),
    )


def answer_text(answer: Answer, *, shown: bool, pin_hint: bool) -> str:
    """What the model is told: the figures as a table to quote from, and how they were counted."""
    lines = [f"{title(answer)}. {counted(answer)}"]
    lines += [f"{MEASURE_DEFS[m].label}: {MEASURE_DEFS[m].counted}." for m in answer.asked.measures]
    for table in tables(answer):
        if table.title:
            lines.append(f"{table.title}:")
        lines.append(" | ".join(column.label for column in table.columns))
        lines += [" | ".join(entry.text for entry in row) for row in table.rows]
    if "hour" in answer.dims:
        lines.append("Hours not in the table had none.")
    if answer.empty:
        lines.append("Nothing was counted in these days. Say so, and name the days.")
    if _few(answer):
        lines.append('"few" marks a figure resting on too few to judge by; say so if you give it.')
    lines.append(
        "Quote figures exactly as written here; every difference and percentage is worked out."
        + (" The person can see this as a chart, so say only what stands out." if shown else "")
    )
    if pin_hint:
        lines.append(f"To pin it: chart_pin chart={DATA_CHART} ask={handle(answer.asked)}")
    return "\n".join(lines)


# --- the card ------------------------------------------------------------------------------


def worth_showing(answer: Answer) -> bool:
    """A single number is said, not drawn; and nothing counted is nothing to draw."""
    return not answer.empty and (bool(answer.dims) or answer.earlier is not None)


def _bare(cell: Cell) -> str:
    return "" if cell.value is None else format(cell.value, "f")


def _axis(answer: Answer, at: int, shown: Sequence[Member]) -> ChartAxis:
    dim = answer.dims[at]
    bucket: ChartBucket = _BUCKET.get(dim, "category")
    labels = [_first_day(answer, dim, m) if dim in CALENDAR else m.label for m in shown]
    return ChartAxis(
        label=_dimension(answer, at).removesuffix(" from"), bucket=bucket, labels=labels
    )


_BUCKET: Final[dict[Dimension, ChartBucket]] = {
    "day": "day",
    "week": "week",
    "month": "month",
    "hour": "hour",
    "weekday": "weekday",
}


def _first_day(answer: Answer, dim: Dimension, member: Member) -> str:
    """The first day of a bucket that was asked about: a week cut by the start says that start."""
    first = f"{member.key}-01" if dim == "month" else member.key
    return max(first, answer.window.start.isoformat())


class _Drawing(NamedTuple):
    kind: ChartKind
    x: ChartAxis | None
    series: list[ChartSeries]


_UNDRAWN: Final = _Drawing("table", None, [])


def _draw_nothing(answer: Answer) -> _Drawing:
    if len(answer.asked.measures) > 1:
        return _UNDRAWN
    measure = answer.asked.measures[0]
    label = MEASURE_DEFS[measure].label
    if answer.earlier is None:
        values = [_bare(answer.cell(measure)) or "-"]
        return _Drawing("number", None, [ChartSeries(key=measure, label=label, values=values)])
    return _Drawing(
        "bar",
        ChartAxis(
            label="Days",
            bucket="category",
            labels=[day_span(answer.earlier), day_span(answer.window)],
        ),
        [
            ChartSeries(
                key=measure,
                label=label,
                values=[_bare(answer.cell_before(measure)), _bare(answer.cell(measure))],
            )
        ],
    )


def _draw_one(answer: Answer) -> _Drawing:
    dim = answer.dims[0]
    shown = answer.members[0] if dim in _BUCKET else answer.members[0][:_MAX_BARS]
    units = {MEASURE_DEFS[m].unit for m in answer.asked.measures}
    together = len(units) == 1 and answer.earlier is None
    drawn = answer.asked.measures if together else answer.asked.measures[:1]
    series = [
        ChartSeries(
            key=m,
            label=MEASURE_DEFS[m].label,
            values=[_bare(answer.cell(m, g.key)) for g in shown],
        )
        for m in drawn
    ]
    if answer.earlier is not None:
        measure = drawn[0]
        series[0] = series[0].model_copy(update={"label": day_span(answer.window)})
        series.append(
            ChartSeries(
                key="before",
                label=day_span(answer.earlier),
                values=[_bare(answer.cell_before(measure, g.key)) for g in shown],
            )
        )
    # A rate with nothing under it is a gap, which a line would draw as a fall to nought.
    whole = all(value for s in series for value in s.values)
    kind: ChartKind = "line" if dim in CALENDAR and len(shown) > 2 and whole else "bar"
    return _Drawing(kind, _axis(answer, 0, shown), series)


def _draw_two(answer: Answer) -> _Drawing:
    measure = answer.asked.measures[0]
    down, across = answer.members
    if answer.dims == ("weekday", "hour"):
        return _Drawing(
            "heat",
            _axis(answer, 1, across),
            [
                ChartSeries(
                    key=f"d{day.key}",
                    label=day.label,
                    values=[_bare(answer.cell(measure, day.key, h.key)) for h in across],
                )
                for day in down
            ],
        )
    if len(across) > _MAX_SERIES:
        return _UNDRAWN
    shown = down if answer.dims[0] in _BUCKET else down[:_MAX_BARS]
    return _Drawing(
        "bar",
        _axis(answer, 0, shown),
        [
            ChartSeries(
                key=f"g{index}",
                label=group.label,
                values=[_bare(answer.cell(measure, row.key, group.key)) for row in shown],
            )
            for index, group in enumerate(across)
        ],
    )


def _full_table(answer: Answer) -> tuple[list[ChartColumn], list[list[str]]]:
    """Every figure, one row a group: what "Copy as CSV" writes and what a table shows."""
    found = tables(answer)
    columns = list(found[0].columns)
    rows = [[entry.bare for entry in row] for row in found[0].rows]
    for table in found[1:]:
        columns += table.columns[1:]
        for row, extra in zip(rows, table.rows, strict=True):
            row += [entry.bare for entry in extra[1:]]
    if len(found) > 1:
        width = len(found[0].columns) - 1
        columns = [
            columns[0],
            *(
                Column(f"{found[at // width].title}: {column.label}", column.numeric)
                for at, column in enumerate(columns[1:])
            ),
        ]
    return (
        [
            ChartColumn(key=f"c{at}", label=column.label, numeric=column.numeric)
            for at, column in enumerate(columns)
        ],
        rows,
    )


def answer_spec(answer: Answer) -> ChartSpec:
    first = answer.asked.measures[0]
    if not answer.dims:
        drawing = _draw_nothing(answer)
    elif len(answer.dims) == 1:
        drawing = _draw_one(answer)
    else:
        drawing = _draw_two(answer)
    columns, rows = _full_table(answer)
    total = answer.cell(first).value
    unit = MEASURE_DEFS[first].unit
    return ChartSpec(
        chart=DATA_CHART,
        args=ChartArgs(ask=answer.asked),
        kind=drawing.kind,
        title=title(answer),
        unit=_CHART_UNIT[unit],
        x=drawing.x,
        series=drawing.series,
        columns=columns,
        rows=rows,
        total=None if total is None else format(total, "f"),
        counted=counted(answer),
        window_from=answer.window.start,
        window_to=answer.window.end,
        open=OPENS[MEASURE_DEFS[first].sources[0]],
    )


__all__ = [
    "OPENS",
    "answer_spec",
    "answer_text",
    "change",
    "counted",
    "handle",
    "tables",
    "title",
    "worth_showing",
]
