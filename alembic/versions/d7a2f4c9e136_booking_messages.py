"""a booking's WhatsApp messages, how each is asked, and the calls after a visit

Revision ID: d7a2f4c9e136
Revises: c4dab6c8f135
Create Date: 2026-12-31 20:00:00.000000

D-1400 (founder, 31 Dec 2026), docs/APPOINTMENTS.md section 8.

* `appointment_messages`: one WhatsApp of one kind about one given time, its outcome and what they
  tapped. A tenant table with FORCEd `tenant_isolation` (hard rule 1).
* `appointment_settings`: the client's choices for them; NULL follows the console.
* `appointment_steps.talked`: the desk says they booked just now, so a reminder keeps its distance.
* `appointments.call_kind` may also be `after` (the call after a visit) and `new_time` (they asked
  for another time on WhatsApp).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d7a2f4c9e136"
down_revision: str | None = "c4dab6c8f135"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_GUC = "NULLIF(current_setting('app.tenant_id', true), '')"
_OWN_TENANT = f"(tenant_id = ({_GUC})::uuid)"
_INSTANT = sa.DateTime(timezone=True)
_TABLE = "appointment_messages"
_KINDS = "('booked', 'reminder', 'late', 'after')"
_STATUSES = "('queued', 'sending', 'sent', 'refused', 'failed', 'not_delivered')"
_ANSWERS = "('coming', 'new_time', 'cancel', 'no', 'call_me')"
_SETTINGS: tuple[tuple[str, sa.types.TypeEngine[object]], ...] = (
    ("booked_message_on", sa.Boolean()),
    ("booked_message_address", sa.Boolean()),
    ("reminder_by", sa.Text()),
    ("reply_wait_minutes", sa.Integer()),
    ("late_by", sa.Text()),
    ("after_on", sa.Boolean()),
    ("after_by", sa.Text()),
    ("after_days", sa.Integer()),
    ("after_at", sa.Time()),
)
_CHECKS = {
    "reminder_by_enum": "reminder_by IS NULL OR reminder_by IN ('call', 'whatsapp', 'both')",
    "late_by_enum": "late_by IS NULL OR late_by IN ('call', 'whatsapp')",
    "after_by_enum": "after_by IS NULL OR after_by IN ('call', 'whatsapp')",
}


def _call_kinds(kinds: str) -> None:
    name = op.f("ck_appointments_call_kind_enum")
    op.drop_constraint(name, "appointments", type_="check")
    op.create_check_constraint(name, "appointments", f"call_kind IS NULL OR call_kind IN {kinds}")


def upgrade() -> None:
    op.create_table(
        _TABLE,
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("appointment_id", sa.UUID(), nullable=False),
        sa.Column("step_id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("status", sa.Text(), nullable=False, server_default="queued"),
        sa.Column("refusal_code", sa.Text(), nullable=True),
        sa.Column("language", sa.Text(), nullable=True),
        sa.Column("account_id", sa.UUID(), nullable=True),
        sa.Column("message_ref", sa.Text(), nullable=True),
        sa.Column("sent_at", _INSTANT, nullable=True),
        sa.Column("answer", sa.Text(), nullable=True),
        sa.Column("answered_at", _INSTANT, nullable=True),
        sa.Column("created_at", _INSTANT, nullable=False, server_default=sa.text("now()")),
        sa.Column("updated_at", _INSTANT, nullable=False, server_default=sa.text("now()")),
        sa.CheckConstraint(f"kind IN {_KINDS}", name=op.f(f"ck_{_TABLE}_kind_enum")),
        sa.CheckConstraint(f"status IN {_STATUSES}", name=op.f(f"ck_{_TABLE}_status_enum")),
        sa.CheckConstraint(
            f"answer IS NULL OR answer IN {_ANSWERS}", name=op.f(f"ck_{_TABLE}_answer_enum")
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f(f"fk_{_TABLE}_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["appointment_id"],
            ["appointments.id"],
            name=op.f(f"fk_{_TABLE}_appointment_id_appointments"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{_TABLE}")),
    )
    op.create_index(op.f(f"ix_{_TABLE}_tenant_id"), _TABLE, ["tenant_id"])
    op.create_index(
        f"uq_{_TABLE}_once", _TABLE, ["appointment_id", "kind", "step_id"], unique=True
    )
    op.create_index(
        f"ix_{_TABLE}_ref",
        _TABLE,
        ["tenant_id", "message_ref"],
        postgresql_where=sa.text("message_ref IS NOT NULL"),
    )
    op.execute(f"ALTER TABLE {_TABLE} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {_TABLE} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {_TABLE} FOR ALL "
        f"USING {_OWN_TENANT} WITH CHECK {_OWN_TENANT}"
    )
    for name, kind in _SETTINGS:
        op.add_column("appointment_settings", sa.Column(name, kind, nullable=True))
    for name, check in _CHECKS.items():
        op.create_check_constraint(
            op.f(f"ck_appointment_settings_{name}"), "appointment_settings", check
        )
    op.add_column(
        "appointment_steps",
        sa.Column("talked", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    _call_kinds("('reminder', 'late', 'after', 'new_time')")


def downgrade() -> None:
    # A call of a kind the older release does not know is no longer planned there.
    op.execute("ALTER TABLE appointments NO FORCE ROW LEVEL SECURITY")
    op.execute(
        "UPDATE appointments SET call_kind = NULL, next_call_at = NULL, call_booked_at = NULL "
        "WHERE call_kind IN ('after', 'new_time')"
    )
    op.execute("ALTER TABLE appointments FORCE ROW LEVEL SECURITY")
    _call_kinds("('reminder', 'late')")
    op.drop_column("appointment_steps", "talked")
    for name in _CHECKS:
        op.drop_constraint(
            op.f(f"ck_appointment_settings_{name}"), "appointment_settings", type_="check"
        )
    for name, _kind in reversed(_SETTINGS):
        op.drop_column("appointment_settings", name)
    op.drop_table(_TABLE)
