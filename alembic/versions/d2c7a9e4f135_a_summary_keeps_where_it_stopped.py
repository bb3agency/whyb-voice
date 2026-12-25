"""organizations: the instant the last daily summary covered up to

Revision ID: d2c7a9e4f135
Revises: b8e4d2a6f713
Create Date: 2026-12-25 23:20:00.000000

`owner_digest_sent_on` is a day. A morning summary covers its day whole and an evening one only
to 8:55 pm, so a client who changed between them got the hours in between twice. Nullable and
not filled in: a client without one starts from the day, as before, until their next summary.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d2c7a9e4f135"
down_revision: str | None = "b8e4d2a6f713"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "organizations",
        sa.Column("owner_digest_covered_to", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_column("organizations", "owner_digest_covered_to")
