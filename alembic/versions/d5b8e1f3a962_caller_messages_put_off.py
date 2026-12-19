"""messages to callers that wait for morning, and what Meta last said about a number (D-1152)

Revision ID: d5b8e1f3a962
Revises: a4d7c2e9f156
Create Date: 2026-12-20

1. `save_number_messages`: the `scheduled` status and `due_at`, for a message put off until the
   calling hours open. The missed-call message keeps the same two facts in its `lead_events` row.
2. `lead_events`: a partial index over the few missed-call rows still open, which the hourly sweep
   reads for every client.
3. `whatsapp_accounts`: `send_block_at`, when Meta said the number cannot send, so a message
   delivered after it clears the code; `pin_set_at`, when we last set the number's PIN, so Meta's
   report of our own change is not alarmed as somebody else's.
4. The `platform_settings` row under `whatsapp_message_inr`, which `Settings` no longer declares.
   A leftover row stops nothing: `platform_config` skips it with a log line at every refresh.

The downgrade closes a message still waiting as `refused`, and does not restore the settings row:
earlier code reads a missing row as "no price attested".
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op
from apps.api.db.migration_offline import execute_data_statement

revision: str = "d5b8e1f3a962"
down_revision: str | Sequence[str] | None = "a4d7c2e9f156"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

SAVES = "save_number_messages"
ACCOUNTS = "whatsapp_accounts"
OPEN_INDEX = "ix_lead_events_caller_message_open"
BEFORE = ("queued", "sent", "refused", "failed", "not_delivered")


def _saves_status(values: tuple[str, ...]) -> None:
    op.execute(f"ALTER TABLE {SAVES} DROP CONSTRAINT ck_{SAVES}_status_enum")
    op.execute(
        f"ALTER TABLE {SAVES} ADD CONSTRAINT ck_{SAVES}_status_enum CHECK (status IN {values!r})"
    )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(SAVES, sa.Column("due_at", sa.DateTime(timezone=True), nullable=True))
    _saves_status((*BEFORE, "scheduled"))
    op.create_index(
        OPEN_INDEX,
        "lead_events",
        ["tenant_id"],
        postgresql_where=sa.text(
            "type = 'notification' AND payload->>'kind' = 'campaign_escalation' "
            "AND payload->>'status' IN ('sending', 'scheduled')"
        ),
    )
    op.add_column(ACCOUNTS, sa.Column("send_block_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column(ACCOUNTS, sa.Column("pin_set_at", sa.DateTime(timezone=True), nullable=True))
    execute_data_statement(
        sa.text("DELETE FROM platform_settings WHERE key = 'whatsapp_message_inr'"),
        note="Deleted the retired platform_settings row.",
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_column(ACCOUNTS, "pin_set_at")
    op.drop_column(ACCOUNTS, "send_block_at")
    op.drop_index(OPEN_INDEX, table_name="lead_events")
    # The migration role is not exempt from a FORCE'd policy.
    op.execute(f"ALTER TABLE {SAVES} NO FORCE ROW LEVEL SECURITY")
    op.execute(f"UPDATE {SAVES} SET status = 'refused' WHERE status = 'scheduled'")
    op.execute(f"ALTER TABLE {SAVES} FORCE ROW LEVEL SECURITY")
    _saves_status(BEFORE)
    op.drop_column(SAVES, "due_at")
