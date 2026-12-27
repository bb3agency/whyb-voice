"""the numbers an account stopped answering

Revision ID: a1f7c3e8d592
Revises: d6c2e9a4b7f1
Create Date: 2026-12-27

`blocked_callers` (D-1288): one row for each caller's number an account no longer answers, with who
stopped it, when, and how often it has rung since. Tenant data with a FORCEd policy. A row is
deleted when the account answers the number again and when the person asks to be erased. No DML.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a1f7c3e8d592"
down_revision: str | Sequence[str] | None = "d6c2e9a4b7f1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "blocked_callers"


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        _TABLE,
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("phone_e164", sa.String(length=20), nullable=False),
        sa.Column("blocked_by", sa.Uuid(), nullable=True),
        sa.Column("by_operator", sa.Boolean(), server_default="false", nullable=False),
        sa.Column("rang", sa.Integer(), server_default="0", nullable=False),
        sa.Column("last_rang_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("last_carrier_call_id", sa.String(length=200), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.CheckConstraint(
            r"phone_e164 ~ '^\+[1-9][0-9]{7,14}$'", name=op.f("ck_blocked_callers_phone_e164")
        ),
        sa.CheckConstraint("rang >= 0", name=op.f("ck_blocked_callers_rang")),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_blocked_callers_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["blocked_by"],
            ["users.id"],
            name=op.f("fk_blocked_callers_blocked_by_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_blocked_callers")),
        sa.UniqueConstraint(
            "tenant_id", "phone_e164", name=op.f("uq_blocked_callers_tenant_id_phone_e164")
        ),
    )
    op.execute(f"ALTER TABLE {_TABLE} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {_TABLE} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {_TABLE} USING ("
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)"
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {_TABLE}")
    op.drop_table(_TABLE)
