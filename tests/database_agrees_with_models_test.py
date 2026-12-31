"""The migrated database and the ORM models hold one list and one limit for each column.

A CHECK is written twice: in the migration that Postgres enforces, and on the model the code
reads its lists from. A value the code gained and the CHECK did not is a write that fails in
production and nowhere before it; a limit that differs refuses what a form allowed. Postgres
rewrites a CHECK's text, so this compares what the two must share: the quoted values and the
numbers inside each constraint of one name, and each column's nullability and plain default.
"""

from __future__ import annotations

import re
from typing import Any, get_args

import pytest
from apps.api.agents.call_outcomes_routes import DraftState
from apps.api.agents.reconciliation import DRIFT_STATES
from apps.api.agents.service import INBOUND_SILENCE_REASONS
from apps.api.agents.verification import StoredVerifyState
from apps.api.agents.voices import GENDER_TAGS, TONE_TAGS
from apps.api.billing.cost_attestations import COST_SUBJECTS
from apps.api.billing.engine_minutes import ENGINE_RATE_KEYS, PRICED_RATE_KEYS
from apps.api.db.registry import Base
from apps.api.db.session import untenanted_session
from apps.api.notifications.preferences import GatedChannel
from sqlalchemy import CheckConstraint, text
from whyb_shared.extraction import RefusalReason

#: Values only old rows hold: the database keeps taking them and the code no longer writes them.
RETIRED: dict[str, frozenset[str]] = {
    "ck_agents_engine_enum": frozenset({"cartesia", "thinnest", "bolna"})
}

#: The database's name for a rule the model names differently.
NAMED_IN_THE_DATABASE: dict[str, str] = {
    "ck_carrier_compliance_applications_accepted_names_the_carriers_id": (
        "ck_carrier_compliance_applications_accepted_names_the_c_cdd2"
    ),
    "ck_carrier_compliance_applications_submitted_names_its_documents": (
        "ck_carrier_compliance_applications_submitted_names_its__3734"
    ),
    "ck_platform_state_tm_active_is_identified": (
        "ck_platform_state_active_tm_registration_names_itself"
    ),
    "ck_platform_state_tm_status_enum": "ck_platform_state_tm_registration_enum",
    "ck_processor_erasure_tasks_emailed_after_claim": "emailed_after_claim",
    "ck_recording_erasure_holds_one_owning_erasure": "ck_recording_hold_one_owner",
    "ck_retention_worklist_retention_worklist_reason_enum": "ck_retention_worklist_reason_enum",
}


def _values(definition: str) -> frozenset[str]:
    quoted = re.findall(r"'((?:[^']|'')*)'", definition)
    return frozenset(re.sub(r"^(\d\d:\d\d):00$", r"\1", value) for value in quoted)


def _numbers(definition: str) -> frozenset[str]:
    bare = re.sub(r"'(?:[^']|'')*'", " ", definition)
    bare = re.sub(r"::\s*[a-z_ ]+(?:\(\d+(?:,\d+)?\))?", " ", bare)
    return frozenset(re.findall(r"(?<![\w.])\d+(?:\.\d+)?(?![\w.])", bare))


def _model_checks() -> dict[tuple[str, str], str]:
    found: dict[tuple[str, str], str] = {}
    for table in Base.metadata.tables.values():
        for rule in table.constraints:
            if isinstance(rule, CheckConstraint) and rule.name:
                found[(table.name, str(rule.name))] = str(rule.sqltext)
    return found


async def _rows(sql: str) -> list[Any]:
    async with untenanted_session() as session:
        return list((await session.execute(text(sql))).all())


async def _database_checks() -> dict[tuple[str, str], str]:
    rows = await _rows(
        "SELECT k.relname, c.conname, pg_get_constraintdef(c.oid) FROM pg_constraint c "
        "JOIN pg_class k ON k.oid = c.conrelid JOIN pg_namespace n ON n.oid = c.connamespace "
        "WHERE n.nspname = 'public' AND c.contype = 'c'"
    )
    return {(str(t), str(n)): str(d) for t, n, d in rows}


def _in_database(
    key: tuple[str, str], database: dict[tuple[str, str], str]
) -> tuple[str, str] | None:
    """The database's name for a model's constraint: the same, the same with the naming
    convention's prefix once more or once less (early migrations doubled it), or the one
    `NAMED_IN_THE_DATABASE` gives."""
    table, name = key
    prefix = f"ck_{table}_"
    once = name.replace(prefix + prefix, prefix)
    # Postgres cuts an identifier at 63 characters.
    for candidate in (name, once, prefix + once, NAMED_IN_THE_DATABASE.get(name, name)):
        if (table, candidate[:63]) in database:
            return table, candidate[:63]
    return None


async def test_every_check_on_a_model_is_the_database_s() -> None:
    database = await _database_checks()
    models = _model_checks()
    assert len(models) > 500, "the premise: the models' CHECKs were found"
    missing, differ = [], []
    for key, ours in sorted(models.items()):
        at = _in_database(key, database)
        if at is None:
            missing.append(key)
            continue
        theirs = database[at]
        if _values(theirs) - RETIRED.get(at[1], frozenset()) != _values(ours):
            differ.append((key, sorted(_values(ours) ^ _values(theirs))))
        elif _numbers(theirs) != _numbers(ours):
            differ.append((key, sorted(_numbers(ours) ^ _numbers(theirs))))
    assert missing == [], "a model states a rule the database does not enforce"
    assert differ == []


async def test_every_column_s_plain_default_and_null_rule_is_the_database_s() -> None:
    rows = await _rows(
        "SELECT table_name, column_name, is_nullable, column_default "
        "FROM information_schema.columns WHERE table_schema = 'public'"
    )
    database = {(str(t), str(c)): (str(n) == "YES", d) for t, c, n, d in rows}
    differ = []
    for table in Base.metadata.tables.values():
        for column in table.columns:
            nullable, default = database[(table.name, column.name)]
            if nullable != bool(column.nullable):
                differ.append((table.name, column.name, "null"))
            ours = getattr(column.server_default, "arg", None)
            if isinstance(ours, str) and default is not None:
                plain = re.sub(r"::[a-z ]+(\[\])?$", "", str(default))
                if _values(f"'{plain.strip(chr(39))}'") != _values(f"'{ours}'"):
                    differ.append((table.name, column.name, ours, plain))
    assert differ == []


#: A CHECK only the migrations state, and the code's list of what it writes there. The database
#: may keep more (a retired value on old rows) and never less.
WRITTEN: list[tuple[str, str, Any]] = [
    ("agents", "live_verify_state", get_args(StoredVerifyState)),
    ("agents", "inbound_silence_reason", INBOUND_SILENCE_REASONS),
    ("engine_agent_routes", "drift_state", DRIFT_STATES),
    ("engine_agent_routes", "engine_rate_key", ENGINE_RATE_KEYS),
    ("platform_engine_minute_prices", "rate_key", PRICED_RATE_KEYS),
    ("platform_cost_attestations", "subject", COST_SUBJECTS),
    ("platform_voice_catalog", "tone_tags", TONE_TAGS),
    ("platform_voice_catalog", "gender_tag", GENDER_TAGS),
    ("calls", "refusal_reason", get_args(RefusalReason)),
    ("campaigns", "step_outcomes_state", get_args(DraftState)),
    ("inbound_lines", "step_outcomes_state", get_args(DraftState)),
    ("notification_deliveries", "channel", get_args(GatedChannel)),
]


@pytest.mark.parametrize(("table", "column", "written"), WRITTEN, ids=lambda v: str(v)[:40])
async def test_the_database_takes_every_value_the_code_writes(
    table: str, column: str, written: Any
) -> None:
    named = re.compile(rf"\b{column}\b")
    rules = [
        _values(rule)
        for (t, _), rule in (await _database_checks()).items()
        if t == table and named.search(rule) and len(_values(rule)) > 1
    ]
    assert rules, f"no list is stated for {table}.{column}"
    assert written, "the premise: the code's list was read"
    assert any(set(written) <= rule for rule in rules)


@pytest.mark.parametrize(
    ("definition", "values", "numbers"),
    [
        (
            "CHECK ((a = ANY (ARRAY['x'::text, 'y'::text])) AND (b <= 60))",
            frozenset({"x", "y"}),
            frozenset({"60"}),
        ),
        ("n BETWEEN 0 AND (1000)::numeric(12,4)", frozenset(), frozenset({"0", "1000"})),
    ],
)
def test_the_reading_of_a_check(
    definition: str, values: frozenset[str], numbers: frozenset[str]
) -> None:
    assert (_values(definition), _numbers(definition)) == (values, numbers)
