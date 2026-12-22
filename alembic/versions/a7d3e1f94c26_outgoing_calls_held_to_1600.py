"""an operator's answer on whether a client may call out only from a 1600 number (D-1181)

Revision ID: a7d3e1f94c26
Revises: e4b9c2d7a615
Create Date: 2026-12-23 04:00:00.000000

`organizations.calls_from_1600_only` with its reason and time. NULL, which every existing
account gets, means nobody has checked and the business type decides
(`compliance/regulated_caller.py`). An answer always carries its reason.

`organizations` already carries its row-level security policy; three nullable columns add
none and rewrite nothing. DOWNGRADE drops them: every account follows its business type.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a7d3e1f94c26"
down_revision: str | None = "e4b9c2d7a615"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CHECK = "ck_organizations_calls_from_1600_answered"


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column("organizations", sa.Column("calls_from_1600_only", sa.Boolean(), nullable=True))
    op.add_column("organizations", sa.Column("calls_from_1600_reason", sa.Text(), nullable=True))
    op.add_column(
        "organizations",
        sa.Column("calls_from_1600_set_at", sa.DateTime(timezone=True), nullable=True),
    )
    op.execute(
        f"ALTER TABLE organizations ADD CONSTRAINT {_CHECK} CHECK "
        "((calls_from_1600_only IS NULL) = (calls_from_1600_reason IS NULL) "
        "AND (calls_from_1600_only IS NULL) = (calls_from_1600_set_at IS NULL)) NOT VALID"
    )
    op.execute(f"ALTER TABLE organizations VALIDATE CONSTRAINT {_CHECK}")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(f"ALTER TABLE organizations DROP CONSTRAINT IF EXISTS {_CHECK}")
    op.drop_column("organizations", "calls_from_1600_set_at")
    op.drop_column("organizations", "calls_from_1600_reason")
    op.drop_column("organizations", "calls_from_1600_only")
