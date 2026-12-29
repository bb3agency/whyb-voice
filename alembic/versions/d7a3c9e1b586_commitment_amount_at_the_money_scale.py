"""a commitment's monthly amount at the scale of every other billing amount

Revision ID: d7a3c9e1b586
Revises: c5d1a8e3f724
Create Date: 2026-12-29

`commitment_events.monthly_inr` was made at two decimals; every amount in the billing schema has
four, so that one quantum (`billing.rates.MONEY_Q`) serves them all. Widening the scale changes no
stored value.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d7a3c9e1b586"
down_revision: str | Sequence[str] | None = "c5d1a8e3f724"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.alter_column(
        "commitment_events",
        "monthly_inr",
        existing_type=sa.Numeric(14, 2),
        type_=sa.Numeric(12, 4),
        existing_nullable=True,
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.alter_column(
        "commitment_events",
        "monthly_inr",
        existing_type=sa.Numeric(12, 4),
        type_=sa.Numeric(14, 2),
        existing_nullable=True,
    )
