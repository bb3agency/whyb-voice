"""a new person who does not pick up is called twice more, where the client never chose otherwise

Revision ID: e1b8d5a3c720
Revises: d7a2f4c9e136
Create Date: 2026-12-31 20:30:00.000000

D-1401 (founder, 31 Dec 2026: three tries an hour apart, "yes"). "Call new leads" was made for every
client with one call and no retry (f4b8d2a6c913, `runner.ensure_call_new_leads`). Those nobody has
published since (`published_by` NULL on the version in force) and whose one step still has no retry
get a next version with two, an hour apart, the console's values at the time of writing
(`new_lead_retries`, `new_lead_retry_minutes`). A version is INSERT-only, so people already in it
keep the old one.

Down: the version before comes back into force. The added one stays, as every version does.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "e1b8d5a3c720"
down_revision: str | None = "d7a2f4c9e136"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ADD = """
INSERT INTO follow_up_versions
    (id, tenant_id, follow_up_id, number, steps, trigger, settings)
SELECT gen_random_uuid(), v.tenant_id, v.follow_up_id, v.number + 1,
       jsonb_set(jsonb_set(v.steps, '{0,retries}', '2'), '{0,retry_minutes}', '60'),
       v.trigger, v.settings
FROM follow_ups f
JOIN follow_up_versions v ON v.id = f.live_version_id
WHERE f.starter = 'call_new_leads' AND f.draft IS NULL AND v.published_by IS NULL
  AND jsonb_array_length(v.steps) = 1 AND v.steps->0->>'kind' = 'call'
  AND coalesce((v.steps->0->>'retries')::int, 0) = 0
  AND NOT EXISTS (
      SELECT 1 FROM follow_up_versions n
      WHERE n.follow_up_id = f.id AND n.number > v.number)
"""

_IN_FORCE = """
UPDATE follow_ups f SET live_version_id = n.id, updated_at = now()
FROM follow_up_versions v JOIN follow_up_versions n
  ON n.follow_up_id = v.follow_up_id AND n.number = v.number + 1
WHERE v.id = f.live_version_id AND f.starter = 'call_new_leads' AND n.published_by IS NULL
  AND n.steps = jsonb_set(jsonb_set(v.steps, '{0,retries}', '2'), '{0,retry_minutes}', '60')
"""

_BACK = """
UPDATE follow_ups f SET live_version_id = v.id, updated_at = now()
FROM follow_up_versions n JOIN follow_up_versions v
  ON v.follow_up_id = n.follow_up_id AND v.number = n.number - 1
WHERE n.id = f.live_version_id AND f.starter = 'call_new_leads' AND n.published_by IS NULL
  AND coalesce((v.steps->0->>'retries')::int, 0) = 0
  AND n.steps = jsonb_set(jsonb_set(v.steps, '{0,retries}', '2'), '{0,retry_minutes}', '60')
"""


def _as_owner(*statements: str) -> None:
    """The tables' owner is held to their policies too, so they are lifted for these alone."""
    op.execute("ALTER TABLE follow_ups NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE follow_up_versions NO FORCE ROW LEVEL SECURITY")
    for statement in statements:
        op.execute(statement)
    op.execute("ALTER TABLE follow_ups FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE follow_up_versions FORCE ROW LEVEL SECURITY")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    _as_owner(_ADD, _IN_FORCE)


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    _as_owner(_BACK)
