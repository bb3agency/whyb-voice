"""what is left at every outside service, and who is told (D-1168)

Revision ID: b5e8d1c4a7f3
Revises: d9f3b7c2e6a4
Create Date: 2026-12-20

Five platform-scoped tables with no tenant in them (`ops/balance_models`, `db/registry.py`): what
an operator typed about a service, where each service stands, the warnings sent about it, how each
admin is told, and what became of each message.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "b5e8d1c4a7f3"
down_revision: str | Sequence[str] | None = "d9f3b7c2e6a4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_STATES = ("fine", "low", "very_low", "out", "not_known")
_WHYS = ("credit", "key_refused", "date_passed", "figure")


def _id(name: str = "id") -> sa.Column[object]:
    return sa.Column(name, postgresql.UUID(as_uuid=True), nullable=False)


def _when(name: str, *, now: bool = False) -> sa.Column[object]:
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        nullable=not now,
        server_default=sa.text("now()") if now else None,
    )


def _admin(table: str, column: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        [column], ["admin_users.id"], name=f"fk_{table}_{column}_admin_users"
    )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        "outside_service_entries",
        _id(),
        sa.Column("service_key", sa.Text(), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("amount_inr", sa.Numeric(14, 4)),
        sa.Column("allowed", sa.Numeric(18, 4)),
        sa.Column("used", sa.Numeric(18, 4)),
        sa.Column("on_date", sa.Date()),
        sa.Column("at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("note", sa.Text(), nullable=False, server_default=""),
        sa.Column("recorded_by", postgresql.UUID(as_uuid=True)),
        _when("created_at", now=True),
        sa.CheckConstraint(
            "kind IN ('balance', 'top_up', 'allowance', 'date')",
            name=op.f("ck_outside_service_entries_kind_enum"),
        ),
        _admin("outside_service_entries", "recorded_by"),
        sa.PrimaryKeyConstraint("id", name="pk_outside_service_entries"),
    )
    op.create_index(
        "ix_outside_service_entries_service_at", "outside_service_entries", ["service_key", "at"]
    )
    op.create_table(
        "outside_service_states",
        sa.Column("service_key", sa.Text(), nullable=False),
        sa.Column("state", sa.Text(), nullable=False, server_default="not_known"),
        _when("state_since"),
        sa.Column("why", sa.Text()),
        sa.Column("left_inr", sa.Numeric(14, 4)),
        sa.Column("left_text", sa.Text()),
        sa.Column("pace_inr_per_day", sa.Numeric(14, 4)),
        sa.Column("days_left", sa.Numeric(10, 1)),
        _when("as_of"),
        sa.Column("known", postgresql.JSONB()),
        sa.Column("refused_why", sa.Text()),
        _when("refused_since"),
        _when("asked_at"),
        sa.Column("low_inr", sa.Numeric(14, 4)),
        sa.Column("very_low_inr", sa.Numeric(14, 4)),
        sa.Column("low_days", sa.Integer()),
        sa.Column("very_low_days", sa.Integer()),
        _when("updated_at", now=True),
        sa.CheckConstraint(
            f"state IN {_STATES!r}", name=op.f("ck_outside_service_states_state_enum")
        ),
        sa.CheckConstraint(f"why IN {_WHYS!r}", name=op.f("ck_outside_service_states_why_enum")),
        sa.PrimaryKeyConstraint("service_key", name="pk_outside_service_states"),
    )
    op.create_table(
        "outside_service_warnings",
        _id(),
        sa.Column("service_key", sa.Text(), nullable=False),
        sa.Column("from_state", sa.Text(), nullable=False),
        sa.Column("to_state", sa.Text(), nullable=False),
        sa.Column("why", sa.Text()),
        sa.Column("left_text", sa.Text()),
        sa.Column("days_left", sa.Numeric(10, 1)),
        sa.Column("calls_stopped", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("repeat", sa.Integer(), nullable=False, server_default=sa.text("0")),
        _when("created_at", now=True),
        _when("acknowledged_at"),
        sa.Column("acknowledged_by", postgresql.UUID(as_uuid=True)),
        sa.CheckConstraint(
            f"from_state IN {_STATES!r}", name=op.f("ck_outside_service_warnings_from_state_enum")
        ),
        sa.CheckConstraint(
            f"to_state IN {_STATES!r}", name=op.f("ck_outside_service_warnings_to_state_enum")
        ),
        _admin("outside_service_warnings", "acknowledged_by"),
        sa.PrimaryKeyConstraint("id", name="pk_outside_service_warnings"),
    )
    op.create_index(
        "ix_outside_service_warnings_service_at",
        "outside_service_warnings",
        ["service_key", sa.text("created_at DESC")],
    )
    op.create_table(
        "admin_warning_channels",
        _id("admin_user_id"),
        sa.Column("email_on", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        sa.Column("whatsapp_on", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("whatsapp_e164", sa.Text()),
        _when("whatsapp_verified_at"),
        sa.Column("code_hash", sa.LargeBinary()),
        _when("code_expires_at"),
        _when("code_sent_at"),
        sa.Column("code_attempts", sa.Integer(), nullable=False, server_default=sa.text("0")),
        _when("updated_at", now=True),
        sa.CheckConstraint(
            "NOT whatsapp_on OR whatsapp_verified_at IS NOT NULL",
            name=op.f("ck_admin_warning_channels_whatsapp_on_verified"),
        ),
        sa.CheckConstraint(
            "whatsapp_verified_at IS NULL OR whatsapp_e164 IS NOT NULL",
            name=op.f("ck_admin_warning_channels_verified_number"),
        ),
        sa.CheckConstraint(
            "code_hash IS NULL OR code_expires_at IS NOT NULL",
            name=op.f("ck_admin_warning_channels_code_expires"),
        ),
        sa.CheckConstraint(
            "code_attempts >= 0", name=op.f("ck_admin_warning_channels_code_attempts_positive")
        ),
        _admin("admin_warning_channels", "admin_user_id"),
        sa.PrimaryKeyConstraint("admin_user_id", name="pk_admin_warning_channels"),
    )
    op.create_table(
        "outside_service_deliveries",
        _id(),
        _id("warning_id"),
        _id("admin_user_id"),
        sa.Column("channel", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False),
        sa.Column("detail", sa.Text()),
        sa.Column("attempts", sa.Integer(), nullable=False, server_default=sa.text("0")),
        sa.Column("provider_ref", sa.Text()),
        _when("arrived_at"),
        _when("created_at", now=True),
        _when("updated_at", now=True),
        sa.CheckConstraint(
            "channel IN ('email', 'whatsapp')",
            name=op.f("ck_outside_service_deliveries_channel_enum"),
        ),
        sa.CheckConstraint(
            "status IN ('pending', 'sent', 'failed', 'skipped')",
            name=op.f("ck_outside_service_deliveries_status_enum"),
        ),
        sa.ForeignKeyConstraint(
            ["warning_id"],
            ["outside_service_warnings.id"],
            name="fk_outside_service_deliveries_warning",
            ondelete="CASCADE",
        ),
        _admin("outside_service_deliveries", "admin_user_id"),
        sa.PrimaryKeyConstraint("id", name="pk_outside_service_deliveries"),
        sa.UniqueConstraint(
            "warning_id", "admin_user_id", "channel", name="uq_outside_service_deliveries_once"
        ),
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_table("outside_service_deliveries")
    op.drop_table("admin_warning_channels")
    op.drop_table("outside_service_warnings")
    op.drop_table("outside_service_states")
    op.drop_table("outside_service_entries")
