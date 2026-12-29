"""organizations: what each business calls its people and its bookings

Revision ID: a6c4e1d8b273
Revises: e4b9d1f7a362
Create Date: 2026-12-29

D-1334. `suggested_words` holds what the AI that judges a business wrote for it, each once:
`person`, `people`, `booking`, `bookings`, `stages` (stage key to name) and `arrived_is_won`.
`own_words` holds the owner's own choice of the first four, which always wins
(`tenancy/own_words`). Both start empty: until the next run of the business copy an account
reads the noun its stored copy already carries, so there is no data step.

`organizations` already carries FORCEd row-level security; columns add no policy. Each CHECK
is added NOT VALID and then validated, so the brief ACCESS EXCLUSIVE does not wait on a scan.
DOWNGRADE drops both columns; they are display only, except that an appointment marked arrived
then moves nobody to `won`.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "a6c4e1d8b273"
down_revision: str | Sequence[str] | None = "e4b9d1f7a362"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLUMNS = ("suggested_words", "own_words")


def _ck(column: str) -> str:
    return f"ck_organizations_{column}_is_object"


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for column in _COLUMNS:
        op.add_column(
            "organizations",
            sa.Column(
                column,
                postgresql.JSONB(astext_type=sa.Text()),
                server_default=sa.text("'{}'::jsonb"),
                nullable=False,
            ),
        )
        op.execute(
            f"ALTER TABLE organizations ADD CONSTRAINT {_ck(column)} "
            f"CHECK (jsonb_typeof({column}) = 'object') NOT VALID"
        )
        op.execute(f"ALTER TABLE organizations VALIDATE CONSTRAINT {_ck(column)}")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for column in reversed(_COLUMNS):
        op.execute(f"ALTER TABLE organizations DROP CONSTRAINT IF EXISTS {_ck(column)}")
        op.drop_column("organizations", column)
