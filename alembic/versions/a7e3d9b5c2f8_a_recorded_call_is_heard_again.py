"""an operator may have one recorded call heard again (D-1175)

Revision ID: a7e3d9b5c2f8
Revises: b5e8d1c4a7f3
Create Date: 2026-12-22

1. `recording_hearings`: one row per asking, with what was heard. Tenant-scoped under FORCEd RLS;
   the cross-tenant proof is `tests/recording_hearing_test.py`. A call has one asking that is on
   its way or heard; one that failed may be followed by another.
2. `recording_hearings_waiting(before)`: the askings with no answer yet, over every client, for the
   sweep that closes them. SECURITY INVOKER and one tenant at a time, as `call_reply_scan` is, so
   nothing reads past the policy. It returns ids only.
3. The `recording_hearing_min` unit on `usage_events`: what a hearing costs us, never billed to a
   client.

The downgrade refuses while a `recording_hearing_min` row exists: `usage_events` is append-only.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "a7e3d9b5c2f8"
down_revision: str | Sequence[str] | None = "b5e8d1c4a7f3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "recording_hearings"
_GUC = "NULLIF(current_setting('app.tenant_id', true), '')"
_OWN_TENANT = f"(tenant_id = ({_GUC})::uuid)"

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
    "public_lookup",
)

_WAITING_SQL = """
CREATE FUNCTION recording_hearings_waiting(before timestamptz)
RETURNS TABLE (waiting_tenant_id uuid, hearing_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    t uuid;
BEGIN
    FOR t IN SELECT o.id FROM organizations o ORDER BY 1 LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY
            SELECT h.tenant_id, h.id FROM recording_hearings h
             WHERE h.status IN ('queued', 'sent') AND h.asked_at < before;
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


def _units(units: tuple[str, ...]) -> None:
    op.execute("ALTER TABLE usage_events DROP CONSTRAINT ck_usage_events_unit_type_enum")
    op.execute(
        "ALTER TABLE usage_events ADD CONSTRAINT ck_usage_events_unit_type_enum "
        f"CHECK (unit_type IN {units!r})"
    )


def _when(name: str, *, now: bool = False) -> sa.Column[object]:
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        nullable=not now,
        server_default=sa.text("now()") if now else None,
    )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        _TABLE,
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("call_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="queued"),
        sa.Column("languages", postgresql.ARRAY(sa.Text()), nullable=False),
        sa.Column("asked_by", postgresql.UUID(as_uuid=True), nullable=False),
        _when("asked_at", now=True),
        _when("sent_at"),
        _when("ended_at"),
        sa.Column("api_id", sa.Text()),
        sa.Column("failure", sa.Text()),
        sa.Column("heard_s", sa.Integer()),
        sa.Column("words", postgresql.JSONB()),
        _when("created_at", now=True),
        _when("updated_at", now=True),
        sa.CheckConstraint(
            "status IN ('queued', 'sent', 'heard', 'failed')",
            name=op.f("ck_recording_hearings_status_enum"),
        ),
        sa.CheckConstraint(
            "(status = 'failed') = (failure IS NOT NULL)",
            name=op.f("ck_recording_hearings_failure_said"),
        ),
        sa.CheckConstraint(
            "(status = 'heard') = (words IS NOT NULL)",
            name=op.f("ck_recording_hearings_words_heard"),
        ),
        sa.CheckConstraint(
            "words IS NULL OR jsonb_typeof(words) = 'array'",
            name=op.f("ck_recording_hearings_words_a_list"),
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_recording_hearings_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["call_id"],
            ["calls.id"],
            name=op.f("fk_recording_hearings_call_id_calls"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_recording_hearings")),
    )
    op.create_index("ix_recording_hearings_call_id", _TABLE, ["call_id"])
    op.create_index(
        "uq_recording_hearings_one_per_call",
        _TABLE,
        ["call_id"],
        unique=True,
        postgresql_where=sa.text("status <> 'failed'"),
    )
    op.execute(f"ALTER TABLE {_TABLE} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {_TABLE} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {_TABLE} FOR ALL "
        f"USING {_OWN_TENANT} WITH CHECK {_OWN_TENANT}"
    )
    op.execute(_WAITING_SQL)
    _units((*_UNITS_BEFORE, "recording_hearing_min"))


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(
        "DO $$ BEGIN IF EXISTS (SELECT 1 FROM usage_events "
        "WHERE unit_type = 'recording_hearing_min') "
        "THEN RAISE EXCEPTION 'usage_events holds recording_hearing_min rows, which are "
        "append-only: this revision cannot be downgraded'; END IF; END $$"
    )
    _units(_UNITS_BEFORE)
    op.execute("DROP FUNCTION recording_hearings_waiting(timestamptz)")
    op.execute(f"DROP POLICY tenant_isolation ON {_TABLE}")
    op.drop_table(_TABLE)
