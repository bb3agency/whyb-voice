"""our own copy of each voice's sample, one for each language it is offered in

Revision ID: e4b9d1f7a362
Revises: d7a3c9e1b586
Create Date: 2026-12-29

D-1330. Holds no tenant, as `platform_voice_catalog`: a voice and what it sounds like are the same
for every client. It starts empty; `workers/voice_samples` fills it.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "e4b9d1f7a362"
down_revision: str | Sequence[str] | None = "d7a3c9e1b586"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "platform_voice_samples"


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        TABLE,
        sa.Column(
            "voice_id",
            sa.Text(),
            sa.ForeignKey("platform_voice_catalog.voice_id", ondelete="CASCADE"),
            nullable=False,
        ),
        sa.Column("language", sa.Text(), nullable=False),
        sa.Column("object_key", sa.Text(), nullable=False),
        sa.Column("content_type", sa.Text(), nullable=False),
        sa.Column(
            "made_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.PrimaryKeyConstraint("voice_id", "language"),
    )


def downgrade() -> None:
    op.drop_table(TABLE)
