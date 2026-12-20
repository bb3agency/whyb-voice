"""when Meta's restriction on a client's WhatsApp ends

Revision ID: b6d1f8a3c5e7
Revises: f3a6c1e8d470
Create Date: 2026-12-20

`whatsapp_accounts.restricted_until`: the end Meta gives with a restriction
(`account_update.restriction_info.expiration`). Meta reports no end when it comes, so without it a
number restricted for three days stayed stopped for good. NULL when Meta named no end. The table's
FORCEd tenant policy covers it.

The downgrade drops it.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "b6d1f8a3c5e7"
down_revision: str | Sequence[str] | None = "f3a6c1e8d470"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "whatsapp_accounts",
        sa.Column("restricted_until", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_column("whatsapp_accounts", "restricted_until")
