"""WHICH LEADS and WHICH CALLS — the one definition (D-893 F2).

A lens is the set a person can read on their screen: the Leads table's filters
(`schemas.LeadLensIn`) and the Calls screen's (`schemas.CallLensIn`). The table, its counts,
its CSV export, the bulk action, a campaign's "add from a filter", Pip's `leads_find` /
`calls_find` and a plan's frozen targets (`copilot/plans.py`) all turn the lens into SQL
here, so "act on what I am looking at" means one thing everywhere.

Every value reaches the database as a bound parameter; a captured-field key is a parameter
too (`l.data ->> :key`), never part of the statement text.

Days are India days (D-709): `created_from = 2026-10-20` means from 00:00 IST that day, and
`created_to` includes the whole of its day (`< next day 00:00 IST`), the half-open form the
Calls screen already uses for `since`/`until`.
"""

from __future__ import annotations

from collections.abc import Mapping, Sequence
from dataclasses import dataclass, field, replace
from datetime import date, datetime, time, timedelta
from typing import Any, Final, Literal
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.plans import IST
from apps.api.core.errors import ProblemError
from apps.api.crm.call_times import CALL_AT, CALLED_SINCE_SQL, called_since_sql
from apps.api.crm.lead_definition import BECAME_LEADS_SQL, WAITING_FOR_US_SQL, stage_name
from apps.api.crm.note_language import in_callers_words
from apps.api.crm.schemas import CallLensIn, CapturedFieldFilterIn, LeadLensIn
from apps.api.db.like import contains_pattern

CallDirection = Literal["inbound", "outbound"]

#: One faceted filter: an extraction-schema key -> the values selected under it. Values are
#: OR'd, keys AND'd (`service._lead_scope`).
FieldFilters = dict[str, list[str]]

#: A call-back still to be placed (`callbacks.service.LIVE_STATUSES`).
_OPEN_CALLBACK: Final = "s.status IN ('scheduled', 'dialing')"

#: Names the status filter takes for several statuses at once. `missed` is the home screen's
#: "missed calls" count, the dashboard's `no_answer` and `failed` classes together
#: (`service.DAILY_CALL_CLASSES`), so its link opens on exactly the calls it counted. A dial
#: that failed before it rang was missed by nobody and is in neither; it is under `failed`.
CALL_STATUS_GROUPS: Final[dict[str, tuple[str, ...]]] = {
    "missed": ("no_answer", "busy", "voicemail", "failed"),
}

#: A test call, a free-trial one or a paying account's own (D-859): what `test_calls=False`
#: leaves out, as `lead_definition.REAL_CALL_SQL` and the dashboard and analytics do.
_TEST_CALL: Final = "(c.trial_call OR c.paid_test_call)"


def day_start(day: date) -> datetime:
    """00:00 in India on `day`, as an aware instant."""
    return datetime.combine(day, time(0), tzinfo=IST)


def day_after(day: date) -> datetime:
    """00:00 in India on the day after `day`: the exclusive end of a range ending `day`.

    `date.max` has no day after it, and `+ timedelta` would raise a 500 on a date a
    client can send; a range ending then has no end, so the bound is the last instant."""
    if day == date.max:
        return datetime.max.replace(tzinfo=IST)
    return day_start(day + timedelta(days=1))


def _refuse_backwards(start: date | None, end: date | None, what: str) -> None:
    if start is not None and end is not None and end < start:
        raise ProblemError(
            kind="validation",
            code="lens_dates_backwards",
            title="That date range ends before it starts",
            detail=f"The {what} range ends before it starts.",
            remediation="Pick an end date on or after the start date.",
        )


# --- calls ---------------------------------------------------------------------------------


@dataclass(frozen=True, slots=True)
class CallFilters:
    """What the Calls screen narrows by; the list, its CSV export and Pip read the same one,
    so "export what I am looking at" means exactly that."""

    status: str | None = None
    agent_id: UUID | None = None
    outcome: str | None = None
    direction: CallDirection | None = None
    #: Half-open `[since, until)` on when the call happened (`CALL_AT`); aware instants.
    since: datetime | None = None
    until: datetime | None = None
    #: The calls one campaign placed (`calls.campaign_id`), for its results' call links.
    campaign_id: UUID | None = None
    #: The calls one inbound line took (`calls.inbound_line_id`), for its page's call link.
    inbound_line_id: UUID | None = None
    #: False leaves out test calls (`_TEST_CALL`).
    test_calls: bool = True
    #: `done`: marked handled (`resolved`); `not_done`: anything else, unmarked included.
    follow_up: Literal["done", "not_done"] | None = None
    #: True: a call-back booked on the call is still to be placed; False: none is.
    callback_open: bool | None = None
    #: True: only the one-off calls a person placed (`calls.placed_by_person`).
    placed_by_person: bool = False


def call_where(filters: CallFilters) -> tuple[str, dict[str, Any]]:
    """`WHERE ...` over `calls c` and its parameters; `""` when nothing narrows it."""
    # Our own check that a forwarded number reaches the agent is nobody's call: no list and no
    # count has it, whatever the filters.
    clauses: list[str] = ["c.forwarding_test_id IS NULL"]
    params: dict[str, Any] = {}
    if filters.status in CALL_STATUS_GROUPS:
        clauses.append("c.status = ANY(:status) AND c.started_at IS NOT NULL")
        params["status"] = list(CALL_STATUS_GROUPS[filters.status])
    elif filters.status:
        clauses.append("c.status = :status")
        params["status"] = filters.status
    if filters.agent_id:
        clauses.append("c.agent_id = :agent_id")
        params["agent_id"] = filters.agent_id
    if filters.outcome:
        clauses.append("c.outcome_tag = :outcome")
        params["outcome"] = filters.outcome
    if filters.direction:
        clauses.append("c.direction = :direction")
        params["direction"] = filters.direction
    if filters.since:
        clauses.append(CALLED_SINCE_SQL)
        params["since"] = filters.since
    if filters.until:
        clauses.append(f"{CALL_AT} < :until")
        params["until"] = filters.until
    if filters.campaign_id:
        clauses.append("c.campaign_id = :campaign_id")
        params["campaign_id"] = filters.campaign_id
    if filters.inbound_line_id:
        clauses.append("c.inbound_line_id = :inbound_line_id")
        params["inbound_line_id"] = filters.inbound_line_id
    if not filters.test_calls:
        clauses.append(f"NOT {_TEST_CALL}")
    if filters.follow_up == "done":
        clauses.append("c.follow_up_state = 'resolved'")
    elif filters.follow_up == "not_done":
        clauses.append("c.follow_up_state IS DISTINCT FROM 'resolved'")
    if filters.callback_open is not None:
        exists = (
            "EXISTS (SELECT 1 FROM scheduled_callbacks s WHERE s.source_call_id = c.id "
            f"AND s.tenant_id = c.tenant_id AND {_OPEN_CALLBACK})"
        )
        clauses.append(exists if filters.callback_open else f"NOT {exists}")
    if filters.placed_by_person:
        clauses.append("c.placed_by_person")
    return f"WHERE {' AND '.join(clauses)}", params


def call_filters(lens: CallLensIn) -> CallFilters:
    """The lens as the SQL-side filters: India days become instants."""
    _refuse_backwards(lens.from_day, lens.to_day, "call date")
    return CallFilters(
        status=lens.status,
        agent_id=lens.agent_id,
        outcome=lens.outcome,
        direction=lens.direction,
        since=None if lens.from_day is None else day_start(lens.from_day),
        until=None if lens.to_day is None else day_after(lens.to_day),
        campaign_id=lens.campaign_id,
        inbound_line_id=lens.inbound_line_id,
        test_calls=lens.test_calls,
        follow_up=lens.follow_up,
        callback_open=lens.callback_open,
    )


async def count_calls(session: AsyncSession, filters: CallFilters) -> int:
    where, params = call_where(filters)
    row = (await session.execute(text(f"SELECT count(*) FROM calls c {where}"), params)).first()
    return int(row[0]) if row else 0


async def call_ids(session: AsyncSession, filters: CallFilters) -> list[UUID]:
    """Every call the lens matches, newest first. No cap: a plan freezes the whole set."""
    where, params = call_where(filters)
    rows = await session.execute(
        text(f"SELECT c.id FROM calls c {where} ORDER BY {CALL_AT} DESC, c.id DESC"), params
    )
    return [UUID(str(row[0])) for row in rows.all()]


# --- leads ---------------------------------------------------------------------------------


#: The `LeadLensIn` fields `LeadRowFilters` reads, for an audit row to name which were set.
LEAD_ROW_FILTER_FIELDS: Final = frozenset(
    {
        "created_from",
        "created_to",
        "last_call_from",
        "last_call_to",
        "last_outcome",
        "direction",
        "test_calls",
        "callback_open",
        "follow_up",
        "captured",
        "campaign_id",
        "inbound_line_id",
        "leads_only",
        "waiting",
    }
)


@dataclass(frozen=True, slots=True)
class LeadRowFilters:
    """The lead predicates D-893 added to the table's lens, as `service._lead_scope` reads
    them. The latest call is `leads.last_call_id`."""

    created_from: date | None = None
    created_to: date | None = None
    last_call_from: date | None = None
    last_call_to: date | None = None
    last_outcome: str | None = None
    direction: CallDirection | None = None
    test_calls: bool = True
    callback_open: bool | None = None
    follow_up: Literal["done", "not_done"] | None = None
    captured: tuple[CapturedFieldFilterIn, ...] = field(default_factory=tuple)
    campaign_id: UUID | None = None
    inbound_line_id: UUID | None = None
    leads_only: bool = False
    #: With `leads_only` on one campaign: whom its calls left interested (`lead_filters`).
    campaign_interested: tuple[UUID, ...] | None = None
    waiting: bool = False

    @classmethod
    def of(cls, lens: LeadLensIn) -> LeadRowFilters:
        _refuse_backwards(lens.created_from, lens.created_to, "created")
        _refuse_backwards(lens.last_call_from, lens.last_call_to, "latest call")
        return cls(
            created_from=lens.created_from,
            created_to=lens.created_to,
            last_call_from=lens.last_call_from,
            last_call_to=lens.last_call_to,
            last_outcome=lens.last_outcome,
            direction=lens.direction,
            test_calls=lens.test_calls,
            callback_open=lens.callback_open,
            follow_up=lens.follow_up,
            captured=tuple(lens.captured),
            campaign_id=lens.campaign_id,
            inbound_line_id=lens.inbound_line_id,
            leads_only=lens.leads_only,
            waiting=lens.waiting,
        )


async def lead_filters(session: AsyncSession, lens: LeadLensIn) -> LeadRowFilters:
    """The lens's row filters. Who showed interest in one campaign is what its own calls came to,
    as its page counts them (`sorted_people`), and not the stage a person reached since."""
    from apps.api.campaigns import sorted_people

    filters = LeadRowFilters.of(lens)
    if not lens.leads_only or lens.campaign_id is None:
        return filters
    people = await sorted_people.interested_leads(session, lens.campaign_id)
    if people is None:
        return filters
    return replace(filters, campaign_interested=tuple(p for p in people if p is not None))


def lead_row_clauses(filters: LeadRowFilters, params: dict[str, Any]) -> list[str]:
    """The predicates over `leads l`, with their values added to `params`."""
    out: list[str] = []
    if filters.created_from is not None:
        out.append("l.created_at >= :lens_created_from")
        params["lens_created_from"] = day_start(filters.created_from)
    if filters.created_to is not None:
        out.append("l.created_at < :lens_created_to")
        params["lens_created_to"] = day_after(filters.created_to)
    last_call: list[str] = []
    if filters.last_call_from is not None:
        last_call.append(called_since_sql(":lens_call_from"))
        params["lens_call_from"] = day_start(filters.last_call_from)
    if filters.last_call_to is not None:
        last_call.append(f"{CALL_AT} < :lens_call_to")
        params["lens_call_to"] = day_after(filters.last_call_to)
    if filters.last_outcome is not None:
        last_call.append("c.outcome_tag = :lens_outcome")
        params["lens_outcome"] = filters.last_outcome
    if filters.direction is not None:
        last_call.append("c.direction = :lens_direction")
        params["lens_direction"] = filters.direction
    if filters.follow_up == "done":
        last_call.append("c.follow_up_state = 'resolved'")
    elif filters.follow_up == "not_done":
        last_call.append("c.follow_up_state IS DISTINCT FROM 'resolved'")
    if last_call:
        out.append(
            "EXISTS (SELECT 1 FROM calls c WHERE c.id = l.last_call_id AND "
            + " AND ".join(last_call)
            + ")"
        )
    if not filters.test_calls:
        out.append(
            f"NOT EXISTS (SELECT 1 FROM calls c WHERE c.id = l.last_call_id AND {_TEST_CALL})"
        )
    if filters.callback_open is not None:
        exists = (
            "EXISTS (SELECT 1 FROM scheduled_callbacks s WHERE s.lead_id = l.id "
            f"AND s.tenant_id = l.tenant_id AND {_OPEN_CALLBACK})"
        )
        out.append(exists if filters.callback_open else f"NOT {exists}")
    if filters.campaign_id is not None:
        # Any call of the campaign, not only the latest: a lead it reached stays its lead
        # after another call (`ix_calls_campaign_started` leads with `campaign_id`).
        out.append(
            "EXISTS (SELECT 1 FROM calls c WHERE c.lead_id = l.id "
            "AND c.campaign_id = :lens_campaign_id)"
        )
        params["lens_campaign_id"] = filters.campaign_id
    if filters.inbound_line_id is not None:
        out.append(
            "EXISTS (SELECT 1 FROM calls c WHERE c.lead_id = l.id "
            "AND c.inbound_line_id = :lens_inbound_line_id)"
        )
        params["lens_inbound_line_id"] = filters.inbound_line_id
    if filters.campaign_interested is not None:
        out.append("l.id = ANY(CAST(:lens_interested AS uuid[]))")
        params["lens_interested"] = list(filters.campaign_interested)
    elif filters.leads_only:
        out.append(f"l.id IN (SELECT bl.id FROM {BECAME_LEADS_SQL} AS bl)")
    if filters.waiting:
        out.append(f"l.id IN {WAITING_FOR_US_SQL}")
    for index, wanted in enumerate(filters.captured):
        params[f"lens_ck{index}"] = wanted.key
        if wanted.op == "equals":
            matches = f"lower({{value}}) = lower(:lens_cv{index})"
            params[f"lens_cv{index}"] = wanted.value
        else:
            matches = f"{{value}} ILIKE :lens_cv{index}"
            params[f"lens_cv{index}"] = contains_pattern(wanted.value)
        out.append(in_callers_words("l", f":lens_ck{index}", matches))
    return out


def parse_field_filters(raw: Sequence[str], allowed: frozenset[str]) -> FieldFilters:
    """`f=key:value` -> `{key: [value, ...]}`, refusing anything this agent cannot filter on.

    Split on the FIRST colon, which is unambiguous because an extraction key is
    `^[a-z][a-z0-9_]{0,39}$` and therefore contains none — a value that contains one
    survives intact. An unknown key is refused, never dropped: dropping one would widen the
    set, which on the export is a mailed contact list and on a bulk action rows nobody chose.
    """
    parsed: FieldFilters = {}
    for entry in raw:
        key, sep, value = entry.partition(":")
        if not sep or not key or not value:
            raise ProblemError(
                kind="validation",
                code="lead_filter_malformed",
                title="Unreadable filter",
                detail=f"{entry!r} is not a filter. Filters are written `f=field:value`.",
                remediation="Set the filter again on the list.",
            )
        if key not in allowed:
            raise ProblemError(
                kind="validation",
                code="lead_filter_unknown_field",
                title="Unknown filter",
                detail=f"“{key}” is not a detail any of your campaigns or lines notes.",
                remediation=(
                    "Clear that filter and pick one from the panel. If it was a saved "
                    "view, open it again — the view will tell you which filters it lost."
                ),
            )
        parsed.setdefault(key, []).append(value)
    return parsed


@dataclass(frozen=True, slots=True)
class LeadScope:
    """A lead lens resolved against the account: the facets checked against the agent's
    capture list. What `lead_where` turns into SQL."""

    status: str | None
    search: str | None
    agent_id: UUID | None
    assigned_to: UUID | None
    field_filters: FieldFilters
    more: LeadRowFilters


async def resolve_lead_scope(session: AsyncSession, lens: LeadLensIn) -> LeadScope:
    """Check the lens's facets against the agent's capture list and freeze it.

    A lens with a semantic `ask` is refused: a ranking is not a set (the export refuses it
    for the same reason, `crm/routes._ask_cannot_be_exported`)."""
    from apps.api.crm import columns as lead_column_registry
    from apps.api.crm import service

    if lens.ask:
        raise ProblemError(
            kind="validation",
            code="lens_ask_not_a_set",
            title="A question can't choose a set of people",
            detail="A question ranks the best matches rather than selecting everybody.",
            remediation="Use the filters (stage, dates, outcome, captured details) instead.",
        )
    available = lead_column_registry.available(
        await service.lead_columns(session, lens.agent_id, campaign_id=lens.campaign_id)
    )
    facets = frozenset(c.key for c in lead_column_registry.facetable(available))
    return LeadScope(
        status=lens.status,
        search=lens.search,
        agent_id=lens.agent_id,
        assigned_to=lens.assigned_to,
        field_filters=parse_field_filters(lens.f, facets),
        more=await lead_filters(session, lens),
    )


async def lead_ids(session: AsyncSession, scope: LeadScope) -> list[UUID]:
    """Every lead the lens matches, newest first. No cap: a plan freezes the whole set."""
    from apps.api.crm import service

    return await service.lead_ids_matching(
        session,
        status=scope.status,
        search=scope.search,
        agent_id=scope.agent_id,
        assigned_to=scope.assigned_to,
        field_filters=scope.field_filters,
        more=scope.more,
    )


def describe_lead_lens(lens: LeadLensIn, stages: Mapping[str, str] | None = None) -> str:
    """The lens in the words a person reads on a plan card. Names fields, never values of a
    caller's data beyond what the person typed as the filter."""
    parts: list[str] = []
    if lens.status:
        parts.append(f"at “{stage_name(lens.status, stages)}”")
    if lens.search:
        parts.append("matching the search")
    if lens.created_from or lens.created_to:
        parts.append(_days("created", lens.created_from, lens.created_to))
    if lens.last_call_from or lens.last_call_to:
        parts.append(_days("last called", lens.last_call_from, lens.last_call_to))
    if lens.last_outcome:
        parts.append(f"last call {lens.last_outcome.replace('_', ' ')}")
    if lens.direction:
        parts.append(f"last call {'incoming' if lens.direction == 'inbound' else 'outgoing'}")
    if not lens.test_calls:
        parts.append("no test calls")
    if lens.callback_open is not None:
        parts.append("with a call-back waiting" if lens.callback_open else "no call-back waiting")
    if lens.follow_up:
        parts.append("marked done" if lens.follow_up == "done" else "not marked done")
    if lens.assigned_to:
        parts.append("owned by one person")
    if lens.agent_id:
        parts.append("of one agent")
    if lens.campaign_id:
        parts.append("reached by one campaign")
    if lens.inbound_line_id:
        parts.append("reached by one Inbound line")
    if lens.leads_only:
        parts.append("who showed interest")
    if lens.waiting:
        parts.append("waiting for you")
    parts += [f"{c.key.replace('_', ' ')} {c.op} “{c.value}”" for c in lens.captured]
    parts += [f"{entry.partition(':')[0].replace('_', ' ')} filter" for entry in lens.f]
    return "everybody" if not parts else "people " + ", ".join(parts)


def _day(day: date) -> str:
    return f"{day.day} {day:%b %Y}"


def _days(what: str, start: date | None, end: date | None) -> str:
    if start and end:
        return f"{what} {_day(start)} to {_day(end)}"
    if start:
        return f"{what} from {_day(start)}"
    assert end is not None
    return f"{what} up to {_day(end)}"


__all__ = [
    "CALLED_SINCE_SQL",
    "CALL_AT",
    "LEAD_ROW_FILTER_FIELDS",
    "CallFilters",
    "FieldFilters",
    "LeadRowFilters",
    "LeadScope",
    "call_filters",
    "call_ids",
    "call_where",
    "count_calls",
    "day_after",
    "day_start",
    "describe_lead_lens",
    "lead_filters",
    "lead_ids",
    "lead_row_clauses",
    "parse_field_filters",
    "resolve_lead_scope",
]
