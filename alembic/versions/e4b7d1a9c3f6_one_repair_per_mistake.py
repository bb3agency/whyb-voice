"""Each call mistake has its own repair in an agent's call rules, proved before it goes in (D-1156)

Revision ID: e4b7d1a9c3f6
Revises: c5a9e3f7b218
Create Date: 2026-12-19 20:00:00.000000

* `agent_speech_heals` becomes one row per TRY of one repair of one mistake of one agent. Before
  this a row was a block for several mistakes, judged and taken out together, and one block being
  watched held up every other repair. New columns: `engine` (the voice engine the try was made
  on; NULL marks a row from before this revision), `source` (the agent's own `words`, a `ready`
  rule, one the model `written`, or a `team` member's), `rule_key`, `proof` (the replay's counts)
  and `watched_from`. New states: `unproven` (the replay did not show it helps, so no caller
  heard it) and `retired` (taken out for a reason that says nothing about it).
  `uq_agent_speech_heals_watching` gives way to one repair in force per agent and mistake.
* `agent_speech_heal_scan` also returns those columns, and the rule's text except where it
  quotes the agent's own words.
* `heal_incidents.closed_reason` gains `handed_on`: a script fix that leaves its mistake to the
  next place it can be repaired in.
* `platform_call_rules`: a rule an operator accepted for every client's agents, because several
  agents make the same mistake. Platform state, no tenant, as `platform_mistake_fixes` is.

Existing rows are not changed here: their agents must be published again without them, which is
the hourly job's work (`workers/speech_heal`), done once per agent because a retired row is not
looked at again.

REVERSIBILITY. `downgrade()` puts the retired rows back in the state they were retired from
(`outcome.was`), drops the tries no caller heard, keeps one watched row per agent (the older ones
read as put back), and restores the index, the constraints and the function. Accepted platform
rules are lost; each is in the audit log.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "e4b7d1a9c3f6"
down_revision: str | None = "c5a9e3f7b218"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

HEALS = "agent_speech_heals"
RULES = "platform_call_rules"
FUNCTION = "agent_speech_heal_scan"
IN_FORCE = "uq_agent_speech_heals_in_force"
WATCHING = "uq_agent_speech_heals_watching"

_OLD_STATES = ("watching", "fixed", "rolled_back")
_STATES = (*_OLD_STATES, "unproven", "retired")
_OLD_ENDINGS = ("came_back", "worse")
_ENDINGS = (
    *_OLD_ENDINGS,
    "no_win",
    "not_reproduced",
    "not_judged",
    "no_wording",
    "engine_changed",
    "made_room",
    "by_person",
)
_SOURCES = ("words", "ready", "written", "team")


def _in(column: str, values: tuple[str, ...]) -> str:
    return f"{column} IN ({', '.join(repr(v) for v in values)})"


def _check(name: str, condition: str) -> None:
    op.execute(f"ALTER TABLE {HEALS} DROP CONSTRAINT IF EXISTS ck_{HEALS}_{name}")
    op.execute(f"ALTER TABLE {HEALS} ADD CONSTRAINT ck_{HEALS}_{name} CHECK ({condition})")


def _function(returns: str, columns: str) -> str:
    return f"""
CREATE FUNCTION {FUNCTION}(since timestamptz)
RETURNS TABLE (
    scanned_tenant_id uuid,
    heal_id uuid,
    agent_id uuid,
    agent_name text,
    kinds text[],
    state text,
    ended_because text,
    block_chars integer,
    calls_watched integer,
    applied_at timestamptz,
    settled_at timestamptz{returns}
)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    t uuid;
BEGIN
    FOR t IN SELECT o.id FROM organizations o WHERE o.deleted_at IS NULL ORDER BY 1 LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY
            SELECT t, h.id, h.agent_id, a.name::text, h.kinds, h.state, h.ended_because,
                   length(h.block)::integer, COALESCE((h.outcome->>'calls')::integer, 0),
                   h.applied_at, h.settled_at{columns}
              FROM {HEALS} h JOIN agents a ON a.id = h.agent_id
             WHERE h.applied_at >= since OR h.state IN ('watching', 'fixed');
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


_NEW_RETURNS = """,
    engine text,
    source text,
    rule_key text,
    rule text,
    proof jsonb"""
_NEW_COLUMNS = """,
                   h.engine, h.source, h.rule_key,
                   CASE WHEN h.source <> 'words' THEN h.block END, h.proof"""


INCIDENTS = "heal_incidents"
_OLD_CLOSED = (
    "retired_engine",
    "agent_gone",
    "client_closed",
    "cause_gone",
    "not_in_script",
    "duplicate",
    "by_person",
)


def _closed_reasons(values: tuple[str, ...]) -> None:
    name = f"ck_{INCIDENTS}_closed_reason_enum"
    op.execute(f"ALTER TABLE {INCIDENTS} DROP CONSTRAINT IF EXISTS {name}")
    op.execute(
        f"ALTER TABLE {INCIDENTS} ADD CONSTRAINT {name} "
        f"CHECK (closed_reason IS NULL OR {_in('closed_reason', values)})"
    )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    _closed_reasons((*_OLD_CLOSED, "handed_on"))
    op.add_column(HEALS, sa.Column("engine", sa.Text(), nullable=True))
    op.add_column(HEALS, sa.Column("source", sa.Text(), nullable=True))
    op.add_column(HEALS, sa.Column("rule_key", sa.Text(), nullable=True))
    op.add_column(HEALS, sa.Column("proof", postgresql.JSONB(), nullable=True))
    op.add_column(HEALS, sa.Column("watched_from", sa.DateTime(timezone=True), nullable=True))
    _check("state_enum", _in("state", _STATES))
    _check("ended_because_enum", f"ended_because IS NULL OR {_in('ended_because', _ENDINGS)}")
    _check("settled_iff", "(state <> 'watching') = (settled_at IS NOT NULL)")
    op.execute(f"ALTER TABLE {HEALS} DROP CONSTRAINT IF EXISTS ck_{HEALS}_ended_iff_rolled_back")
    _check("ended_iff_out", "(state NOT IN ('watching', 'fixed')) = (ended_because IS NOT NULL)")
    _check("source_enum", f"source IS NULL OR {_in('source', _SOURCES)}")
    _check(
        "one_mistake_a_try",
        "engine IS NULL OR (cardinality(kinds) = 1 AND source IS NOT NULL "
        "AND rule_key IS NOT NULL)",
    )
    op.drop_index(WATCHING, table_name=HEALS)
    op.execute(
        f"CREATE UNIQUE INDEX {IN_FORCE} ON {HEALS} (agent_id, (kinds[1])) "
        "WHERE state IN ('watching', 'fixed') AND engine IS NOT NULL"
    )
    op.execute(f"DROP FUNCTION {FUNCTION}(timestamptz)")
    op.execute(_function(_NEW_RETURNS, _NEW_COLUMNS))
    op.create_table(
        RULES,
        sa.Column("id", sa.UUID(as_uuid=True), primary_key=True),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("rule", sa.Text(), nullable=False),
        sa.Column("proof", postgresql.JSONB(), nullable=False),
        sa.Column(
            "accepted_by",
            sa.UUID(as_uuid=True),
            sa.ForeignKey("admin_users.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        sa.Column(
            "accepted_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
        ),
        sa.Column(
            "retired_by",
            sa.UUID(as_uuid=True),
            sa.ForeignKey("admin_users.id", ondelete="RESTRICT"),
            nullable=True,
        ),
        sa.Column("retired_at", sa.DateTime(timezone=True), nullable=True),
        sa.CheckConstraint("length(btrim(rule)) > 0", name=op.f(f"ck_{RULES}_rule_present")),
        sa.CheckConstraint(
            "(retired_by IS NULL) = (retired_at IS NULL)", name=op.f(f"ck_{RULES}_retired_by_iff")
        ),
    )
    op.create_index(
        f"uq_{RULES}_in_force",
        RULES,
        ["kind"],
        unique=True,
        postgresql_where=sa.text("retired_at IS NULL"),
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(
        f"UPDATE {INCIDENTS} SET closed_reason = 'not_in_script' WHERE closed_reason = 'handed_on'"
    )
    _closed_reasons(_OLD_CLOSED)
    op.drop_index(f"uq_{RULES}_in_force", table_name=RULES)
    op.drop_table(RULES)
    op.execute(f"DROP FUNCTION {FUNCTION}(timestamptz)")
    op.execute(_function("", ""))
    op.execute(f"DROP INDEX {IN_FORCE}")
    op.execute(f"ALTER TABLE {HEALS} DROP CONSTRAINT IF EXISTS ck_{HEALS}_one_mistake_a_try")
    op.execute(f"ALTER TABLE {HEALS} DROP CONSTRAINT IF EXISTS ck_{HEALS}_source_enum")
    op.execute(f"ALTER TABLE {HEALS} DROP CONSTRAINT IF EXISTS ck_{HEALS}_ended_iff_out")
    # Every tenant's rows: FORCE RLS binds the owner too, so it is lifted inside this transaction.
    op.execute(f"ALTER TABLE {HEALS} NO FORCE ROW LEVEL SECURITY")
    op.execute(f"DELETE FROM {HEALS} WHERE state = 'unproven'")
    op.execute(
        f"UPDATE {HEALS} SET state = COALESCE(outcome->>'was', 'rolled_back'), "
        "ended_because = CASE WHEN outcome->>'was' IN ('watching', 'fixed') THEN NULL "
        "ELSE 'came_back' END, settled_at = CASE WHEN outcome->>'was' = 'watching' THEN NULL "
        "ELSE settled_at END WHERE state = 'retired'"
    )
    op.execute(
        f"UPDATE {HEALS} SET ended_because = 'came_back' "
        f"WHERE ended_because IS NOT NULL AND NOT ({_in('ended_because', _OLD_ENDINGS)})"
    )
    op.execute(
        f"UPDATE {HEALS} h SET state = 'rolled_back', ended_because = 'came_back', "
        f"settled_at = now() WHERE state = 'watching' AND EXISTS (SELECT 1 FROM {HEALS} n "
        "WHERE n.agent_id = h.agent_id AND n.state = 'watching' "
        "AND (n.applied_at, n.id) > (h.applied_at, h.id))"
    )
    op.execute(f"ALTER TABLE {HEALS} FORCE ROW LEVEL SECURITY")
    _check("state_enum", _in("state", _OLD_STATES))
    _check("ended_because_enum", f"ended_because IS NULL OR {_in('ended_because', _OLD_ENDINGS)}")
    _check("settled_iff", "(state IN ('fixed', 'rolled_back')) = (settled_at IS NOT NULL)")
    _check("ended_iff_rolled_back", "(state = 'rolled_back') = (ended_because IS NOT NULL)")
    op.create_index(
        WATCHING,
        HEALS,
        ["agent_id"],
        unique=True,
        postgresql_where=sa.text("state = 'watching'"),
    )
    for column in ("watched_from", "proof", "rule_key", "source", "engine"):
        op.drop_column(HEALS, column)
