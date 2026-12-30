"""the Agents page's totals read an index of the calls, and not the calls

Revision ID: b8d2f6a1c3e5
Revises: a4e7c2d9b6f1
Create Date: 2026-12-30 20:30:00.000000

`agents/routes` counts every call a business ever took, by agent and outcome. The five columns it
reads are all in this index, so a page of 200,000 calls reads some 4,700 blocks and not 75,000.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b8d2f6a1c3e5"
down_revision: str | None = "a4e7c2d9b6f1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_INDEX = "ix_calls_agent_outcomes"


def upgrade() -> None:
    # Writes to `calls` wait while it builds: seconds at today's size, and a deploy that cannot
    # have the lock at once fails before it changes anything.
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_index(
        _INDEX,
        "calls",
        ["tenant_id", "agent_id", "outcome_tag"],
        postgresql_include=["direction", "status", "started_at", "created_at"],
        postgresql_where=sa.text("forwarding_test_id IS NULL"),
    )


def downgrade() -> None:
    op.drop_index(_INDEX, table_name="calls")
