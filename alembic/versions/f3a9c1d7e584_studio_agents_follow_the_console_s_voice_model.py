"""Studio agents follow the console's voice model

Revision ID: f3a9c1d7e584
Revises: e6b3f0a7d215
Create Date: 2026-12-26 12:30:00.000000

Until now the code wrote `sonic-3.6` on every agent given a Studio voice, so moving the console's
"Studio voice model" (`Settings.own_stack_studio_tts_model`) moved none of them. New agents hold no
model and follow it. This takes the written value off the agents made before.

NOBODY HEARS A CHANGE: it runs only while the console's model is `sonic-3.6` too (no row, or that
value). Where an operator chose another, the agents keep theirs and a line in the deploy log says
how many, because following the console would change their voice without anybody asking for it.

`sonic-3.6` picked by an operator for one agent cannot be told from the written one; that agent
follows the console as well, on the same model today. Any other model on an agent is left alone.

`agents` is FORCE-RLS'd, so the statement runs inside the FORCE bracket (`b7d2e9f4a1c6`).

DOWNGRADE changes nothing: the release before reads an empty model as the console's, so it speaks
the same, and writing the value back would undo a later change of the console's.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "f3a9c1d7e584"
down_revision: str | Sequence[str] | None = "e6b3f0a7d215"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_FOLLOW = """
DO $$
DECLARE
    chosen text := (SELECT value #>> '{}' FROM platform_settings
                     WHERE key = 'own_stack_studio_tts_model');
    held bigint;
BEGIN
    IF chosen IS NULL OR chosen = 'sonic-3.6' THEN
        UPDATE agents SET studio_voice_model = NULL, updated_at = now()
         WHERE studio_voice_model = 'sonic-3.6' AND engine_voice_id LIKE 'byok:_%';
    ELSE
        SELECT count(*) INTO held FROM agents
         WHERE studio_voice_model = 'sonic-3.6' AND engine_voice_id LIKE 'byok:_%';
        RAISE WARNING '% Studio agent(s) keep sonic-3.6: the console''s model is another', held;
    END IF;
END;
$$
"""


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute("ALTER TABLE agents NO FORCE ROW LEVEL SECURITY")
    op.execute(_FOLLOW)
    op.execute("ALTER TABLE agents FORCE ROW LEVEL SECURITY")


def downgrade() -> None:
    """Nothing to undo; the docstring above says why."""
