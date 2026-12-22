"""a client's pronunciation dictionary at Plivo, and Plivo's daily count of characters (D-1174)

Revision ID: c3f8a1d6e9b2
Revises: b5e8d1c4a7f3
Create Date: 2026-12-22

`voice_dictionaries` is one row for each client whose agents speak in a Koyal voice, FORCE-RLS'd:
Plivo's id and digests, never a name. `koyal_usage_readings` is platform-wide, one row a day.

DOWNGRADE drops both. The dictionaries stay at Plivo unused, and are found again by name.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "c3f8a1d6e9b2"
down_revision: str | Sequence[str] | None = "b5e8d1c4a7f3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_DICTIONARIES = "voice_dictionaries"
_READINGS = "koyal_usage_readings"
_OWN_TENANT = "(tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)"


def _when(name: str) -> sa.Column[object]:
    return sa.Column(
        name, sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
    )


def _count(name: str, *, nullable: bool = False) -> sa.Column[object]:
    return sa.Column(name, sa.BigInteger(), nullable=nullable)


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        _DICTIONARIES,
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("vendor_id", sa.Text()),
        sa.Column("version", sa.Integer()),
        sa.Column("wanted_digest", sa.Text(), nullable=False),
        sa.Column("held_digest", sa.Text()),
        sa.Column("rules", sa.Integer(), nullable=False, server_default="0"),
        _when("created_at"),
        _when("updated_at"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_voice_dictionaries")),
        sa.UniqueConstraint("tenant_id", name=op.f("uq_voice_dictionaries_tenant_id")),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_voice_dictionaries_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
    )
    op.execute(f"ALTER TABLE {_DICTIONARIES} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {_DICTIONARIES} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {_DICTIONARIES} FOR ALL "
        f"USING {_OWN_TENANT} WITH CHECK {_OWN_TENANT}"
    )
    op.create_table(
        _READINGS,
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("read_at", sa.DateTime(timezone=True), nullable=False),
        sa.Column("account", sa.Text(), nullable=False),
        _count("live_requests"),
        _count("live_characters"),
        _count("http_requests"),
        _count("http_characters"),
        _count("spoken_here"),
        sa.Column("outcome", sa.Text(), nullable=False),
        _count("billed", nullable=True),
        _count("ours", nullable=True),
        sa.Column("apart", sa.Boolean()),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_koyal_usage_readings")),
        sa.UniqueConstraint("day", name=op.f("uq_koyal_usage_readings_day")),
        sa.CheckConstraint(
            "outcome IN ('first', 'restarted', 'compared')",
            name=op.f("ck_koyal_usage_readings_outcome_enum"),
        ),
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_table(_READINGS)
    op.drop_table(_DICTIONARIES)
