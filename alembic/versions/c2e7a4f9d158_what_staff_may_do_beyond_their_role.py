"""what an owner lets their staff do beyond the staff role

Revision ID: c2e7a4f9d158
Revises: b9d3f6a1c827
Create Date: 2026-12-28

`organizations.staff_may_place_calls` and `staff_may_play_recordings` (`tenancy/staff_switches.py`,
D-1305), both false for every account, so nobody gains anything by this migration. `downgrade()`
drops them and staff are back to their role.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c2e7a4f9d158"
down_revision: str | Sequence[str] | None = "b9d3f6a1c827"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLUMNS = ("staff_may_place_calls", "staff_may_play_recordings")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for name in _COLUMNS:
        op.add_column(
            "organizations",
            sa.Column(name, sa.Boolean(), nullable=False, server_default=sa.false()),
        )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for name in reversed(_COLUMNS):
        op.drop_column("organizations", name)
