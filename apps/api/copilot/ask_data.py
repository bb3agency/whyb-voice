"""`data_query`: any question over the account's own numbers, counted by our server (D-1317).

The model writes a closed question (`analytics/data_query.DataQuery`): measures, up to two things to
split by, days, a comparison, names to narrow to. It never writes SQL, never carries an id it could
miscopy and never does a sum. What comes back is a table to quote from, and a chart the person sees.

Permission is the measure's own (`data_measures.MEASURE_DEFS`): credit and costs need
`billing:read`, as Billing does. A pinned answer is asked again under whoever is looking at it.

One tool for both consoles: an operator with a client's account open asks the same question of the
same rows, under that account's row security.
"""

from __future__ import annotations

from collections.abc import Mapping
from typing import Any, Final, get_args

from pydantic import ValidationError
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.analytics.data_figures import Answer, answer
from apps.api.analytics.data_measures import MEASURE_DEFS, permissions_of
from apps.api.analytics.data_query import (
    DATES_HELP,
    DIMENSIONS,
    MEASURES,
    DataQuery,
    DataQueryError,
    Sort,
)
from apps.api.copilot.chart_frames import show
from apps.api.copilot.chart_spec import DATA_CHART
from apps.api.copilot.data_answer import answer_spec, answer_text, worth_showing
from apps.api.copilot.tools import ReadTool, ToolContext, _clean
from apps.api.core.rbac import role_has


def read_query(raw: Mapping[str, Any]) -> DataQuery:
    """The question as the model wrote it. Raises `DataQueryError` saying what is wrong with it."""
    asked = {key: value for key, value in raw.items() if value is not None}
    if isinstance(asked.get("where"), Mapping):
        asked["where"] = {k: v for k, v in asked["where"].items() if v not in (None, [], "")}
    for key in ("measures", "by"):
        if isinstance(asked.get(key), str):
            asked[key] = [asked[key]]
    try:
        return DataQuery.model_validate(asked)
    except ValidationError as exc:
        raise DataQueryError(_what_is_wrong(exc)) from None


_CHOICES: Final[Mapping[str, str]] = {
    "measures": "Measures are " + ", ".join(MEASURES) + ".",
    "by": "It can be split by " + ", ".join(DIMENSIONS) + ".",
    "dates": f"Dates are {DATES_HELP}.",
    "where": (
        "It is narrowed by campaign, line, agent, list, outcome, stage, language or detail (each a "
        "list of names), direction (inbound or outbound), weekday (a list like sat, sun) and hours "
        "(18-24)."
    ),
    "compare": f"`compare` is previous, or dates: {DATES_HELP}.",
}


def _what_is_wrong(exc: ValidationError) -> str:
    """Names the argument and what it takes, never the value (hard rule 6)."""
    first = exc.errors(include_input=False, include_url=False)[0]
    where = ".".join(str(part) for part in first["loc"] if not isinstance(part, int))
    head = str(first["loc"][0]) if first["loc"] else ""
    return f"`{where}`: {first['msg']}. {_CHOICES.get(head, '')}".strip()


def may_not_see(query: DataQuery, context: ToolContext) -> str | None:
    """Why this person may not have these figures, or None."""
    for permission in permissions_of(query.measures):
        if permission in context.granted or (
            context.role is not None and role_has(context.role, permission)
        ):
            continue
        names = ", ".join(
            MEASURE_DEFS[m].label
            for m in query.measures
            if MEASURE_DEFS[m].permission == permission
        )
        return f"You do not have permission to see this: {names}. Ask the account owner."
    return None


async def count(session: AsyncSession, context: ToolContext, query: DataQuery) -> Answer:
    refused = may_not_see(query, context)
    if refused is not None:
        raise DataQueryError(refused)
    if context.tenant_id is None:
        raise DataQueryError("No account is open.")
    return await answer(session, tenant_id=context.tenant_id, query=query)


async def _run(session: AsyncSession, context: ToolContext, args: Mapping[str, Any]) -> str:
    try:
        found = await count(session, context, read_query(args))
    except DataQueryError as refused:
        return _clean(f"Not counted: {refused.reason} Do not guess the figures.")
    shown = worth_showing(found)
    if shown:
        show(answer_spec(found))
    # Only a client person has a home to pin to; an operator's own home is across clients.
    return _clean(answer_text(found, shown=shown, pin_hint=context.user_id is not None))


def _nullable(schema: dict[str, Any]) -> dict[str, Any]:
    return {"anyOf": [schema, {"type": "null"}]}


_TEXT: Final = _nullable({"type": "string"})
_PROPERTIES: Final[dict[str, Any]] = {
    "measures": {"type": "array", "items": {"type": "string", "enum": list(MEASURES)}},
    "by": _nullable({"type": "array", "items": {"type": "string", "enum": list(DIMENSIONS)}}),
    "dates": _TEXT,
    "compare": _TEXT,
    # Its members are in the tool's one line and checked by `read_query`, which answers a wrong one
    # with the list: spelled out here they are a third of the tool on every request.
    "where": _nullable({"type": "object"}),
    "detail": _TEXT,
    "sort": _nullable({"type": "string", "enum": list(get_args(Sort))}),
    "top": _nullable({"type": "integer"}),
}

#: What the arguments take, once, for both consoles' descriptions of the tool.
ARGUMENTS: Final = (
    "dates, compare: last_month, last_N_days, all, YYYY-MM, YYYY-MM-DD..YYYY-MM-DD; compare also "
    "previous. where: campaign, line, agent, list, outcome, stage, language (lists of names), "
    "direction, weekday [sat], hours 18-24"
)

DATA_QUERY: Final = ReadTool(
    name=DATA_CHART,
    description=(
        "Any figure of this account, counted by the server and shown as a chart: measures, by up "
        "to 2 things. " + ARGUMENTS
    ),
    parameters={
        "type": "object",
        "properties": _PROPERTIES,
        "required": list(_PROPERTIES),
        "additionalProperties": False,
    },
    permission="calls:read",
    run=_run,
)

DATA_READS: Final[tuple[ReadTool, ...]] = (DATA_QUERY,)

__all__ = ["ARGUMENTS", "DATA_QUERY", "DATA_READS", "count", "may_not_see", "read_query"]
