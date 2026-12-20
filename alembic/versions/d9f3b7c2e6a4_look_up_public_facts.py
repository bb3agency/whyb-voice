"""an agent may look public facts up on a call (D-1164)

Revision ID: d9f3b7c2e6a4
Revises: c8e4a1f6d2b9
Create Date: 2026-12-20

1. `agents.looks_up_public_facts`: the owner's switch, off for every agent. `agents`' FORCEd tenant
   policy covers it.
2. The `public_lookup` unit on `usage_events`: what a lookup costs us, never billed to a client.
3. `platform_public_lookups`: the month's total over every client, which the monthly limit reads.
   Platform-scoped, with no tenant and nothing personal in it (`db/registry.py`).

The downgrade refuses while a `public_lookup` row exists: `usage_events` is append-only.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "d9f3b7c2e6a4"
down_revision: str | Sequence[str] | None = "c8e4a1f6d2b9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Spelled out, as every unit migration does: a revision states the schema at that revision.
_UNITS_BEFORE = (
    "telephony_s",
    "stt_s",
    "stt_min",
    "tts_chars",
    "tts_kchars",
    "llm_tok_in",
    "llm_tok_out",
    "llm_ktok_in",
    "llm_ktok_out",
    "platform_min",
    "number_rental",
    "other",
    "ai_assist_ktok_in",
    "ai_assist_ktok_out",
    "ai_stt_min",
    "forwarding_test_min",
    "whatsapp_msg",
    "ai_assist_10ktok_cached_in",
    "llm_10ktok_cached_in",
)


def _units(units: tuple[str, ...]) -> None:
    op.execute("ALTER TABLE usage_events DROP CONSTRAINT ck_usage_events_unit_type_enum")
    op.execute(
        "ALTER TABLE usage_events ADD CONSTRAINT ck_usage_events_unit_type_enum "
        f"CHECK (unit_type IN {units!r})"
    )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "agents",
        sa.Column(
            "looks_up_public_facts", sa.Boolean(), nullable=False, server_default=sa.text("false")
        ),
    )
    _units((*_UNITS_BEFORE, "public_lookup"))
    op.create_table(
        "platform_public_lookups",
        sa.Column("month", sa.Text(), primary_key=True),
        sa.Column("web_lookups", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("weather_lookups", sa.BigInteger(), nullable=False, server_default="0"),
        sa.Column("cost_inr", sa.Numeric(12, 4), nullable=False, server_default="0"),
        sa.Column(
            "updated_at",
            sa.DateTime(timezone=True),
            nullable=False,
            server_default=sa.text("now()"),
        ),
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(
        "DO $$ BEGIN IF EXISTS (SELECT 1 FROM usage_events WHERE unit_type = 'public_lookup') "
        "THEN RAISE EXCEPTION 'usage_events holds public_lookup rows, which are append-only: "
        "this revision cannot be downgraded'; END IF; END $$"
    )
    op.drop_table("platform_public_lookups")
    _units(_UNITS_BEFORE)
    op.drop_column("agents", "looks_up_public_facts")
