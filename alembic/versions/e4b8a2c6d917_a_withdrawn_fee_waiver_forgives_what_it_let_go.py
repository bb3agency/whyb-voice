"""a withdrawn fee waiver forgives the fees raised until then

Revision ID: e4b8a2c6d917
Revises: a1f7c3e8d592
Create Date: 2026-12-28

`organizations.platform_fee_forgiven_before`: the moment an operator took a client's platform fee
waiver back (`billing/platform_fee.forgiven`). NULL for everybody until one is taken back. No DML in
either direction; `downgrade()` drops the column, and such fees are owed again.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e4b8a2c6d917"
down_revision: str | Sequence[str] | None = "a1f7c3e8d592"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "organizations",
        sa.Column("platform_fee_forgiven_before", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_column("organizations", "platform_fee_forgiven_before")
