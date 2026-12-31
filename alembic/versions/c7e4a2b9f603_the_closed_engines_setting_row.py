"""The list of engines that were gone leaves the store (D-1408)

Revision ID: c7e4a2b9f603
Revises: b6d3f1a8e592
Create Date: 2026-12-31 23:55:00.000000

`closed_engines` kept us from asking an engine whose key was still saved. No engine it could name is
in this release, so the setting is gone, and a row saved under a key `Settings` does not declare
makes every process log `platform_config_row_unmanaged` on each config load. The row is deleted and
printed, as `b6d3f1a8e592` did for its own: the key and when it was saved, not the value.

It stays gone on the way down: the release it belongs to holds no key of an engine it could name.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from apps.api.db.migration_offline import execute_data_statement, is_offline

revision: str = "c7e4a2b9f603"
down_revision: str | None = "b6d3f1a8e592"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RETIRED_SQL = "DELETE FROM platform_settings WHERE key = 'closed_engines'"


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    if is_offline():
        execute_data_statement(
            sa.text(_RETIRED_SQL), note="Deleted the retired closed_engines platform_settings row."
        )
        return
    for key, at in (
        op.get_bind().execute(sa.text(f"{_RETIRED_SQL} RETURNING key, updated_at::text")).all()
    ):
        print(f"retired platform_settings row {key}, last saved {at}")


def downgrade() -> None:
    """Nothing: a row under a name no code reads changes no answer."""
