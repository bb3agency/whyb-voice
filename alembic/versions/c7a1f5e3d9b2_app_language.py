"""the language an account's own screens are in

Revision ID: c7a1f5e3d9b2
Revises: d6c2e9a4b7f1
Create Date: 2026-12-27

`organizations.app_language`: English for every account, existing ones included, until its owner
chooses another on Settings. Nothing is shown by it until the `app_in_telugu` flag is on for the
account. No DML in either direction; `downgrade()` drops the column.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c7a1f5e3d9b2"
down_revision: str | Sequence[str] | None = "d6c2e9a4b7f1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CHECK = "ck_organizations_app_language_built"


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "organizations",
        sa.Column("app_language", sa.Text(), server_default="en-IN", nullable=False),
    )
    op.execute(
        f"ALTER TABLE organizations ADD CONSTRAINT {_CHECK} "
        "CHECK (app_language IN ('en-IN', 'te-IN')) NOT VALID"
    )
    op.execute(f"ALTER TABLE organizations VALIDATE CONSTRAINT {_CHECK}")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(f"ALTER TABLE organizations DROP CONSTRAINT IF EXISTS {_CHECK}")
    op.drop_column("organizations", "app_language")
