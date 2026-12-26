"""what we write about a call is in the account's language (D-1221)

Revision ID: a7e3c9d15b42
Revises: d2f6b9a4c815
Create Date: 2026-12-26

1. `organizations.notes_language`: the language an account reads its notes in. Every account,
   existing ones included, is on English until its owner chooses another.
2. `calls.notes_language`: the language this call's notes are in now; NULL for a call read
   before this release, which is what the hourly pass looks for.
3. `calls.notes_local`: the notes in that language when it is not English. The English columns
   stay the working copy every check reads.
4. `call_extractions.data_said` and `leads.data_said`: the caller's own words for each detail
   whose value is now a translation of them. NULL where none is.

No DML in either direction. `downgrade()` drops the columns; the details already put in English
stay in English.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "a7e3c9d15b42"
down_revision: str | Sequence[str] | None = "d2f6b9a4c815"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_LANGUAGES = "'te-IN', 'hi-IN', 'en-IN', 'ta-IN', 'kn-IN', 'ml-IN', 'mr-IN'"
_CHECK = "ck_organizations_notes_language_built"
_JSON_COLUMNS = (
    ("calls", "notes_local"),
    ("call_extractions", "data_said"),
    ("leads", "data_said"),
)


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "organizations",
        sa.Column("notes_language", sa.Text(), server_default="en-IN", nullable=False),
    )
    op.execute(
        f"ALTER TABLE organizations ADD CONSTRAINT {_CHECK} "
        f"CHECK (notes_language IN ({_LANGUAGES})) NOT VALID"
    )
    op.execute(f"ALTER TABLE organizations VALIDATE CONSTRAINT {_CHECK}")
    op.add_column("calls", sa.Column("notes_language", sa.Text(), nullable=True))
    for table, column in _JSON_COLUMNS:
        op.add_column(
            table, sa.Column(column, postgresql.JSONB(astext_type=sa.Text()), nullable=True)
        )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for table, column in reversed(_JSON_COLUMNS):
        op.drop_column(table, column)
    op.drop_column("calls", "notes_language")
    op.execute(f"ALTER TABLE organizations DROP CONSTRAINT IF EXISTS {_CHECK}")
    op.drop_column("organizations", "notes_language")
