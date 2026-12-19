"""an account whose "save our number" message changed hands is told so (D-1159)

Revision ID: f3a6c1e8d470
Revises: d5b8e1f3a962
Create Date: 2026-12-20

`organizations.save_number_moved_at`: when this account's "save our number" message moved from WHYB
Voice's WhatsApp to the client's own (D-1152), for an account that had it switched on at that
moment. NULL for every other account, and again once its owner says they have read that Meta now
charges them for it, or uses the switch.

The downgrade drops it.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op
from apps.api.db.migration_offline import execute_data_statement

revision: str = "f3a6c1e8d470"
down_revision: str | Sequence[str] | None = "d5b8e1f3a962"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "organizations",
        sa.Column("save_number_moved_at", sa.DateTime(timezone=True), nullable=True),
    )
    # The migration role is not exempt from a FORCE'd policy: without this it would mark nobody.
    op.execute("ALTER TABLE organizations NO FORCE ROW LEVEL SECURITY")
    execute_data_statement(
        sa.text(
            "UPDATE organizations SET save_number_moved_at = now() WHERE save_number_message_enabled"
        ),
        note="Marked the accounts that had the save-our-number message on.",
    )
    op.execute("ALTER TABLE organizations FORCE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_column("organizations", "save_number_moved_at")
