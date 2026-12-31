"""Bolna's console settings, and the spoken acknowledgements only it read, leave the store (D-1408)

Revision ID: b6d3f1a8e592
Revises: a9c3e7f5b148
Create Date: 2026-12-31 23:30:00.000000

A row saved under a key `Settings` does not declare makes every process log
`platform_config_row_unmanaged` on each config load, so the rows of these settings are deleted and
printed, as `d4e8b1c6a2f9` did. A migration rather than a console action, because the console's
revert refuses a key `Settings` does not declare. The `platform_settings` trigger bumps the config
version, so every process re-reads.

The vendor's key stays sealed in `platform_secrets`: nothing opens a name `Settings` does not hold.

The rows stay gone on the way down: the downgrade changes no schema, and the release they belong
to reads its own defaults without them.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from apps.api.db.migration_offline import execute_data_statement, is_offline

revision: str = "b6d3f1a8e592"
down_revision: str | None = "a9c3e7f5b148"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RETIRED_SQL = (
    "DELETE FROM platform_settings WHERE key LIKE 'bolna\\_%' OR key = 'call_acknowledgements'"
)


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    if is_offline():
        execute_data_statement(
            sa.text(_RETIRED_SQL), note="Deleted the retired bolna_* platform_settings rows."
        )
        return
    for key, value, by, at in (
        op.get_bind()
        .execute(
            sa.text(f"{_RETIRED_SQL} RETURNING key, value::text, updated_by::text, updated_at::text")
        )
        .all()
    ):
        print(f"retired platform_settings row {key}: value={value} updated_by={by} updated_at={at}")


def downgrade() -> None:
    """Nothing: a row under a name no code reads changes no answer."""
