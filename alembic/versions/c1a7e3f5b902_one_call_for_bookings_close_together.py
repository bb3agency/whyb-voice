"""one call for bookings of one number close together

Revision ID: c1a7e3f5b902
Revises: b7e2c5f8d1a3
Create Date: 2026-12-31 10:00:00.000000

D-1370 (founder, 31 Dec 2026). A mother with children at 11:00 and 11:05 is rung once about both.
`call_key` names the call that speaks of a booking, its own or another's, so each reads what became
of it. NULL on what was booked before: its own call, found by its own key. The history is read by
call too, for what somebody cancelled on one.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c1a7e3f5b902"
down_revision: str | None = "b7e2c5f8d1a3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.add_column("appointments", sa.Column("call_key", sa.Text(), nullable=True))
    op.create_index(
        "ix_appointments_call_key",
        "appointments",
        ["tenant_id", "call_key"],
        postgresql_where=sa.text("call_key IS NOT NULL"),
    )
    op.create_index(
        "ix_appointment_steps_call",
        "appointment_steps",
        ["tenant_id", "call_id"],
        postgresql_where=sa.text("call_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.drop_index("ix_appointment_steps_call", table_name="appointment_steps")
    op.drop_index("ix_appointments_call_key", table_name="appointments")
    op.drop_column("appointments", "call_key")
