"""urgent callers reach a person, and what is urgent is each business's own

Revision ID: b7e2c5f8d1a3
Revises: a4e7c2d9b6f1
Create Date: 2026-12-30 23:30:00.000000

D-1380 (founder, 30 Dec 2026). An agent has a second reason to put a caller through: something
urgent, day and night, to everybody chosen for it at once. `urgent_signs` is what counts as urgent
for this business, as its owner reads and edits it; `urgent_judgement` is the AI's own answer that
the first list came from. `handoff_attempts` says whether a hand-over was urgent and who was rung.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b7e2c5f8d1a3"
down_revision: str | None = "a4e7c2d9b6f1"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_HOURS = "ck_agents_urgent_hours_enum"


def upgrade() -> None:
    op.add_column(
        "agents", sa.Column("urgent_enabled", sa.Boolean(), nullable=False, server_default="false")
    )
    op.add_column(
        "agents", sa.Column("urgent_hours", sa.Text(), nullable=False, server_default="always")
    )
    op.add_column("agents", sa.Column("urgent_signs", postgresql.JSONB(), nullable=True))
    op.add_column("agents", sa.Column("urgent_judgement", postgresql.JSONB(), nullable=True))
    op.add_column("agents", sa.Column("urgent_help_number", sa.Text(), nullable=True))
    op.add_column(
        "agents",
        sa.Column("handoff_whatsapp", sa.Boolean(), nullable=False, server_default="true"),
    )
    op.create_check_constraint(op.f(_HOURS), "agents", "urgent_hours IN ('always', 'open')")
    op.add_column(
        "agent_handoff_members",
        sa.Column("takes_calls", sa.Boolean(), nullable=False, server_default="true"),
    )
    op.add_column(
        "agent_handoff_members",
        sa.Column("takes_urgent", sa.Boolean(), nullable=False, server_default="false"),
    )
    op.add_column(
        "handoff_attempts",
        sa.Column("urgent", sa.Boolean(), nullable=False, server_default="false"),
    )
    op.add_column(
        "handoff_attempts",
        sa.Column(
            "rang_member_ids",
            postgresql.ARRAY(sa.UUID()),
            nullable=False,
            server_default=sa.text("'{}'::uuid[]"),
        ),
    )


def downgrade() -> None:
    op.drop_column("handoff_attempts", "rang_member_ids")
    op.drop_column("handoff_attempts", "urgent")
    op.drop_column("agent_handoff_members", "takes_urgent")
    op.drop_column("agent_handoff_members", "takes_calls")
    op.drop_constraint(op.f(_HOURS), "agents", type_="check")
    op.drop_column("agents", "handoff_whatsapp")
    op.drop_column("agents", "urgent_help_number")
    op.drop_column("agents", "urgent_judgement")
    op.drop_column("agents", "urgent_signs")
    op.drop_column("agents", "urgent_hours")
    op.drop_column("agents", "urgent_enabled")
