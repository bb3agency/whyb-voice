"""how loud each voice speaks (D-1242)

Revision ID: d3a6e9c1f4b8
Revises: c5d8f1a2b6e4
Create Date: 2026-12-27

`platform_voice_catalog.speech_level_db` and `speech_level_at`: a voice's level, measured from a
sample of it, so a call can bring every voice to one loudness. Empty until it is measured
(`workers/voice_levels`), and until then the voice plays as its provider makes it.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d3a6e9c1f4b8"
down_revision: str | Sequence[str] | None = "c5d8f1a2b6e4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "platform_voice_catalog", sa.Column("speech_level_db", sa.Numeric(5, 2), nullable=True)
    )
    op.add_column(
        "platform_voice_catalog",
        sa.Column("speech_level_at", sa.DateTime(timezone=True), nullable=True),
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_column("platform_voice_catalog", "speech_level_at")
    op.drop_column("platform_voice_catalog", "speech_level_db")
