"""appointments, their history, each client's settings for them, and Google's channels

Revision ID: a6d3f8b1c942
Revises: a6c4e1d8b273
Create Date: 2026-12-29 18:00:00.000000

D-1332 and D-1333 (founder, 29 Dec 2026), docs/APPOINTMENTS.md.

* `appointments`, `appointment_steps` (INSERT-only), `appointment_settings`, `calendar_channels`:
  four tenant tables, each with FORCEd `tenant_isolation` (hard rule 1); the history gets
  `whyb_forbid_mutation` and `whyb_forbid_truncate`, ENABLE ALWAYS (hard rule 4).
* `appointment_scan()`, `calendar_scan()`: the two ticks' worklists, one statement each,
  `follow_up_scan`'s shape.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a6d3f8b1c942"
down_revision: str | None = "a6c4e1d8b273"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_GUC = "NULLIF(current_setting('app.tenant_id', true), '')"
_OWN_TENANT = f"(tenant_id = ({_GUC})::uuid)"
TABLES = ("appointments", "appointment_steps", "appointment_settings", "calendar_channels")
STATES = "('booked', 'coming', 'wants_time', 'no_answer', 'arrived', 'cancelled')"


def _at(name: str, *, nullable: bool = True, now: bool = False) -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        nullable=nullable,
        server_default=sa.text("now()") if now else None,
    )


def _tenant_fk(table: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        ["tenant_id"],
        ["organizations.id"],
        name=op.f(f"fk_{table}_tenant_id_organizations"),
        ondelete="RESTRICT",
    )


def _fk(table: str, column: str, target: str, ondelete: str) -> sa.ForeignKeyConstraint:
    return sa.ForeignKeyConstraint(
        [column], [f"{target}.id"], name=op.f(f"fk_{table}_{column}_{target}"), ondelete=ondelete
    )


_SCAN = """
CREATE OR REPLACE FUNCTION appointment_scan()
RETURNS TABLE (scanned_tenant_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    t uuid;
BEGIN
    FOR t IN SELECT o.id FROM organizations o WHERE o.deleted_at IS NULL ORDER BY 1 LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY SELECT t WHERE EXISTS (
            SELECT 1 FROM appointments a
            WHERE a.call_booked_at IS NOT NULL OR a.next_call_at <= now());
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""

_CALENDAR_SCAN = """
CREATE OR REPLACE FUNCTION calendar_scan()
RETURNS TABLE (scanned_tenant_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    t uuid;
BEGIN
    FOR t IN SELECT o.id FROM organizations o WHERE o.deleted_at IS NULL ORDER BY 1 LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY SELECT t WHERE EXISTS (
            SELECT 1 FROM integration_credentials c WHERE c.kind = 'google_calendar');
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""

def upgrade() -> None:
    op.create_table(
        "appointments",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("lead_id", sa.UUID(), nullable=True),
        sa.Column("name", sa.Text(), nullable=True),
        sa.Column("phone_e164", sa.Text(), nullable=True),
        _at("starts_at", nullable=False),
        _at("ends_at", nullable=False),
        sa.Column("with_whom", sa.Text(), nullable=True),
        sa.Column("state", sa.Text(), nullable=False, server_default="booked"),
        _at("wanted_at"),
        sa.Column("wanted_words", sa.Text(), nullable=True),
        _at("asked_at"),
        _at("answered_at"),
        _at("arrived_at"),
        _at("cancelled_at"),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("agent_id", sa.UUID(), nullable=True),
        sa.Column("source_call_id", sa.UUID(), nullable=True),
        sa.Column("created_by", sa.UUID(), nullable=True),
        sa.Column("version", sa.Integer(), nullable=False, server_default="1"),
        sa.Column("call_kind", sa.Text(), nullable=True),
        sa.Column("call_attempt", sa.Integer(), nullable=False, server_default="0"),
        _at("next_call_at"),
        _at("call_booked_at"),
        sa.Column("call_by_person", sa.Boolean(), nullable=False, server_default=sa.text("false")),
        sa.Column("no_call_reason", sa.Text(), nullable=True),
        sa.Column("calls_made", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("credential_id", sa.UUID(), nullable=True),
        sa.Column("calendar_id", sa.Text(), nullable=True),
        sa.Column("event_id", sa.Text(), nullable=True),
        sa.Column("event_etag", sa.Text(), nullable=True),
        sa.Column("event_synced_version", sa.Integer(), nullable=True),
        sa.Column("calendar_problem", sa.Text(), nullable=True),
        _at("created_at", nullable=False, now=True),
        _at("updated_at", nullable=False, now=True),
        sa.CheckConstraint(f"state IN {STATES}", name=op.f("ck_appointments_state_enum")),
        sa.CheckConstraint(
            "source IN ('call', 'typed', 'list', 'calendar')",
            name=op.f("ck_appointments_source_enum"),
        ),
        sa.CheckConstraint(
            "call_kind IS NULL OR call_kind IN ('reminder', 'late')",
            name=op.f("ck_appointments_call_kind_enum"),
        ),
        sa.CheckConstraint("ends_at > starts_at", name=op.f("ck_appointments_ends_after_start")),
        sa.CheckConstraint(
            "(next_call_at IS NULL AND call_booked_at IS NULL) OR call_kind IS NOT NULL",
            name=op.f("ck_appointments_call_named"),
        ),
        _tenant_fk("appointments"),
        _fk("appointments", "lead_id", "leads", "SET NULL"),
        _fk("appointments", "agent_id", "agents", "SET NULL"),
        _fk("appointments", "source_call_id", "calls", "SET NULL"),
        _fk("appointments", "created_by", "users", "SET NULL"),
        _fk("appointments", "credential_id", "integration_credentials", "SET NULL"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_appointments")),
    )
    op.create_index(op.f("ix_appointments_tenant_id"), "appointments", ["tenant_id"])
    op.create_index("ix_appointments_day", "appointments", ["tenant_id", "starts_at", "id"])
    op.create_index(
        "ix_appointments_phone",
        "appointments",
        ["tenant_id", "phone_e164", "starts_at"],
        postgresql_where=sa.text("phone_e164 IS NOT NULL"),
    )
    op.create_index(
        "ix_appointments_lead",
        "appointments",
        ["tenant_id", "lead_id"],
        postgresql_where=sa.text("lead_id IS NOT NULL"),
    )
    op.create_index(
        "ix_appointments_call_due",
        "appointments",
        ["tenant_id", "next_call_at"],
        postgresql_where=sa.text("next_call_at IS NOT NULL OR call_booked_at IS NOT NULL"),
    )
    op.create_index(
        "uq_appointments_event",
        "appointments",
        ["tenant_id", "calendar_id", "event_id"],
        unique=True,
        postgresql_where=sa.text("event_id IS NOT NULL"),
    )

    op.create_table(
        "appointment_steps",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("appointment_id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("by_kind", sa.Text(), nullable=False),
        sa.Column("by_user", sa.UUID(), nullable=True),
        sa.Column("call_id", sa.UUID(), nullable=True),
        _at("from_at"),
        _at("to_at"),
        _at("at", nullable=False, now=True),
        sa.CheckConstraint("char_length(kind) <= 32", name=op.f("ck_appointment_steps_kind_length")),
        sa.CheckConstraint(
            "by_kind IN ('person', 'agent', 'caller', 'calendar', 'system')",
            name=op.f("ck_appointment_steps_by_kind_enum"),
        ),
        _tenant_fk("appointment_steps"),
        _fk("appointment_steps", "appointment_id", "appointments", "RESTRICT"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_appointment_steps")),
    )
    op.create_index(op.f("ix_appointment_steps_tenant_id"), "appointment_steps", ["tenant_id"])
    op.create_index("ix_appointment_steps_of", "appointment_steps", ["appointment_id", "at"])

    op.create_table(
        "appointment_settings",
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("shown", sa.Boolean(), nullable=True),
        sa.Column("agent_id", sa.UUID(), nullable=True),
        sa.Column("reminder_on", sa.Boolean(), nullable=True),
        sa.Column("reminder_minutes", sa.Integer(), nullable=True),
        sa.Column("evening_at", sa.Time(), nullable=True),
        sa.Column("tries", sa.Integer(), nullable=True),
        sa.Column("retry_minutes", sa.Integer(), nullable=True),
        sa.Column("late_on", sa.Boolean(), nullable=True),
        sa.Column("late_minutes", sa.Integer(), nullable=True),
        sa.Column("duration_minutes", sa.Integer(), nullable=True),
        sa.Column("credential_id", sa.UUID(), nullable=True),
        sa.Column("calendar_id", sa.Text(), nullable=True),
        sa.Column("take_new_events", sa.Boolean(), nullable=True),
        _at("created_at", nullable=False, now=True),
        _at("updated_at", nullable=False, now=True),
        sa.CheckConstraint(
            "(credential_id IS NULL) = (calendar_id IS NULL)",
            name=op.f("ck_appointment_settings_calendar_whole"),
        ),
        _tenant_fk("appointment_settings"),
        _fk("appointment_settings", "agent_id", "agents", "SET NULL"),
        _fk("appointment_settings", "credential_id", "integration_credentials", "CASCADE"),
        sa.PrimaryKeyConstraint("tenant_id", name=op.f("pk_appointment_settings")),
    )

    op.create_table(
        "calendar_channels",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("credential_id", sa.UUID(), nullable=False),
        sa.Column("calendar_id", sa.Text(), nullable=False),
        sa.Column("channel_id", sa.UUID(), nullable=True),
        sa.Column("token_hash", sa.Text(), nullable=True),
        sa.Column("resource_id", sa.Text(), nullable=True),
        _at("expires_at"),
        _at("last_pulled_at"),
        sa.Column("last_problem", sa.Text(), nullable=True),
        _at("created_at", nullable=False, now=True),
        _at("updated_at", nullable=False, now=True),
        _tenant_fk("calendar_channels"),
        _fk("calendar_channels", "credential_id", "integration_credentials", "CASCADE"),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_calendar_channels")),
    )
    op.create_index(op.f("ix_calendar_channels_tenant_id"), "calendar_channels", ["tenant_id"])
    op.create_index(
        "uq_calendar_channels_calendar",
        "calendar_channels",
        ["tenant_id", "credential_id", "calendar_id"],
        unique=True,
    )
    op.create_index(
        "uq_calendar_channels_channel",
        "calendar_channels",
        ["channel_id"],
        unique=True,
        postgresql_where=sa.text("channel_id IS NOT NULL"),
    )

    for table in TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY tenant_isolation ON {table} FOR ALL "
            f"USING {_OWN_TENANT} WITH CHECK {_OWN_TENANT}"
        )
    op.execute(
        "CREATE TRIGGER appointment_steps_append_only BEFORE UPDATE OR DELETE ON appointment_steps "
        "FOR EACH ROW EXECUTE FUNCTION whyb_forbid_mutation()"
    )
    op.execute(
        "CREATE TRIGGER appointment_steps_forbid_truncate BEFORE TRUNCATE ON appointment_steps "
        "FOR EACH STATEMENT EXECUTE FUNCTION whyb_forbid_truncate()"
    )
    op.execute("ALTER TABLE appointment_steps ENABLE ALWAYS TRIGGER appointment_steps_append_only")
    op.execute(
        "ALTER TABLE appointment_steps ENABLE ALWAYS TRIGGER appointment_steps_forbid_truncate"
    )
    op.execute(_SCAN)
    op.execute(_CALENDAR_SCAN)


def downgrade() -> None:
    op.execute("DROP FUNCTION IF EXISTS calendar_scan()")
    op.execute("DROP FUNCTION IF EXISTS appointment_scan()")
    for table in ("calendar_channels", "appointment_settings", "appointment_steps", "appointments"):
        op.drop_table(table)
