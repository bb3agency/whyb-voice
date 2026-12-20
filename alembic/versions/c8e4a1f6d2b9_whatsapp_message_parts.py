"""a WhatsApp message's title, footer and button, and what an edit needs

Revision ID: c8e4a1f6d2b9
Revises: b6d1f8a3c5e7
Create Date: 2026-12-20

`whatsapp_templates` gains the parts of a message beside its body (`header`, `footer`, `button`),
the words Meta last approved (`previous`, so an owner can put them back when Meta refuses an edit)
and when an approved message was edited (`approved_edits`: Meta allows one in 24 hours and ten in
30 days). `whatsapp_accounts.wording` is the one piece of writing the AI is doing for the owner.
The FORCEd tenant policy of each table covers the columns.

The downgrade drops them.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "c8e4a1f6d2b9"
down_revision: str | Sequence[str] | None = "b6d1f8a3c5e7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column("whatsapp_templates", sa.Column("header", sa.String(60), nullable=True))
    op.add_column("whatsapp_templates", sa.Column("footer", sa.String(60), nullable=True))
    op.add_column("whatsapp_templates", sa.Column("button", postgresql.JSONB(), nullable=True))
    op.add_column("whatsapp_templates", sa.Column("previous", postgresql.JSONB(), nullable=True))
    op.add_column(
        "whatsapp_templates",
        sa.Column(
            "approved_edits",
            postgresql.JSONB(),
            nullable=False,
            server_default=sa.text("'[]'::jsonb"),
        ),
    )
    op.add_column("whatsapp_accounts", sa.Column("wording", postgresql.JSONB(), nullable=True))


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_column("whatsapp_accounts", "wording")
    for column in ("approved_edits", "previous", "button", "footer", "header"):
        op.drop_column("whatsapp_templates", column)
