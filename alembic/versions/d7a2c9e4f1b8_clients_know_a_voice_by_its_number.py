"""clients know a voice by its tier and a number, "Clear 2" (D-1241)

Revision ID: d7a2c9e4f1b8
Revises: d3a6e9c1f4b8
Create Date: 2026-12-27

`platform_voice_catalog.client_number`, unique in its tier (`tts_model`). A voice is given one
the first time it is switched on for clients (`agents/voice_names`); this gives one to every
voice that has been: those on offer first, so what clients see starts at 1, then those switched
off again, which agents may still speak. Each in the order an operator last decided on it.

Left without a number: an archived voice (no agent can be on one) and a Clear voice of the
engine before Bolna, which nothing speaks. Counting either would start what clients see at a
number past the first.

`display_label` stays for one release, unread (hard rule 8). A downgrade forgets the numbers.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d7a2c9e4f1b8"
down_revision: str | Sequence[str] | None = "d3a6e9c1f4b8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "platform_voice_catalog"
_UNIQUE = "uq_platform_voice_catalog_client_number"

#: `hosted_voices.is_own_stack_clear` as it stood: a migration is a snapshot.
_NUMBER_THE_OFFERED = """
UPDATE platform_voice_catalog c SET client_number = n.place
FROM (
    SELECT voice_id, row_number() OVER (
        PARTITION BY tts_model
        ORDER BY curation_state <> 'enabled', curated_at NULLS LAST, voice_id
    ) AS place
    FROM platform_voice_catalog
    WHERE origin = 'operator'
    AND (tts_model = 'byok' OR (
        tts_model = 'engine' AND voice_id ~ '^engine:(sarvam-v[0-9]+-|gnani-|koyal-)'
    ))
    AND (curation_state = 'enabled' OR (curation_state = 'disabled' AND curated_at IS NOT NULL))
) n
WHERE c.voice_id = n.voice_id
"""


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(_TABLE, sa.Column("client_number", sa.Integer(), nullable=True))
    op.execute(_NUMBER_THE_OFFERED)
    op.create_unique_constraint(op.f(_UNIQUE), _TABLE, ["tts_model", "client_number"])


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_constraint(op.f(_UNIQUE), _TABLE, type_="unique")
    op.drop_column(_TABLE, "client_number")
