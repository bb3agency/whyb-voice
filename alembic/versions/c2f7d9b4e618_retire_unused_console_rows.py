"""Retire the console rows of settings that left `Settings` (31 Dec 2026, D-1406)

Revision ID: c2f7d9b4e618
Revises: a9c3e7f5b148
Create Date: 2026-12-31 23:00:00.000000

A row saved under a key `Settings` does not declare would make every process log
`platform_config_row_unmanaged` on each config load, so it is deleted and printed, as
`d9e2b4f7a160` did. A saved `retrieval_provider` of `supermemory` is no longer a value that
setting takes: it becomes `pgvector`, our own database, which that choice already fell back to.

A migration rather than a console action, because the console's revert refuses a key `Settings`
does not declare. The `platform_settings` trigger bumps the config version, so every process
re-reads. `platform_secrets` is not touched: a stored credential no field declares is never
opened (`ops/secret_service.resolve_secrets`).

The downgrade leaves the rows gone: it changes no schema, and the release before reads its own
defaults without them.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from apps.api.db.migration_offline import execute_data_statement, is_offline

revision: str = "c2f7d9b4e618"
down_revision: str | None = "a9c3e7f5b148"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

RETIRED_KEYS = (
    "number_provider",
    "pe_verification_max_age_days",
    "public_quality_page_enabled",
    "retrieval_shadow_arm",
    "retrieval_shadow_tenant_ids",
    "supermemory_base_url",
    "supermemory_embedding_model",
)

_PROVIDER_SQL = (
    "UPDATE platform_settings SET value = to_jsonb('pgvector'::text) "
    "WHERE key = 'retrieval_provider' AND value = to_jsonb('supermemory'::text)"
)


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    execute_data_statement(
        sa.text(_PROVIDER_SQL), note="A knowledge store of `supermemory` is now our own database."
    )
    for key in RETIRED_KEYS:
        if is_offline():
            execute_data_statement(
                sa.text(f"DELETE FROM platform_settings WHERE key = '{key}'"),
                note="Deleted a retired platform_settings row.",
            )
            continue
        removed = (
            op.get_bind()
            .execute(
                sa.text(
                    "DELETE FROM platform_settings WHERE key = :key "
                    "RETURNING value::text, updated_by::text, updated_at::text"
                ),
                {"key": key},
            )
            .first()
        )
        if removed is not None:
            print(
                f"retired platform_settings row {key}: value={removed[0]} "
                f"updated_by={removed[1]} updated_at={removed[2]}"
            )


def downgrade() -> None:
    pass
