"""the questions a script's callers will ask, asked of the owner before it is live (D-1154)

`teach_questions` gains the plain question a topic is asked with (`question`, `topic`), which a
model writes once for a caller's words or a saved script, and the place of a question that
script's callers are likely to ask (`likely_rank`, 1 worst) with the campaign or inbound line it
was found for (`likely_for`, either table's id, so no foreign key).

No new table: the rows stay under the FORCEd `tenant_isolation` policy they have. No caller's
words are stored: the question is refused when it holds a number or anything that names who
asked (`teach/questions.plain_question`).

Downgrade drops the four columns: likely questions leave the list, and a caller's question is
shown in the caller's own words again.

Revision ID: a7d1f4c9b3e6
Revises: c5a9e3f7b218
Create Date: 2026-12-19 23:30:00.000000
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa

from alembic import op

revision: str = "a7d1f4c9b3e6"
down_revision: str | None = "c5a9e3f7b218"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "teach_questions"
_CHECKS = {
    "question_length": "question IS NULL OR char_length(question) BETWEEN 1 AND 160",
    "topic_length": "topic IS NULL OR char_length(topic) BETWEEN 1 AND 60",
    "likely_rank_positive": "likely_rank IS NULL OR likely_rank > 0",
    "likely_pair": "(likely_rank IS NULL) = (likely_for IS NULL)",
}


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(TABLE, sa.Column("question", sa.Text(), nullable=True))
    op.add_column(TABLE, sa.Column("topic", sa.Text(), nullable=True))
    op.add_column(TABLE, sa.Column("likely_rank", sa.SmallInteger(), nullable=True))
    op.add_column(TABLE, sa.Column("likely_for", sa.UUID(), nullable=True))
    for name, rule in _CHECKS.items():
        op.create_check_constraint(op.f(f"ck_{TABLE}_{name}"), TABLE, rule)


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for name in _CHECKS:
        op.drop_constraint(op.f(f"ck_{TABLE}_{name}"), TABLE, type_="check")
    for column in ("likely_for", "likely_rank", "topic", "question"):
        op.drop_column(TABLE, column)
