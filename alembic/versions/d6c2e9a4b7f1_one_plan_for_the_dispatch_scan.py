"""the dispatch tick keeps one plan, and the call mistake sweeps read only clients with a mistake

Revision ID: d6c2e9a4b7f1
Revises: b8e1c4d7f3a6
Create Date: 2026-12-27

`dispatch_scan` asks each client the same question, and PostgreSQL worked out a new plan for every
client: nine tenths of the time it took. `plan_cache_mode = force_generic_plan` makes one plan serve
the whole call. Of 24 functions of this shape it is the only one that gained. The setting belongs
to the function: a later CREATE OR REPLACE of it must repeat it
(`tests/dispatch_scan_rls_test.py`).

`checked_call_scan` gets `only_found`: true leaves out a client whose calls showed no mistake, which
the two hourly sweeps threw away. The default is what it did, so the release that still runs while
this is applied goes on as before. The mistakes of a client are also read once and not once a call.
No DML. `downgrade()` puts both back.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "d6c2e9a4b7f1"
down_revision: str | Sequence[str] | None = "b8e1c4d7f3a6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CHECKED = """
CREATE FUNCTION checked_call_scan(since timestamp with time zone, handles text, only_found boolean DEFAULT false)
 RETURNS TABLE(scanned_tenant_id uuid, agent_id uuid, call_id uuid, call_started_at timestamp with time zone, seq bigint, kinds text[], turn_idxs integer[])
 LANGUAGE plpgsql
VOLATILE
 SECURITY INVOKER
AS $function$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    t uuid;
BEGIN
    FOR t IN SELECT o.id FROM organizations o WHERE o.deleted_at IS NULL ORDER BY 1 LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        CONTINUE WHEN only_found AND NOT EXISTS (
            SELECT 1 FROM call_mistakes cm JOIN calls c ON c.id = cm.call_id
             WHERE c.started_at >= since AND c.engine_call_id ~ handles);
        RETURN QUERY
            WITH found_on AS MATERIALIZED (
                SELECT cm.call_id AS id,
                       array_agg(cm.kind ORDER BY cm.kind) AS found,
                       array_agg(cm.turn_idx ORDER BY cm.kind) AS turns
                  FROM call_mistakes cm GROUP BY cm.call_id
            ), checked AS (
                SELECT c.id, c.agent_id AS agent, c.started_at, m.found, m.turns,
                       row_number() OVER (ORDER BY c.started_at, c.id) AS n,
                       count(*) OVER () AS total
                  FROM calls c LEFT JOIN found_on m ON m.id = c.id
                 WHERE c.started_at >= since AND c.engine_call_id ~ handles
                   AND (m.id IS NOT NULL
                        OR EXISTS (SELECT 1 FROM transcript_turns tt WHERE tt.call_id = c.id))
            )
            SELECT t, k.agent, k.id, k.started_at, k.n,
                   COALESCE(k.found, '{}'::text[]), COALESCE(k.turns, '{}'::integer[])
              FROM checked k
             WHERE k.found IS NOT NULL OR k.n IN (1, k.total)
             ORDER BY k.n;
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$function$
"""

_CHECKED_BEFORE = """
CREATE FUNCTION checked_call_scan(since timestamptz, handles text)
RETURNS TABLE (
    scanned_tenant_id uuid,
    agent_id uuid,
    call_id uuid,
    call_started_at timestamptz,
    seq bigint,
    kinds text[],
    turn_idxs integer[]
)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    t uuid;
BEGIN
    FOR t IN SELECT o.id FROM organizations o WHERE o.deleted_at IS NULL ORDER BY 1 LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY
            WITH checked AS (
                SELECT c.id, c.agent_id AS agent, c.started_at,
                       row_number() OVER (ORDER BY c.started_at, c.id) AS n,
                       count(*) OVER () AS total
                  FROM calls c
                 WHERE c.started_at >= since AND c.engine_call_id ~ handles
                   AND (EXISTS (SELECT 1 FROM transcript_turns tt WHERE tt.call_id = c.id)
                        OR EXISTS (SELECT 1 FROM call_mistakes x WHERE x.call_id = c.id))
            )
            SELECT t, k.agent, k.id, k.started_at, k.n,
                   COALESCE(m.found, '{}'::text[]), COALESCE(m.turns, '{}'::integer[])
              FROM checked k
              LEFT JOIN LATERAL (
                    SELECT array_agg(cm.kind ORDER BY cm.kind) AS found,
                           array_agg(cm.turn_idx ORDER BY cm.kind) AS turns
                      FROM call_mistakes cm WHERE cm.call_id = k.id
                   ) m ON true
             WHERE m.found IS NOT NULL OR k.n IN (1, k.total)
             ORDER BY k.n;
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(
        "ALTER FUNCTION dispatch_scan(text[], interval) "
        "SET plan_cache_mode = 'force_generic_plan'"
    )
    op.execute("DROP FUNCTION checked_call_scan(timestamptz, text)")
    op.execute(_CHECKED)


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute("DROP FUNCTION checked_call_scan(timestamptz, text, boolean)")
    op.execute(_CHECKED_BEFORE)
    op.execute("ALTER FUNCTION dispatch_scan(text[], interval) RESET plan_cache_mode")
