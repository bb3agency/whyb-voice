"""An announcement has a headline (D-1228): the few words that stand first on the client's one line.

Revision ID: b7e4d1c9a583
Revises: f3a9c1d7e584
Create Date: 2026-12-26

"""

from __future__ import annotations

import sqlalchemy as sa
from alembic import op

revision = "b7e4d1c9a583"
down_revision = "f3a9c1d7e584"
branch_labels = None
depends_on = None


def upgrade() -> None:
    op.add_column("platform_announcements", sa.Column("headline", sa.Text(), nullable=True))
    op.create_check_constraint(
        op.f("ck_platform_announcements_headline_length"),
        "platform_announcements",
        "headline IS NULL OR char_length(headline) BETWEEN 1 AND 32",
    )


def downgrade() -> None:
    op.drop_constraint(
        op.f("ck_platform_announcements_headline_length"), "platform_announcements", type_="check"
    )
    op.drop_column("platform_announcements", "headline")
