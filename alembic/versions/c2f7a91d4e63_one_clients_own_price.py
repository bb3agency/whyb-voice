"""one client's own price per minute, typed by an operator (D-1183)

Revision ID: c2f7a91d4e63
Revises: a7d3e1f94c26
Create Date: 2026-12-23 12:00:00.000000

`client_prices`: every special price a client was given, dated, with who set it and why. A row
with no prices means the client went back to the standard price. The latest row at an instant is
the one in force (`billing/client_price.py`), so a closed month keeps the price it had.

Append-only and tenant-scoped. DOWNGRADE drops it: every client pays the standard price for new
credit, and credit already bought keeps its own prices, which live on `credit_lots`.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c2f7a91d4e63"
down_revision: str | None = "a7d3e1f94c26"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "client_prices"


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        TABLE,
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("clear_inr_per_min", sa.Numeric(12, 4), nullable=True),
        sa.Column("studio_inr_per_min", sa.Numeric(12, 4), nullable=True),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column("set_by", sa.UUID(), nullable=False),
        sa.Column(
            "set_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.CheckConstraint(
            "(clear_inr_per_min IS NULL) = (studio_inr_per_min IS NULL)",
            name=op.f(f"ck_{TABLE}_both_or_neither"),
        ),
        sa.CheckConstraint("clear_inr_per_min > 0", name=op.f(f"ck_{TABLE}_clear_positive")),
        sa.CheckConstraint(
            "studio_inr_per_min >= clear_inr_per_min", name=op.f(f"ck_{TABLE}_studio_not_below")
        ),
        sa.CheckConstraint("btrim(reason) <> ''", name=op.f(f"ck_{TABLE}_reason_present")),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f(f"fk_{TABLE}_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["set_by"],
            ["admin_users.id"],
            name=op.f(f"fk_{TABLE}_set_by_admin_users"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{TABLE}")),
    )
    op.execute(f"CREATE INDEX ix_{TABLE}_latest ON {TABLE} (tenant_id, set_at DESC, id DESC)")

    op.execute(f"ALTER TABLE {TABLE} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {TABLE} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {TABLE} USING ("
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)"
    )

    # ALWAYS: a restore runs as `session_replication_role = replica`, which skips ORIGIN triggers.
    op.execute(
        f"CREATE TRIGGER {TABLE}_append_only BEFORE UPDATE OR DELETE ON {TABLE} "
        "FOR EACH ROW EXECUTE FUNCTION whyb_forbid_mutation()"
    )
    op.execute(
        f"CREATE TRIGGER {TABLE}_forbid_truncate BEFORE TRUNCATE ON {TABLE} "
        "FOR EACH STATEMENT EXECUTE FUNCTION whyb_forbid_truncate()"
    )
    op.execute(f"ALTER TABLE {TABLE} ENABLE ALWAYS TRIGGER {TABLE}_append_only")
    op.execute(f"ALTER TABLE {TABLE} ENABLE ALWAYS TRIGGER {TABLE}_forbid_truncate")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_table(TABLE)
