"""a call that said its AI notice in Telugu is no longer filed as one that did not (D-1426)

Revision ID: f1b7d3e9c5a2
Revises: e7c3a9d5b1f8
Create Date: 2027-01-02

The voice is sent text without Telugu's invisible join mark and the agent's stored sentence holds
it, so the check after the call never found the sentence and wrote `calls.disclosure_played =
false`. Set to true only where an agent's turn of that call holds the whole sentence once the mark
is left out of both. A call whose sentence has changed since, or whose transcript is gone, stays as
it was. `updated_at` stays, so nothing is sent or worked out again.

`downgrade()` leaves them: the earlier value was wrong.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f1b7d3e9c5a2"
down_revision: str | Sequence[str] | None = "e7c3a9d5b1f8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: chr(8204) is the mark.
CORRECT = """
UPDATE calls c SET disclosure_played = true
FROM agents a
WHERE a.id = c.agent_id AND a.tenant_id = c.tenant_id
  AND c.disclosure_played IS FALSE
  AND position(chr(8204) IN a.ai_disclosure_line) > 0
  AND EXISTS (
    SELECT 1 FROM transcript_turns t
    WHERE t.call_id = c.id AND t.tenant_id = c.tenant_id AND t.speaker = 'agent'
      AND position(
        rtrim(replace(a.ai_disclosure_line, chr(8204), ''), ' .')
        IN replace(t.text, chr(8204), '')
      ) > 0
  )
"""


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    # The FORCE bracket (`f4a2c7e19d63`): all three are FORCE-RLS'd, so without it the owner's
    # read matches no rows.
    op.execute("ALTER TABLE calls NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE agents NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE transcript_turns NO FORCE ROW LEVEL SECURITY")
    op.execute(sa.text(CORRECT))
    op.execute("ALTER TABLE transcript_turns FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE agents FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE calls FORCE ROW LEVEL SECURITY")


def downgrade() -> None:
    """Nothing to undo."""
