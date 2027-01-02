"""notes about calls name their days by date (D-1422)

Revision ID: e7c3a9d5b1f8
Revises: d5b9e3a7c1f4
Create Date: 2027-01-02

Rewrites "tomorrow", "next week", "next year" and their kin in the notes already written about calls
(`calls.summary`, `headline`, `next_step`, `goal_reason`) as the date they meant on the day of the
call, as `whyb_shared.dated_words` does for every new one. Only calls whose note holds such words
are read; transcripts and quoted words are not touched, and `updated_at` stays, so nothing is sent
or worked out again. No table, column or policy changes.

A note shown in another language is held with the md5 of its English (`calls.notes_local`), so one
whose English changed is shown in English until it is translated again.

`downgrade()` leaves the notes: a date says what the word said.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from whyb_shared.dated_words import dated
from whyb_shared.extraction import clip_headline

revision: str = "e7c3a9d5b1f8"
down_revision: str | Sequence[str] | None = "d5b9e3a7c1f4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_COLUMNS = ("summary", "headline", "next_step", "goal_reason")
_DAY_WORDS = (
    r"\m(tomorrow|yesterday|today|tonight|(this|next|last)\s+(week|month|year|night)"
    r"|this\s+(morning|afternoon|evening))\M"
)
_BATCH = 500


def upgrade() -> None:
    bind = op.get_bind()
    after = None
    while True:
        rows = bind.execute(
            sa.text(
                f"SELECT id, COALESCE(started_at, created_at) AS at, {', '.join(_COLUMNS)} "
                "FROM calls WHERE (CAST(:after AS uuid) IS NULL OR id > :after) "
                "AND concat_ws(' ', summary, headline, next_step, goal_reason) ~* :words "
                "ORDER BY id LIMIT :batch"
            ),
            {"after": after, "words": _DAY_WORDS, "batch": _BATCH},
        ).all()
        if not rows:
            return
        after = rows[-1].id
        for row in rows:
            held = {column: getattr(row, column) for column in _COLUMNS}
            changed = {
                column: said
                for column, note in held.items()
                if note and (said := dated(note, called_at=row.at)) != note
            }
            if "headline" in changed:
                changed["headline"] = clip_headline(changed["headline"])
            if changed:
                sets = ", ".join(f"{column} = :{column}" for column in changed)
                bind.execute(
                    sa.text(f"UPDATE calls SET {sets} WHERE id = :id"), {**changed, "id": row.id}
                )


def downgrade() -> None:
    """Nothing to undo."""
