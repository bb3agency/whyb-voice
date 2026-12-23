"""a top-up whose payment window was closed with nothing paid (D-1187)

Revision ID: b8e4d2a6f713
Revises: c2f7a91d4e63
Create Date: 2026-12-24 12:00:00.000000

`topup_attempts.status` gains `closed`: the person closed the window and Razorpay, asked at that
moment, held no payment on the order. A payment that lands later still moves the row on.

DOWNGRADE folds `closed` back into `created`, which the screen shows as still settling.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "b8e4d2a6f713"
down_revision: str | None = "c2f7a91d4e63"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_BEFORE = "('created', 'authorized', 'captured', 'failed')"
_AFTER = "('created', 'authorized', 'captured', 'failed', 'closed')"


def _allow(statuses: str) -> None:
    op.execute("ALTER TABLE topup_attempts DROP CONSTRAINT ck_topup_attempts_status_enum")
    op.execute(
        "ALTER TABLE topup_attempts ADD CONSTRAINT ck_topup_attempts_status_enum "
        f"CHECK (status IN {statuses}) NOT VALID"
    )
    op.execute("ALTER TABLE topup_attempts VALIDATE CONSTRAINT ck_topup_attempts_status_enum")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    _allow(_AFTER)


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute("ALTER TABLE topup_attempts NO FORCE ROW LEVEL SECURITY")
    op.execute("UPDATE topup_attempts SET status = 'created' WHERE status = 'closed'")
    op.execute("ALTER TABLE topup_attempts FORCE ROW LEVEL SECURITY")
    _allow(_BEFORE)
