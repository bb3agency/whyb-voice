"""a number that stays under our own papers says so (D-1126, amended 26 Dec 2026)

Revision ID: c5d8f1a2b6e4
Revises: a7e3c9d15b42
Create Date: 2026-12-26

`phone_numbers.in_our_name`: rented on our main account under WHYB Voice's own documents though
its business has accepted ones of its own, because moving it into the business's sub-account
cannot be undone and nobody has pressed for it. False for every number there is: the reading of a
business's papers (`campaigns/new_number_papers`) sets it.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c5d8f1a2b6e4"
down_revision: str | Sequence[str] | None = "a7e3c9d15b42"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "phone_numbers",
        sa.Column("in_our_name", sa.Boolean(), server_default=sa.text("false"), nullable=False),
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_column("phone_numbers", "in_our_name")
