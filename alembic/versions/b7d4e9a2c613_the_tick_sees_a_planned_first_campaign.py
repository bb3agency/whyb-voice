"""the tick sees an account whose first campaign is planned

Revision ID: b7d4e9a2c613
Revises: a6e3d9b1c258
Create Date: 2026-12-26 03:00:00.000000

`dispatch_scan()` walked the accounts in `engine_agent_routes`, a superset of those with work
while every live agent held an engine agent of its own. Since D-1019 an agent holds none once
`agents_hold_engine_agent` is off, and a campaign's is made when its start fires (D-1010), so an
account that has never started a campaign or put a line live has no row there. Its planned first
start was never read: the campaign said "scheduled" for ever, with no refusal and no expiry.

`retention_worklist` is this repository's answer to that hole (D-368): a tenant id and a reason,
written by a trigger and readable by a session with no tenant. It gains the reason
`planned_campaign`, registered whenever a campaign is given a schedule, and `dispatch_scan()`
walks both tables. `campaigns` keeps its FORCEd policy and no admin role is used. The retention
sweep also reaches those accounts, which is right: a campaign's list is personal data.

The accounts are read into an array before the first `set_config`: the worklist is readable only
while `app.tenant_id` is unset, and a cursor still open when it is set would lose the rest.

It also flags a DRAFT that holds a `dialing` contact: Call again dials for a repeating campaign
between its runs, and stopping the repeat in that moment makes it a draft.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "b7d4e9a2c613"
down_revision: str | None = "a6e3d9b1c258"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_REASONS = "'kb_source', 'copilot_memory', 'copilot_transcript'"
_REASON = "planned_campaign"
_TRIGGER = "planned_campaign_registers_retention_worklist"
_ROUTED = "SELECT DISTINCT r.tenant_id FROM engine_agent_routes r"
_WITH_PLANNED = (
    "SELECT r.tenant_id FROM engine_agent_routes r "
    f"UNION SELECT w.tenant_id FROM retention_worklist w WHERE w.reason = '{_REASON}'"
)
_SETTLED = "'paused', 'cancelled', 'completed', 'scheduled'"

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
    accounts uuid[];
    live integer;
    running boolean;
    due boolean;
    callback_due boolean;
    stopped_dialing boolean;
BEGIN
    SELECT coalesce(array_agg(a.tenant_id ORDER BY a.tenant_id), '{}') INTO accounts
      FROM (%(tenants)s) a;
    FOREACH t IN ARRAY accounts LOOP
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


def _admit(reasons: str) -> None:
    op.execute("ALTER TABLE retention_worklist DROP CONSTRAINT ck_retention_worklist_reason_enum")
    op.execute(
        "ALTER TABLE retention_worklist ADD CONSTRAINT ck_retention_worklist_reason_enum "
        f"CHECK (reason IN ({reasons}))"
    )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    _admit(f"{_REASONS}, '{_REASON}'")
    op.execute(
        f"CREATE TRIGGER {_TRIGGER} AFTER INSERT OR UPDATE OF schedule ON campaigns "
        "FOR EACH ROW WHEN (NEW.schedule IS NOT NULL) "
        f"EXECUTE FUNCTION register_retention_worklist('{_REASON}')"
    )
    # The owner is subject to the FORCEd policies, so unbracketed this would match nothing.
    op.execute("ALTER TABLE campaigns NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE retention_worklist NO FORCE ROW LEVEL SECURITY")
    op.execute(
        "INSERT INTO retention_worklist (tenant_id, reason) "
        f"SELECT DISTINCT tenant_id, '{_REASON}' FROM campaigns WHERE schedule IS NOT NULL "
        "ON CONFLICT (tenant_id, reason) DO NOTHING"
    )
    op.execute("ALTER TABLE retention_worklist FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE campaigns FORCE ROW LEVEL SECURITY")
    op.execute(_FUNCTION_SQL % {"tenants": _WITH_PLANNED, "settled": f"{_SETTLED}, 'draft'"})


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(_FUNCTION_SQL % {"tenants": _ROUTED, "settled": _SETTLED})
    op.execute(f"DROP TRIGGER IF EXISTS {_TRIGGER} ON campaigns")
    op.execute("ALTER TABLE retention_worklist NO FORCE ROW LEVEL SECURITY")
    op.execute(f"DELETE FROM retention_worklist WHERE reason = '{_REASON}'")
    op.execute("ALTER TABLE retention_worklist FORCE ROW LEVEL SECURITY")
    _admit(_REASONS)
