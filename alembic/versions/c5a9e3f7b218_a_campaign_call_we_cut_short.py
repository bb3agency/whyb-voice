"""a campaign call we cut short keeps its person for the owner to decide (D-1149)

Revision ID: c5a9e3f7b218
Revises: e7b3c9d5a164
Create Date: 2026-12-19 20:00:00.000000

Three changes, no new table, so every row stays under the FORCEd tenant policy it has.

* `campaign_contacts.status` admits `cut_short`: a fault of ours ended the conversation, so the
  person is not `connected` and is not rung again until the owner presses Call again.
* A partial index on those contacts by number: every answered call asks whether it was with one of
  them (`campaigns/cut_short.settle_spoken`).
* `dispatch_scan()` also flags a tenant whose finished campaign, or one between two runs of a
  repeat, holds a `dialing` contact. Only Call again dials for those, and without the visit a call that rang out would read "being called
  now" for ever. The column and the function's shape are b3d7e1f94a26's.

DOWNGRADE files those people as `connected`, which is what the code before this wrote for them,
and restores the older check and function.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c5a9e3f7b218"
down_revision: str | None = "e7b3c9d5a164"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CONTACTS = "campaign_contacts"
_CHECK = "ck_campaign_contacts_status_enum"
_INDEX = "ix_campaign_contacts_cut_short"
_BEFORE = "'pending', 'dialing', 'connected', 'no_answer', 'failed', 'dnc_blocked', 'completed'"

_FUNCTION_SQL = """
CREATE OR REPLACE FUNCTION dispatch_scan(active_statuses text[], active_horizon interval)
RETURNS TABLE (
    scanned_tenant_id uuid,
    active_outbound integer,
    has_running_campaign boolean,
    has_due_schedule boolean,
    has_due_callback boolean,
    has_stopped_dialing boolean
)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    t uuid;
    live integer;
    running boolean;
    due boolean;
    callback_due boolean;
    stopped_dialing boolean;
BEGIN
    FOR t IN SELECT DISTINCT r.tenant_id FROM engine_agent_routes r ORDER BY 1 LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        SELECT (SELECT count(*) FROM calls c
                 WHERE c.direction = 'outbound'
                   AND c.status = ANY (active_statuses)
                   AND c.updated_at > now() - active_horizon),
               (SELECT EXISTS (SELECT 1 FROM campaigns c WHERE c.status = 'running')),
               (SELECT EXISTS (SELECT 1 FROM campaigns c
                                WHERE c.status = 'scheduled'
                                  AND CASE WHEN pg_input_is_valid(
                                                  c.schedule->>'start_at', 'timestamptz')
                                           THEN (c.schedule->>'start_at')::timestamptz <= now()
                                           ELSE false END)),
               (SELECT EXISTS (SELECT 1 FROM scheduled_callbacks s
                                WHERE (s.status = 'scheduled' AND s.requested_at <= now())
                                   OR s.status = 'dialing')),
               (SELECT EXISTS (SELECT 1 FROM campaigns c
                                WHERE c.status IN (%(settled)s)
                                  AND EXISTS (SELECT 1 FROM campaign_contacts cc
                                               WHERE cc.campaign_id = c.id
                                                 AND cc.status = 'dialing')))
          INTO live, running, due, callback_due, stopped_dialing;
        IF live > 0 OR running OR due OR callback_due OR stopped_dialing THEN
            scanned_tenant_id := t;
            active_outbound := live;
            has_running_campaign := running;
            has_due_schedule := due;
            has_due_callback := callback_due;
            has_stopped_dialing := stopped_dialing;
            RETURN NEXT;
        END IF;
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


def _admit(statuses: str) -> None:
    op.drop_constraint(op.f(_CHECK), _CONTACTS, type_="check")
    op.create_check_constraint(op.f(_CHECK), _CONTACTS, f"status IN ({statuses})")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    _admit(f"{_BEFORE}, 'cut_short'")
    op.create_index(
        _INDEX,
        _CONTACTS,
        ["tenant_id", "phone_e164"],
        postgresql_where=sa.text("status = 'cut_short'"),
    )
    op.execute(_FUNCTION_SQL % {"settled": "'paused', 'cancelled', 'completed', 'scheduled'"})


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(_FUNCTION_SQL % {"settled": "'paused', 'cancelled'"})
    op.drop_index(_INDEX, table_name=_CONTACTS)
    # The owner is subject to the FORCEd policy, so its UPDATE would match nothing.
    op.execute("ALTER TABLE campaign_contacts NO FORCE ROW LEVEL SECURITY")
    op.execute("UPDATE campaign_contacts SET status = 'connected' WHERE status = 'cut_short'")
    op.execute("ALTER TABLE campaign_contacts FORCE ROW LEVEL SECURITY")
    _admit(_BEFORE)
