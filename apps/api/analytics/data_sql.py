"""The SQL behind a `DataQuery`, one statement per source (D-1317).

Every fragment is text of this module or a constant another module already counts by; what a
person typed is always a bound value (`scripts/check_raw_sql`). `data_figures` runs these and
turns the rows into figures.

A row is split by at most two keys, `k1` and `k2`. A NULL key is "this row has no such thing"
(an incoming call has no campaign): it is in no group and no total, and is counted as
`left_out`. An empty key is "nothing was recorded" and is a group.
"""

from __future__ import annotations

from collections.abc import Iterable, Mapping, Sequence
from typing import Any, Final, Literal

from apps.api.analytics.data_measures import Source
from apps.api.analytics.data_names import Directory, Resolved
from apps.api.analytics.data_query import DataQueryError, Dimension, Measure
from apps.api.analytics.service import CALLS_IN_RANGE, PERSON_KEY_SQL
from apps.api.billing.history import CALL_REF_SQL
from apps.api.billing.wallet import DRAWDOWN_BUCKETS_SQL
from apps.api.callbacks.service import NOT_A_BOOKINGS_SQL
from apps.api.crm.cut_short import cut_short_sql
from apps.api.crm.lead_definition import BECAME_LEADS_SQL
from apps.api.crm.performance import (
    CONNECTED_SQL,
    IST_ZONE,
    OUTCOME_GROUP_SQL,
    OUTCOME_SOURCE_SQL,
)

#: The row each source reads, and the instant it belongs to.
_AT: Final[dict[Source, str]] = {
    "calls": "c.started_at",
    "leads": "bl.became_lead_at",
    "contacts": "l.created_at",
    "callbacks": "s.booked_at",
    "spend": "d.occurred_at",
}
#: The earliest instant each source holds anything at, for "all time".
FIRST_SQL: Final[dict[Source, str]] = {
    "calls": "SELECT min(started_at) FROM calls",
    # Nobody shows interest before their record is made.
    "leads": "SELECT min(created_at) FROM leads WHERE deleted_at IS NULL",
    "contacts": "SELECT min(created_at) FROM leads WHERE deleted_at IS NULL",
    "callbacks": "SELECT min(booked_at) FROM scheduled_callbacks",
    "spend": "SELECT min(occurred_at) FROM credit_ledger WHERE delta < 0",
}
_LOCAL: Final = "({at} AT TIME ZONE '" + IST_ZONE + "')"
_HOUR_OF: Final = "EXTRACT(HOUR FROM " + _LOCAL + ")::int"
_DOW_OF: Final = "EXTRACT(ISODOW FROM " + _LOCAL + ")::int"
_TIME_KEYS: Final[dict[str, str]] = {
    "hour": _HOUR_OF + "::text",
    "weekday": _DOW_OF + "::text",
    "day": _LOCAL + "::date::text",
    "week": "date_trunc('week', " + _LOCAL + ")::date::text",
    "month": "to_char(" + _LOCAL + ", 'YYYY-MM')",
}

#: A call's own business outcome first, as "How calls ended" on the Performance screen groups it,
#: with whose word it is kept in front so a label is never read as a platform key.
_OUTCOME_KEY: Final = f"left({OUTCOME_SOURCE_SQL}, 1) || ':' || " + OUTCOME_GROUP_SQL.format(
    platform="COALESCE(c.outcome_tag, c.status)"
)
_LANGUAGE_KEY: Final = (
    "lower(split_part(COALESCE(c.summary_language, a.language_primary, ''), '-', 1))"
)
_LIST_KEY: Final = "CASE WHEN c.campaign_id IS NOT NULL THEN COALESCE(cc.list_id::text, '') END"
_DETAIL_KEY: Final = (
    "CASE WHEN l.id IS NOT NULL THEN lower(COALESCE(btrim(l.data ->> :detail_key), '')) END"
)
#: What every row that is or names a call can be split by. NULL is "this does not apply", which
#: leaves the row out; '' is "nothing was recorded", which is a group of its own.
_CALL_KEYS: Final[dict[str, str]] = {
    "campaign": "c.campaign_id::text",
    "line": "c.inbound_line_id::text",
    "agent": "c.agent_id::text",
    "direction": "c.direction",
    "outcome": _OUTCOME_KEY,
    "stage": "COALESCE(l.status, '')",
    "list": _LIST_KEY,
    "language": _LANGUAGE_KEY,
    "mood": "COALESCE(c.sentiment, '')",
    "try": "t.n::text",
    "detail": _DETAIL_KEY,
}
_LEAD_KEYS: Final[dict[str, str]] = {
    "campaign": "c.campaign_id::text",
    "line": "c.inbound_line_id::text",
    "agent": "bl.agent_id::text",
    "direction": "c.direction",
    "stage": "bl.status",
    "list": _LIST_KEY,
    "language": _LANGUAGE_KEY,
    "source": "l.source",
    "owner": "COALESCE(l.assigned_to::text, '')",
    "try": "t.n::text",
    "detail": _DETAIL_KEY,
}
_CONTACT_KEYS: Final[dict[str, str]] = {
    "agent": "l.agent_id::text",
    "stage": "l.status",
    "source": "l.source",
    "owner": "COALESCE(l.assigned_to::text, '')",
    "detail": _DETAIL_KEY,
}
_CALLBACK_KEYS: Final[dict[str, str]] = {
    "campaign": "c.campaign_id::text",
    "line": "c.inbound_line_id::text",
    "agent": "s.agent_id::text",
    "direction": "c.direction",
    "stage": "COALESCE(l.status, '')",
    "list": _LIST_KEY,
    "language": _LANGUAGE_KEY,
    "detail": _DETAIL_KEY,
}
_SOURCE_KEYS: Final[dict[Source, dict[str, str]]] = {
    "calls": _CALL_KEYS,
    "leads": _LEAD_KEYS,
    "contacts": _CONTACT_KEYS,
    "callbacks": _CALLBACK_KEYS,
    "spend": _CALL_KEYS,
}
_SOURCE_NOUN: Final[dict[Source, str]] = {
    "calls": "calls",
    "leads": "leads",
    "contacts": "people on record",
    "callbacks": "call-backs",
    "spend": "credit spent",
}

#: The tables a key or a filter reads beside its source's own row, in the order they are joined.
JoinName = Literal["agent", "lead", "list", "try"]
_JOIN_ORDER: Final[tuple[JoinName, ...]] = ("agent", "lead", "list", "try")
_NEEDS: Final[Mapping[str, JoinName]] = {
    "language": "agent",
    "stage": "lead",
    "detail": "lead",
    "source": "lead",
    "owner": "lead",
    "list": "list",
    "try": "try",
}
_LEAD_OF: Final[dict[Source, str]] = {
    "calls": "c.lead_id",
    "leads": "bl.id",
    "contacts": "l.id",
    "callbacks": "s.lead_id",
    "spend": "c.lead_id",
}
_AGENT_OF: Final[dict[Source, str]] = {
    "calls": "c.agent_id",
    "leads": "bl.agent_id",
    "contacts": "l.agent_id",
    "callbacks": "s.agent_id",
    "spend": "c.agent_id",
}
_JOINS: Final[dict[JoinName, str]] = {
    "agent": " LEFT JOIN agents a ON a.id = {agent}",
    "lead": " LEFT JOIN leads l ON l.id = {lead} AND l.deleted_at IS NULL",
    "list": (
        " LEFT JOIN campaign_contacts cc ON cc.campaign_id = c.campaign_id "
        "AND cc.phone_e164 = c.to_e164"
    ),
    "try": " LEFT JOIN tries t ON t.id = c.id",
}
#: Which call to a person in its campaign each one was. Over the campaigns' whole history: the
#: second call of a person is their second whichever days are asked about.
_TRIES_SQL: Final = (
    "tries AS MATERIALIZED (SELECT id, row_number() OVER (PARTITION BY campaign_id, "
    "COALESCE(to_e164, id::text) ORDER BY created_at, id) AS n FROM calls "
    "WHERE campaign_id IS NOT NULL AND not_placed_reason IS NULL "
    "AND forwarding_test_id IS NULL), "
)
_BECAME_SQL: Final = (
    f"became AS MATERIALIZED (SELECT id, became_lead_at FROM {BECAME_LEADS_SQL} b), "
)

#: What one call is, computed only when a measure asks: each is a look-up per call.
Flag = Literal["cut", "opted_out", "not_known", "mistake", "goal"]
_FLAGS: Final[dict[Flag, str]] = {
    "cut": f", {cut_short_sql('calls')} AS cut",
    "opted_out": (
        ", EXISTS (SELECT 1 FROM consent_ledger cl WHERE cl.call_id = calls.id "
        "AND cl.status = 'withdrawn' AND cl.purpose = :optout) AS opted_out"
    ),
    "not_known": (
        ", (summary_state = 'ready' AND EXISTS (SELECT 1 FROM knowledge_gap_occurrences g "
        "WHERE g.call_id = calls.id)) AS not_known"
    ),
    "mistake": (
        ", (summary_state = 'ready' AND EXISTS (SELECT 1 FROM call_mistakes m "
        "WHERE m.call_id = calls.id)) AS mistake"
    ),
    "goal": (
        ", (business_outcome IS NOT NULL AND (COALESCE(campaign_id, inbound_line_id, agent_id), "
        "business_outcome) IN (SELECT * FROM unnest(CAST(:goal_jobs AS uuid[]), "
        "CAST(:goal_keys AS text[])))) AS goal"
    ),
}
_MEASURE_FLAGS: Final[Mapping[Measure, Flag]] = {
    "people_answered": "cut",
    "campaign_goal_met": "cut",
    "cut_short": "cut",
    "opt_outs": "opted_out",
    "not_known": "not_known",
    "mistakes": "mistake",
    "goal_calls": "goal",
    "cost_per_goal": "goal",
}

#: The columns each measure reads off its source, by the names `_cell` knows them under.
_COLUMNS: Final[dict[Measure, str]] = {
    "calls": "",
    "answered": ", count(*) FILTER (WHERE connected) AS answered",
    "answer_rate": ", count(*) FILTER (WHERE connected) AS answered",
    "missed": ", count(*) FILTER (WHERE NOT connected AND NOT running) AS missed",
    "people": ", count(DISTINCT person) AS people",
    "people_answered": (
        ", count(DISTINCT person) FILTER (WHERE status = 'completed' AND NOT cut "
        "AND last_of_group) AS people_answered"
    ),
    # Of calls an agent was on: one that played a message lasted as long as the message.
    "talk_minutes": (
        ", COALESCE(sum(duration_s) FILTER (WHERE connected AND played_s IS NULL), 0) AS talk_s"
    ),
    "average_seconds": (
        ", avg(duration_s) FILTER (WHERE status = 'completed' AND played_s IS NULL) AS average_s, "
        "count(duration_s) FILTER (WHERE status = 'completed' AND played_s IS NULL) AS averaged"
    ),
    "leads": "",
    "reached_goal": ", count(*) FILTER (WHERE at_goal) AS reached_goal",
    "conversion_rate": (
        ", count(DISTINCT lead_id) FILTER (WHERE connected) AS reached, "
        "count(DISTINCT lead_id) FILTER (WHERE connected AND became) AS interested"
    ),
    "goal_calls": ", count(*) FILTER (WHERE goal) AS goal_calls",
    "campaign_goal_met": (
        ", count(DISTINCT (campaign_id, person)) FILTER (WHERE campaign_id IS NOT NULL "
        "AND status = 'completed' AND NOT cut AND last_of_campaign AND goal_reached = 'yes') "
        "AS campaign_goal_met"
    ),
    "contacts": "",
    "callbacks": "",
    "callbacks_kept": ", count(*) FILTER (WHERE status = 'completed') AS callbacks_kept",
    "opt_outs": ", count(DISTINCT person) FILTER (WHERE opted_out) AS opt_outs",
    "cut_short": ", count(*) FILTER (WHERE cut) AS cut_short",
    "not_known": ", count(*) FILTER (WHERE not_known) AS not_known",
    "mistakes": ", count(*) FILTER (WHERE mistake) AS mistakes",
    "spent": "",
    "cost_per_answered": ", count(*) FILTER (WHERE connected) AS answered",
    "cost_per_lead": "",
    "cost_per_goal": ", count(*) FILTER (WHERE goal) AS goal_calls",
}

_SELECT_KEYS: Final[dict[int, str]] = {
    0: "1 AS g1, 1 AS g2, NULL::text AS k1, NULL::text AS k2",
    1: "GROUPING(k1) AS g1, 1 AS g2, k1, NULL::text AS k2",
    2: "GROUPING(k1) AS g1, GROUPING(k2) AS g2, k1, k2",
}
_GROUP_BY: Final[dict[int, str]] = {
    0: "GROUPING SETS (())",
    1: "GROUPING SETS ((k1), ())",
    2: "GROUPING SETS ((k1, k2), (k1), (k2), ())",
}
_KEPT: Final[dict[int, str]] = {
    0: "true",
    1: "k1 IS NOT NULL",
    2: "k1 IS NOT NULL AND k2 IS NOT NULL",
}
#: The latest answered call of each person: in each group a person is counted in once, so all of
#: them but what the call came to, which is the group their latest call decides (D-913).
_DECIDED_BY_CALL: Final[frozenset[Dimension]] = frozenset({"outcome", "mood", "language", "detail"})
_LATEST_IN: Final[dict[tuple[bool, bool], str]] = {
    (False, False): "person, ",
    (True, False): "k1, person, ",
    (False, True): "k2, person, ",
    (True, True): "k1, k2, person, ",
}


#: What a figure reads of a call. Named, because a call's row also carries its notes and timeline.
_CALL_COLUMNS: Final = (
    "id, agent_id, campaign_id, inbound_line_id, lead_id, direction, status, duration_s, "
    "started_at, to_e164, outcome_tag, business_outcome, business_outcome_label, goal_reached, "
    "sentiment, summary_language, played_s"
)
_BECAME_JOIN: Final = " LEFT JOIN became b ON b.id = c.lead_id"
_IS_LEAD: Final = "COALESCE(b.became_lead_at < :end, false)"


def _latest(dims: Sequence[Dimension]) -> str:
    """Whether each call is its person's latest answered one: in the group they are counted in,
    and in its campaign."""
    group = _LATEST_IN[
        (
            len(dims) > 0 and dims[0] not in _DECIDED_BY_CALL,
            len(dims) > 1 and dims[1] not in _DECIDED_BY_CALL,
        )
    ]
    talked = "(status = 'completed' AND NOT cut)"
    return (
        f", row_number() OVER (PARTITION BY {group}{talked} ORDER BY started_at DESC, id DESC) = 1 "
        f"AS last_of_group, row_number() OVER (PARTITION BY campaign_id, person, {talked} "
        "ORDER BY started_at DESC, id DESC) = 1 AS last_of_campaign"
    )


def key_sql(source: Source, dim: Dimension) -> str:
    if dim in _TIME_KEYS:
        return _TIME_KEYS[dim].format(at=_AT[source])
    if dim not in _SOURCE_KEYS[source]:
        raise DataQueryError(
            f"{_SOURCE_NOUN[source].capitalize()} cannot be split by {dim}. They can be split by "
            + ", ".join([*_TIME_KEYS, *_SOURCE_KEYS[source]])
            + "."
        )
    return _SOURCE_KEYS[source][dim]


def _joins(source: Source, dims: Sequence[Dimension], scope: Resolved) -> str:
    wanted = {_NEEDS[d] for d in dims if d in _NEEDS}
    if scope.stages or scope.detail_values:
        wanted.add("lead")
    if scope.languages:
        wanted.add("agent")
    if "list" in scope.ids:
        wanted.add("list")
    if source == "contacts":
        wanted.discard("lead")
    return "".join(
        _JOINS[name].format(agent=_AGENT_OF[source], lead=_LEAD_OF[source])
        for name in _JOIN_ORDER
        if name in wanted
    )


def _key_of(source: Source, name: str) -> str:
    """The key a filter compares, or a refusal in the filter's own words."""
    if name not in _SOURCE_KEYS[source]:
        raise DataQueryError(f"{_SOURCE_NOUN[source].capitalize()} cannot be narrowed by {name}.")
    return _SOURCE_KEYS[source][name]


def where_sql(source: Source, scope: Resolved, binds: dict[str, Any]) -> str:
    """The person's narrowing, over the source's row and what it joins."""
    clauses: list[str] = ["true"]
    kinds: tuple[tuple[Directory, str], ...] = (
        ("campaign", "campaign"),
        ("line", "line"),
        ("agent", "agent"),
        ("list", "list"),
    )
    for kind, name in kinds:
        if kind not in scope.ids:
            continue
        binds[f"in_{name}"] = [row.key for row in scope.ids[kind]]
        if source == "contacts" and kind == "campaign":
            # The Leads screen's own campaign filter: anybody the campaign ever called.
            clauses.append(
                "EXISTS (SELECT 1 FROM calls k WHERE k.lead_id = l.id "
                "AND k.campaign_id = ANY(CAST(:in_campaign AS uuid[])))"
            )
        elif kind == "campaign":
            clauses.append("c.campaign_id = ANY(CAST(:in_campaign AS uuid[]))")
        elif source == "contacts" and kind == "line":
            clauses.append(
                "EXISTS (SELECT 1 FROM calls k WHERE k.lead_id = l.id "
                "AND k.inbound_line_id = ANY(CAST(:in_line AS uuid[])))"
            )
        elif kind == "line":
            clauses.append("c.inbound_line_id = ANY(CAST(:in_line AS uuid[]))")
        elif kind == "agent":
            clauses.append(f"{_AGENT_OF[source]} = ANY(CAST(:in_agent AS uuid[]))")
        else:
            _key_of(source, "list")
            clauses.append("cc.list_id = ANY(CAST(:in_list AS uuid[]))")
    if scope.query.where.direction is not None:
        clauses.append(f"{_key_of(source, 'direction')} = :direction")
        binds["direction"] = scope.query.where.direction
    if scope.stages:
        clauses.append(f"{_key_of(source, 'stage')} = ANY(:stages)")
        binds["stages"] = list(scope.stages)
    if scope.languages:
        clauses.append(f"{_key_of(source, 'language')} = ANY(:languages)")
        binds["languages"] = list(scope.languages)
    if scope.detail_values:
        clauses.append(f"{_key_of(source, 'detail')} = ANY(:detail_values)")
        binds["detail_values"] = list(scope.detail_values)
    if scope.query.where.outcome:
        _key_of(source, "outcome")
        clauses.append(
            "(c.outcome_tag = ANY(:tags) OR c.status = ANY(:statuses) "
            "OR lower(btrim(c.business_outcome_label)) = ANY(:labels))"
        )
        binds["tags"] = list(scope.outcome_tags)
        binds["statuses"] = list(scope.statuses)
        binds["labels"] = [label.strip().lower() for label in scope.outcome_labels]
    if scope.hours:
        clauses.append(f"{_HOUR_OF.format(at=_AT[source])} = ANY(:hours)")
        binds["hours"] = list(scope.hours)
    if scope.query.where.weekday:
        clauses.append(f"{_DOW_OF.format(at=_AT[source])} = ANY(:weekdays)")
        binds["weekdays"] = [ISO_DAY[d] for d in scope.query.where.weekday]
    return " AND ".join(clauses)


ISO_DAY: Final = {"mon": 1, "tue": 2, "wed": 3, "thu": 4, "fri": 5, "sat": 6, "sun": 7}


def statement(
    source: Source,
    dims: Sequence[Dimension],
    measures: Sequence[Measure],
    scope: Resolved,
    where: str,
) -> str:
    """One source's groups and totals. `left_out` is its rows that have no such group."""
    n = len(dims)
    k1 = key_sql(source, dims[0]) if n > 0 else "NULL::text"
    k2 = key_sql(source, dims[1]) if n > 1 else "NULL::text"
    joins = _joins(source, dims, scope)
    tries = _TRIES_SQL if "try" in dims else ""
    # A set: two measures may read the same column, and each is selected once.
    columns = "".join(sorted({_COLUMNS[m] for m in measures}))
    if source == "calls":
        flags = wanted_flags(measures)
        became = "conversion_rate" in measures
        rows = (
            f"picked AS MATERIALIZED (SELECT {_CALL_COLUMNS}, {CONNECTED_SQL} AS connected, "
            "status IN ('queued', 'ringing', 'in_progress') AS running, "
            f"{PERSON_KEY_SQL} AS person{''.join(_FLAGS[f] for f in flags)} "
            f"FROM calls WHERE {CALLS_IN_RANGE}), {_BECAME_SQL if became else ''}"
            f"keyed AS (SELECT c.*, {_IS_LEAD if became else 'false'} AS became, "
            f"{k1} AS k1, {k2} AS k2 "
            f"FROM picked c{_BECAME_JOIN if became else ''}{joins} WHERE {where}), "
            f"counted AS (SELECT *{_latest(dims) if 'cut' in flags else ''} FROM keyed)"
        )
    elif source == "leads":
        rows = (
            f"counted AS (SELECT bl.reached_goal AS at_goal, {k1} AS k1, {k2} AS k2 "
            f"FROM {BECAME_LEADS_SQL} AS bl "
            f"LEFT JOIN calls c ON c.id = bl.first_call_id{joins} "
            f"WHERE bl.became_lead_at >= :start AND bl.became_lead_at < :end AND {where})"
        )
    elif source == "contacts":
        rows = (
            f"counted AS (SELECT l.status, {k1} AS k1, {k2} AS k2 FROM leads l{joins} "
            "WHERE l.deleted_at IS NULL AND l.created_at >= :start AND l.created_at < :end "
            f"AND {where})"
        )
    else:
        rows = (
            f"counted AS (SELECT s.status, {k1} AS k1, {k2} AS k2 FROM scheduled_callbacks s "
            f"LEFT JOIN calls c ON c.id = s.source_call_id{joins} "
            "WHERE s.booked_at >= :start AND s.booked_at < :end "
            # A booking's own call is told of on its booking (`callbacks.service.list_callbacks`).
            f"AND {NOT_A_BOOKINGS_SQL} "
            f"AND (c.id IS NULL OR NOT (c.trial_call OR c.paid_test_call)) AND {where})"
        )
    return (
        f"WITH {tries}{rows} SELECT {_SELECT_KEYS[n]}, count(*) AS n{columns}, "
        f"(SELECT count(*) FROM counted WHERE NOT ({_KEPT[n]})) AS left_out "
        f"FROM counted WHERE {_KEPT[n]} GROUP BY {_GROUP_BY[n]} "
        f"ORDER BY g1 DESC, g2 DESC, n DESC LIMIT :cap"
    )


#: What a call took from the credit, as the Billing screen splits its calls by agent
#: (`billing/history._SERIES_SQL`): the debits of the stretch, each joined to its call. The ref is
#: cast in a step of its own, because under row security the cast may not run in a join's index
#: condition and each debit would read every call.
_DEBITS_SQL: Final = (
    "d AS MATERIALIZED (SELECT -e.delta AS amount, e.occurred_at, "
    f"{CALL_REF_SQL} AS call_id FROM credit_ledger e WHERE e.tenant_id = :tid "
    "AND e.occurred_at >= :start AND e.occurred_at < :end AND e.delta < 0 "
    "AND e.reason = 'usage')"
)


def spend_statement(dims: Sequence[Dimension], scope: Resolved, where: str) -> str:
    n = len(dims)
    k1 = key_sql("spend", dims[0]) if n > 0 else "NULL::text"
    k2 = key_sql("spend", dims[1]) if n > 1 else "NULL::text"
    tries = _TRIES_SQL if "try" in dims else ""
    return (
        f"WITH {tries}{_DEBITS_SQL}, counted AS (SELECT d.amount, {k1} AS k1, {k2} AS k2 "
        f"FROM d JOIN calls c ON c.id = d.call_id{_joins('spend', dims, scope)} WHERE {where}) "
        f"SELECT {_SELECT_KEYS[n]}, COALESCE(sum(amount), 0) AS n, 0 AS left_out "
        f"FROM counted WHERE {_KEPT[n]} GROUP BY {_GROUP_BY[n]} "
        f"ORDER BY g1 DESC, g2 DESC, n DESC LIMIT :cap"
    )


def wallet_statement(dims: Sequence[Dimension]) -> str:
    """Everything that left the credit, by the clock: calls, AI help, number rental and
    corrections, the five buckets of `billing/wallet` whose first four are spent."""
    n = len(dims)
    k1 = _TIME_KEYS[dims[0]].format(at="occurred_at") if n > 0 else "NULL::text"
    k2 = _TIME_KEYS[dims[1]].format(at="occurred_at") if n > 1 else "NULL::text"
    return (
        f"WITH counted AS (SELECT *, {k1} AS k1, {k2} AS k2 FROM credit_ledger "
        "WHERE tenant_id = :tid AND occurred_at >= :start AND occurred_at < :end) "
        f"SELECT {_SELECT_KEYS[n]}, {DRAWDOWN_BUCKETS_SQL} FROM counted GROUP BY {_GROUP_BY[n]}"
    )


def wanted_flags(measures: Iterable[Measure]) -> list[Flag]:
    return list(dict.fromkeys(_MEASURE_FLAGS[m] for m in measures if m in _MEASURE_FLAGS))


#: Each kind of ending the stretch's calls came to, with its job's own list of outcomes, for
#: `proof.reaches_goal` to say which are goals.
JOB_OUTCOMES_SQL: Final = (
    "SELECT j.job, j.business_outcome, "
    "CASE WHEN j.campaign_id IS NOT NULL THEN g.business_outcomes "
    "WHEN j.inbound_line_id IS NOT NULL THEN i.business_outcomes "
    "ELSE a.business_outcomes END AS list "
    "FROM (SELECT DISTINCT COALESCE(campaign_id, inbound_line_id, agent_id) AS job, campaign_id, "
    "inbound_line_id, agent_id, business_outcome FROM calls "
    f"WHERE business_outcome IS NOT NULL AND {CALLS_IN_RANGE}) j "
    "JOIN agents a ON a.id = j.agent_id LEFT JOIN campaigns g ON g.id = j.campaign_id "
    "LEFT JOIN inbound_lines i ON i.id = j.inbound_line_id"
)
NAMES_SQL: Final[dict[str, str]] = {
    "campaign": "SELECT id::text, name FROM campaigns WHERE id = ANY(CAST(:ids AS uuid[]))",
    "line": "SELECT id::text, name FROM inbound_lines WHERE id = ANY(CAST(:ids AS uuid[]))",
    "agent": "SELECT id::text, name FROM agents WHERE id = ANY(CAST(:ids AS uuid[]))",
    "list": "SELECT id::text, name FROM contact_lists WHERE id = ANY(CAST(:ids AS uuid[]))",
    # Through the account's own membership row, which row security holds; `users` has none.
    "owner": (
        "SELECT u.id::text, u.name FROM memberships m JOIN users u ON u.id = m.user_id "
        "WHERE m.tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid "
        "AND u.id = ANY(CAST(:ids AS uuid[]))"
    ),
}

__all__ = [
    "FIRST_SQL",
    "ISO_DAY",
    "JOB_OUTCOMES_SQL",
    "NAMES_SQL",
    "key_sql",
    "spend_statement",
    "statement",
    "wallet_statement",
    "wanted_flags",
    "where_sql",
]
