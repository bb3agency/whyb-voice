"""what a minute of call costs us, by day and voice

Revision ID: c5d1a8e3f724
Revises: b4e9d2c7a615
Create Date: 2026-12-29

D-1325. `platform_call_costs` holds, for each IST day and voice, how many calls every account made,
the minutes sold and what they cost us by part. A derived total: `workers/call_costs` fills it from
`usage_events`, account by account, and replaces the last two months every hour. It starts empty and
the first run fills all of it. No RLS, as `platform_speaking_rate`: it holds no account, no call and
no text, only sums no tenant session could make.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c5d1a8e3f724"
down_revision: str | Sequence[str] | None = "b4e9d2c7a615"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "platform_call_costs"
_AMOUNTS = (
    "minutes",
    "voice_inr",
    "voice_kchars",
    "service_inr",
    "thinking_inr",
    "thinking_ktok",
    "hearing_inr",
    "after_inr",
)


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        TABLE,
        sa.Column("day", sa.Date(), nullable=False),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("calls", sa.BigInteger(), server_default=sa.text("0"), nullable=False),
        *(
            sa.Column(name, sa.Numeric(18, 4), server_default=sa.text("0"), nullable=False)
            for name in _AMOUNTS
        ),
        sa.Column("unpriced", sa.BigInteger(), server_default=sa.text("0"), nullable=False),
        sa.Column(
            "computed_at",
            sa.DateTime(timezone=True),
            server_default=sa.text("now()"),
            nullable=False,
        ),
        sa.PrimaryKeyConstraint("day", "kind", name=op.f(f"pk_{TABLE}")),
        sa.CheckConstraint(
            "kind IN ('clear', 'studio', 'fixed')", name=op.f(f"ck_{TABLE}_kind_enum")
        ),
    )


def downgrade() -> None:
    op.drop_table(TABLE)
