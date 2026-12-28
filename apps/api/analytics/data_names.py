"""The names a person says, turned into what a `DataQuery` counts by (D-1317).

A person says "the Diwali campaign"; the figures are counted by its id. The matching is done
here, against the account's own rows under its own session, so a model is never asked to carry an
id it might miscopy. A name that fits nothing, or fits two things, is a `DataQueryError` that
gives the near ones, which the model can act on or read out.
"""

from __future__ import annotations

import difflib
import unicodedata
from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field
from typing import Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.languages import conversational_languages, language_of_tag

from apps.api.agents.call_outcomes import account_outcomes, outcomes_in_use
from apps.api.agents.lead_fields import MAX_JOBS
from apps.api.analytics.data_query import (
    DataQuery,
    DataQueryError,
    DataWhere,
    hour_name,
    hours_of,
)
from apps.api.crm import columns as lead_columns
from apps.api.crm import service as crm_service
from apps.api.crm.export_words import CALL_STATUS_WORDS, OUTCOME_WORDS
from apps.api.crm.lead_definition import STAGE_KEYS, default_stage_name, stage_name
from apps.api.crm.stage_labels import stage_labels

Directory = Literal["campaign", "line", "agent", "list"]

_DIRECTORY_SQL: Final[dict[Directory, str]] = {
    "campaign": "SELECT id::text, name FROM campaigns ORDER BY created_at DESC, id",
    "line": "SELECT id::text, name FROM inbound_lines ORDER BY created_at DESC, id",
    "agent": "SELECT id::text, name FROM agents ORDER BY created_at DESC, id",
    "list": "SELECT id::text, name FROM contact_lists ORDER BY created_at DESC, id",
}
_NOUN: Final[dict[Directory, str]] = {
    "campaign": "campaign",
    "line": "Inbound line",
    "agent": "agent",
    "list": "list",
}
#: How many near names a refusal gives.
_NEAR: Final = 6


@dataclass(frozen=True, slots=True)
class Named:
    key: str
    name: str


@dataclass(frozen=True, slots=True)
class Resolved:
    """A question with every name found. `query` is the same question with ids for names, which
    is what a pinned card keeps: a campaign renamed later is still the one that was meant."""

    query: DataQuery
    #: What it is narrowed to, in the person's words ("campaign Diwali offer", "after 6 pm").
    words: tuple[str, ...] = ()
    ids: Mapping[Directory, tuple[Named, ...]] = field(default_factory=dict)
    stages: tuple[str, ...] = ()
    #: The business's own stage names.
    stage_names: Mapping[str, str] = field(default_factory=dict)
    languages: tuple[str, ...] = ()
    outcome_tags: tuple[str, ...] = ()
    outcome_labels: tuple[str, ...] = ()
    statuses: tuple[str, ...] = ()
    hours: tuple[int, ...] = ()
    detail: lead_columns.LeadColumn | None = None
    detail_values: tuple[str, ...] = ()


def _fold(value: str) -> str:
    return " ".join(unicodedata.normalize("NFKC", value).casefold().replace("_", " ").split())


def _listed(names: Sequence[str]) -> str:
    return ", ".join(f"“{name}”" for name in names)


def find_named(asked: str, known: Sequence[Named], noun: str) -> tuple[Named, ...]:
    """The rows `asked` names: by id, by the whole name, else by the one name that holds it."""
    for row in known:
        if row.key == asked.strip().lower():
            return (row,)
    wanted = _fold(asked)
    whole = tuple(row for row in known if _fold(row.name) == wanted)
    if whole:
        return whole
    part = [row for row in known if wanted and wanted in _fold(row.name)]
    if len(part) == 1:
        return (part[0],)
    if part:
        shown = _listed([row.name for row in part[:_NEAR]])
        more = "" if len(part) <= _NEAR else f" and {len(part) - _NEAR} more"
        raise DataQueryError(
            f"{len(part)} {noun}s have “{asked}” in the name: {shown}{more}. Give the whole name, "
            "or ask which one is meant."
        )
    by_fold = {_fold(row.name): row.name for row in reversed(known)}
    near = [by_fold[n] for n in difflib.get_close_matches(wanted, list(by_fold), _NEAR, 0.5)]
    if near:
        raise DataQueryError(f"No {noun} is called “{asked}”. The nearest: {_listed(near)}.")
    if not known:
        raise DataQueryError(f"This account has no {noun} yet.")
    names = list(dict.fromkeys(row.name for row in known))[:_NEAR]
    raise DataQueryError(f"No {noun} is called “{asked}”. There is {_listed(names)}.")


async def directory(session: AsyncSession, kind: Directory) -> list[Named]:
    rows = await session.execute(text(_DIRECTORY_SQL[kind]))
    return [Named(str(r[0]), str(r[1])) for r in rows.all()]


async def _outcomes(
    session: AsyncSession, asked: Sequence[str]
) -> tuple[tuple[str, ...], tuple[str, ...], tuple[str, ...]]:
    """(the platform's outcome keys, the business's own labels, the call statuses) named."""
    own: dict[str, str] = {}
    for raw in (*await account_outcomes(session, limit=MAX_JOBS), None):
        for outcome in outcomes_in_use(raw)[0]:
            own.setdefault(_fold(outcome.label), outcome.label)
    tags = {_fold(word): key for key, word in OUTCOME_WORDS.items()}
    tags |= {_fold(key): key for key in OUTCOME_WORDS}
    statuses = {_fold(word): key for key, word in CALL_STATUS_WORDS.items()}
    statuses |= {_fold(key): key for key in CALL_STATUS_WORDS}
    found: tuple[list[str], list[str], list[str]] = ([], [], [])
    for name in asked:
        wanted = _fold(name)
        hits = 0
        for known, into in ((tags, found[0]), (own, found[1]), (statuses, found[2])):
            if wanted in known:
                into.append(known[wanted])
                hits += 1
        if not hits:
            words = [*own.values(), *OUTCOME_WORDS.values(), *CALL_STATUS_WORDS.values()]
            raise DataQueryError(
                f"No call outcome is called “{name}”. They are {', '.join(dict.fromkeys(words))}."
            )
    return tuple(found[0]), tuple(found[1]), tuple(found[2])


def _stage_key(asked: str, names: Mapping[str, str]) -> str:
    known = {_fold(key): key for key in STAGE_KEYS}
    known |= {_fold(default_stage_name(key)): key for key in STAGE_KEYS}
    known |= {_fold(name): key for key, name in names.items()}
    found = known.get(_fold(asked))
    if found is None:
        words = ", ".join(stage_name(key, names) for key in STAGE_KEYS)
        raise DataQueryError(f"No lead stage is called “{asked}”. They are {words}.")
    return found


def language_name(tag: str) -> str:
    found = language_of_tag(tag)
    return "Not known" if found is None else found.english_name.split(" (")[0]


def _language_key(asked: str) -> str:
    """The primary subtag the figures group by: "Telugu", "te" and "te-IN" are all `te`."""
    wanted = _fold(asked)
    by_name = {_fold(row.english_name.split(" (")[0]): row for row in conversational_languages()}
    found = by_name.get(wanted) or language_of_tag(asked)
    if found is None:
        raise DataQueryError(f"“{asked}” is not a language our agents speak.")
    return found.bcp47.split("-")[0].lower()


async def _detail(
    session: AsyncSession, asked: str, campaigns: Sequence[Named]
) -> lead_columns.LeadColumn:
    """The choice detail `asked` names, of the one campaign in question or of the account."""
    one = UUID(campaigns[0].key) if len(campaigns) == 1 else None
    fields = lead_columns.facetable(
        lead_columns.available(await crm_service.lead_columns(session, campaign_id=one))
    )
    known = [Named(f.key, f.label) for f in fields]
    if not known:
        raise DataQueryError(
            "The calls note no detail with set choices, so there is none to split by."
        )
    found = find_named(asked, known, "noted detail")
    return next(f for f in fields if f.key == found[0].key)


def _hours_words(hours: Sequence[int]) -> str:
    return f"{hour_name(hours[0])} to {hour_name((hours[-1] + 1) % 24)}"


_DAY_WORDS: Final = {
    "mon": "Mondays",
    "tue": "Tuesdays",
    "wed": "Wednesdays",
    "thu": "Thursdays",
    "fri": "Fridays",
    "sat": "Saturdays",
    "sun": "Sundays",
}


async def resolve(session: AsyncSession, query: DataQuery) -> Resolved:
    """Find every name in `query`. Raises `DataQueryError` for one that fits nothing or two."""
    where = query.where
    ids: dict[Directory, tuple[Named, ...]] = {}
    words: list[str] = []
    asked_of: dict[Directory, tuple[str, ...] | None] = {
        "campaign": where.campaign,
        "line": where.line,
        "agent": where.agent,
        "list": where.list,
    }
    for kind, asked in asked_of.items():
        if asked is None:
            continue
        known = await directory(session, kind)
        found: dict[str, Named] = {}
        for name in asked:
            rows = find_named(name, known, _NOUN[kind])
            if len(rows) > 1 and kind != "list":
                raise DataQueryError(
                    f"{len(rows)} {_NOUN[kind]}s are called “{rows[0].name}”. Use the id of the "
                    "one meant: " + ", ".join(row.key for row in rows[:_NEAR]) + "."
                )
            found |= {row.key: row for row in rows}
        ids[kind] = tuple(found.values())
        names = list(dict.fromkeys(row.name for row in found.values()))
        words.append(f"{_NOUN[kind]} {' and '.join(names)}")
    names_of = await stage_labels(session)
    stages = tuple(_stage_key(s, names_of) for s in where.stage or ())
    if stages:
        words.append("people now at " + " or ".join(stage_name(s, names_of) for s in stages))
    languages = tuple(_language_key(v) for v in where.language or ())
    if languages:
        words.append("in " + " or ".join(language_name(v) for v in languages))
    tags, labels, statuses = (
        await _outcomes(session, where.outcome) if where.outcome else ((), (), ())
    )
    if where.outcome:
        words.append("that ended " + " or ".join(f"“{o}”" for o in where.outcome))
    if where.direction:
        words.append("incoming calls" if where.direction == "inbound" else "outgoing calls")
    if where.weekday:
        words.append(" and ".join(_DAY_WORDS[d] for d in where.weekday))
    hours = hours_of(where.hours) if where.hours else ()
    if hours:
        words.append(_hours_words(hours))
    column = None
    if query.detail is not None:
        column = await _detail(session, query.detail, ids.get("campaign", ()))
        if where.detail:
            words.append(f"{column.label}: {' or '.join(where.detail)}")
    elif where.detail or "detail" in query.by:
        raise DataQueryError("Say which noted detail in `detail`, by its name.")
    kept = DataWhere(
        campaign=_keys(ids.get("campaign")),
        line=_keys(ids.get("line")),
        agent=_keys(ids.get("agent")),
        list=_keys(ids.get("list")),
        outcome=where.outcome,
        stage=stages or None,
        language=languages or None,
        detail=where.detail,
        direction=where.direction,
        weekday=where.weekday,
        hours=where.hours,
    )
    return Resolved(
        query=query.model_copy(
            update={"where": kept, "detail": None if column is None else column.key}
        ),
        words=tuple(words),
        ids=ids,
        stages=stages,
        stage_names=names_of,
        languages=languages,
        outcome_tags=tags,
        outcome_labels=labels,
        statuses=statuses,
        hours=hours,
        detail=column,
        detail_values=tuple(v.strip().lower() for v in where.detail or ()),
    )


def _keys(rows: Sequence[Named] | None) -> tuple[str, ...] | None:
    return tuple(row.key for row in rows) if rows else None


__all__ = ["Directory", "Named", "Resolved", "directory", "find_named", "language_name", "resolve"]
