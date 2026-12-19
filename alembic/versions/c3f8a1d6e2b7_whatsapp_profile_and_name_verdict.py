"""whatsapp accounts: what the client's WhatsApp screen shows beyond the connection (D-1148)

Revision ID: c3f8a1d6e2b7
Revises: e4b7d1a9c3f6
Create Date: 2026-12-19

Eight nullable columns on `whatsapp_accounts`, which already carries its FORCE'd RLS policy
(`c8e5a2f7d914`); no backfill:

* `profile_pending`: the business details the owner typed on our screen before Meta's window
  opened, kept until Meta's business profile takes them, then NULL;
* `profile_error`: our code for why the last try did not save them;
* `name_rejection`: Meta's reason code for a declined display name;
* `name_decided_at`: when Meta decided on the display name;
* `signed_in_at`: when the owner last went through Meta's window for this account, so a late
  report from before it is not read as news. NULL on accounts connected before this column;
* `last_charged_at`: the last message Meta counted as billable, the only proof paying works;
* `payment_error_at`: the last time Meta refused a message over payment (error 131042);
* `send_block_code`: Meta's error code while its `health_status` says the number cannot send.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "c3f8a1d6e2b7"
down_revision: str | Sequence[str] | None = "e4b7d1a9c3f6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "whatsapp_accounts"
TIMES = ("name_decided_at", "signed_in_at", "last_charged_at", "payment_error_at")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(TABLE, sa.Column("profile_pending", postgresql.JSONB(), nullable=True))
    op.add_column(TABLE, sa.Column("profile_error", sa.String(length=64), nullable=True))
    op.add_column(TABLE, sa.Column("name_rejection", sa.String(length=48), nullable=True))
    op.add_column(TABLE, sa.Column("send_block_code", sa.String(length=16), nullable=True))
    for column in TIMES:
        op.add_column(TABLE, sa.Column(column, sa.DateTime(timezone=True), nullable=True))


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for column in (
        *reversed(TIMES),
        "send_block_code",
        "name_rejection",
        "profile_error",
        "profile_pending",
    ):
        op.drop_column(TABLE, column)
