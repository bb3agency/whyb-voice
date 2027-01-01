"""The settings of a second language-model provider, and of a client's model choice, leave the store (D-1411)

Revision ID: f3a8d1c6b7e2
Revises: e5b9c3d7a1f4
Create Date: 2027-01-01 02:30:00.000000

A row saved under a key `Settings` does not declare makes every process log
`platform_config_row_unmanaged` on each config load, so the rows of these settings are deleted and
printed, the key and when it was saved and not the value, as `e5b9c3d7a1f4` did.
`platform_llm_model` is among them: it only ever said whose model the dashboard's writing help ran
on, and there is one provider now; which of its models answers is `copilot_fast_model`.

Nothing else is touched. The columns `agents.llm_model` and `organizations.default_llm_model` and
their checks stay and nothing reads them to choose a model; `plans.llm_model_surcharge` is read for
past months; recorded prices and data-use attestations are records; a key for either company would
stay sealed in `platform_secrets`, and nothing opens a name `Settings` does not hold.

The downgrade changes no schema, and the release it belongs to reads its own defaults without
the rows.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from apps.api.db.migration_offline import execute_data_statement, is_offline

revision: str = "f3a8d1c6b7e2"
down_revision: str | None = "e5b9c3d7a1f4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RETIRED_SQL = (
    "DELETE FROM platform_settings WHERE key LIKE 'azure\\_openai\\_%' "
    "OR key IN ('copilot_azure_fallback', 'llm_tier_plus_model', 'llm_tier_pro_model', "
    "'llm_tier_standard_model', 'platform_llm_model')"
)


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    if is_offline():
        execute_data_statement(
            sa.text(_RETIRED_SQL),
            note="Deleted the retired azure_openai_*, llm_tier_* and platform_llm_model rows.",
        )
        return
    for key, at in (
        op.get_bind().execute(sa.text(f"{_RETIRED_SQL} RETURNING key, updated_at::text")).all()
    ):
        print(f"retired platform_settings row {key}, last saved {at}")


def downgrade() -> None:
    """Nothing to undo: no schema changed, and a deleted row is a setting back at its default."""
