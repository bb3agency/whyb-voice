"""How a call can end belongs to its campaign or Inbound line (D-1226), not to its agent.

Revision ID: c8e2a5d7f190
Revises: b7e4d1c9a583
Create Date: 2026-12-26

Every campaign and line takes a copy of its agent's list, archived ones too, so no call reads
differently after the release than before it. A job whose agent had no list of its own stays NULL
and gets its own draft at its next saved script or call. The agents' columns stay, read only for
a call of no job, and a later release drops them (hard rule 8).

DOWNGRADE drops the copies: the release before reads the agent's list, which is still there.
"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision = "c8e2a5d7f190"
down_revision = "b7e4d1c9a583"
branch_labels = None
depends_on = None

#: `whyb_shared.business_outcomes.MAX_BUSINESS_OUTCOMES`, frozen at this revision.
_MAX_OUTCOMES = 8
#: `agents.models.BUSINESS_OUTCOMES_DRAFT_STATES`, frozen at this revision.
_DRAFT_STATES = ("queued", "running", "done", "failed", "skipped")
_TABLES = ("campaigns", "inbound_lines")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for table in _TABLES:
        op.add_column(
            table,
            sa.Column("business_outcomes", postgresql.JSONB(astext_type=sa.Text()), nullable=True),
        )
        op.add_column(table, sa.Column("business_outcomes_draft", sa.Text(), nullable=True))
        op.add_column(
            table,
            sa.Column("business_outcomes_draft_at", sa.DateTime(timezone=True), nullable=True),
        )
        op.create_check_constraint(
            op.f(f"ck_{table}_business_outcomes_shape"),
            table,
            "business_outcomes IS NULL OR (jsonb_typeof(business_outcomes) = 'array' "
            f"AND jsonb_array_length(business_outcomes) <= {_MAX_OUTCOMES})",
        )
        op.create_check_constraint(
            op.f(f"ck_{table}_business_outcomes_draft_enum"),
            table,
            f"business_outcomes_draft IS NULL OR business_outcomes_draft IN {_DRAFT_STATES!r}",
        )
    # The migration role owns the tables and is held by FORCE like everyone else; the policy
    # stands and is forced again in this transaction.
    for table in ("agents", *_TABLES):
        op.execute(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY")
    for table in _TABLES:
        op.execute(
            f"UPDATE {table} j SET business_outcomes = a.business_outcomes, "
            "business_outcomes_draft = 'done', business_outcomes_draft_at = now() "
            "FROM agents a WHERE a.id = j.agent_id AND a.business_outcomes IS NOT NULL"
        )
    for table in ("agents", *_TABLES):
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for table in _TABLES:
        op.drop_constraint(op.f(f"ck_{table}_business_outcomes_draft_enum"), table, type_="check")
        op.drop_constraint(op.f(f"ck_{table}_business_outcomes_shape"), table, type_="check")
        op.drop_column(table, "business_outcomes_draft_at")
        op.drop_column(table, "business_outcomes_draft")
        op.drop_column(table, "business_outcomes")
