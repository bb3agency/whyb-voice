"""Exotel's and Gnani's console settings leave the store, and Gnani's voices are withdrawn (D-1409)

Revision ID: e5b9c3d7a1f4
Revises: c7e4a2b9f603
Create Date: 2026-12-31 23:58:00.000000

A row saved under a key `Settings` does not declare makes every process log
`platform_config_row_unmanaged` on each config load, so the rows of these settings are deleted and
printed, the key and when it was saved and not the value, as `b6d3f1a8e592` did. A key either
company gave us would stay sealed in `platform_secrets`: nothing opens a name `Settings` does not
hold.

Gnani's voices in `platform_voice_catalog` are stamped `withdrawn_at`, which is how a voice gone on
every engine is withdrawn: nobody is offered one, and an agent or an old version that names one
still reads its name. The rows are not deleted.

On the way down the voices are listed again; the release this belongs to lists them itself on its
next sync. The settings stay gone: the downgrade changes no schema, and that release reads its own
defaults without them.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from apps.api.db.migration_offline import execute_data_statement, is_offline

revision: str = "e5b9c3d7a1f4"
down_revision: str | None = "c7e4a2b9f603"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RETIRED_SQL = (
    "DELETE FROM platform_settings WHERE key = 'carrier' OR key LIKE 'exotel\\_%' "
    "OR key LIKE 'gnani\\_%'"
)
_WITHDRAW_SQL = (
    "UPDATE platform_voice_catalog SET withdrawn_at = now() "
    "WHERE provider = 'gnani' AND withdrawn_at IS NULL"
)
_LISTED_SQL = "UPDATE platform_voice_catalog SET withdrawn_at = NULL WHERE provider = 'gnani'"


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    if is_offline():
        execute_data_statement(
            sa.text(_RETIRED_SQL),
            note="Deleted the retired carrier, exotel_* and gnani_* platform_settings rows.",
        )
        execute_data_statement(sa.text(_WITHDRAW_SQL), note="Withdrew Gnani's voices.")
        return
    for key, at in (
        op.get_bind().execute(sa.text(f"{_RETIRED_SQL} RETURNING key, updated_at::text")).all()
    ):
        print(f"retired platform_settings row {key}, last saved {at}")
    print(f"withdrew {op.get_bind().execute(sa.text(_WITHDRAW_SQL)).rowcount} Gnani voice(s)")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    if is_offline():
        execute_data_statement(sa.text(_LISTED_SQL), note="Listed Gnani's voices again.")
        return
    op.execute(_LISTED_SQL)
