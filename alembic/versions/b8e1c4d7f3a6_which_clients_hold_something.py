"""which clients hold something, the call quality queue and the voices in use, one read each

Revision ID: b8e1c4d7f3a6
Revises: a9d3f7b2c5e4
Create Date: 2026-12-27

The operator boards opened every client in its own session to find the few that hold a row.
`clients_holding(kind, wanted)` names those clients and `qa_queue_scan()` counts the sampled calls,
both in the shape of `kyc_hold_scan()` (f2c6a8d4b1e3): SECURITY INVOKER, one organization at a time
under its own policy, `app.tenant_id` put back on the way out. `voice_use_scan(ready_status)`
counts each client's agents per voice the same way. They widen nothing: an untenanted
session lists no organization, so it gets no row. No DML. `downgrade()` drops them.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "b8e1c4d7f3a6"
down_revision: str | Sequence[str] | None = "a9d3f7b2c5e4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_HOLDING = """
CREATE OR REPLACE FUNCTION clients_holding(kind text, wanted text[] DEFAULT '{}')
RETURNS TABLE (scanned_tenant_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    ids uuid[];
    t uuid;
    holds boolean;
BEGIN
    SELECT coalesce(array_agg(o.id ORDER BY o.id), '{}') INTO ids FROM organizations o;
    FOREACH t IN ARRAY ids LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        IF kind = 'whatsapp' THEN
            holds := EXISTS (SELECT 1 FROM whatsapp_accounts w WHERE w.tenant_id = t);
        ELSIF kind = 'calling_number_notices' THEN
            holds := EXISTS (SELECT 1 FROM autodialer_notices n WHERE n.tenant_id = t);
        ELSIF kind = 'vendor_deletions' THEN
            holds := EXISTS (SELECT 1 FROM processor_erasure_tasks p WHERE p.tenant_id = t);
        ELSIF kind = 'numbers' THEN
            holds := EXISTS (SELECT 1 FROM phone_numbers n
                              WHERE n.tenant_id = t AND n.released_at IS NULL);
        ELSIF kind = 'new_numbers' THEN
            holds := EXISTS (SELECT 1 FROM new_number_tasks k WHERE k.tenant_id = t)
                  OR EXISTS (SELECT 1 FROM phone_numbers n
                              WHERE n.tenant_id = t AND n.released_at IS NULL);
        ELSIF kind = 'qa_sample' THEN
            holds := EXISTS (SELECT 1 FROM qa_call_samples q
                              WHERE q.tenant_id = t AND q.id = wanted[1]::uuid);
        ELSIF kind = 'voice_prefix' THEN
            holds := EXISTS (SELECT 1 FROM agents a WHERE a.tenant_id = t
                                AND a.deleted_at IS NULL
                                AND starts_with(a.engine_voice_id, wanted[1]));
        ELSIF kind = 'voices' THEN
            holds := EXISTS (SELECT 1 FROM agents a WHERE a.tenant_id = t
                                AND a.deleted_at IS NULL AND a.engine_voice_id = ANY(wanted));
        ELSIF kind = 'live_languages_beyond' THEN
            holds := EXISTS (SELECT 1 FROM agents a WHERE a.tenant_id = t
                                AND a.status = 'live' AND a.deleted_at IS NULL
                                AND NOT (a.language_primary = ANY(wanted)
                                         AND coalesce(a.languages_extra, '{}') <@ wanted));
        ELSIF kind = 'engine_handles' THEN
            holds := EXISTS (SELECT 1 FROM agents a WHERE a.tenant_id = t
                                AND a.engine_agent_ref ~ wanted[1])
                  OR EXISTS (SELECT 1 FROM inbound_lines l WHERE l.tenant_id = t
                                AND l.engine_agent_ref ~ wanted[1])
                  OR EXISTS (SELECT 1 FROM campaigns c WHERE c.tenant_id = t
                                AND c.engine_agent_ref ~ wanted[1])
                  OR EXISTS (SELECT 1 FROM engine_agent_routes r WHERE r.tenant_id = t
                                AND r.engine = wanted[2] AND r.active)
                  OR EXISTS (SELECT 1 FROM phone_numbers n WHERE n.tenant_id = t
                                AND n.provider = wanted[3] AND n.released_at IS NULL);
        ELSE
            RAISE EXCEPTION 'clients_holding: unknown kind %', kind;
        END IF;
        IF holds THEN
            scanned_tenant_id := t;
            RETURN NEXT;
        END IF;
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""

_QA_QUEUE = """
CREATE OR REPLACE FUNCTION qa_queue_scan()
RETURNS TABLE (scanned_tenant_id uuid, week_start date, verdict text, sampled bigint)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    ids uuid[];
    t uuid;
BEGIN
    SELECT coalesce(array_agg(o.id ORDER BY o.id), '{}') INTO ids
      FROM organizations o WHERE o.deleted_at IS NULL;
    FOREACH t IN ARRAY ids LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY
            SELECT q.tenant_id, q.week_start, q.verdict::text, count(*)
              FROM qa_call_samples q WHERE q.tenant_id = t
             GROUP BY q.tenant_id, q.week_start, q.verdict;
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""

_VOICE_USE = """
CREATE OR REPLACE FUNCTION voice_use_scan(ready_status text)
RETURNS TABLE (scanned_tenant_id uuid, voice_id text, live bigint, ready bigint, every bigint)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    ids uuid[];
    t uuid;
BEGIN
    SELECT coalesce(array_agg(o.id ORDER BY o.id), '{}') INTO ids
      FROM organizations o WHERE o.deleted_at IS NULL;
    FOREACH t IN ARRAY ids LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY
            SELECT a.tenant_id, a.engine_voice_id::text,
                   count(*) FILTER (WHERE a.status = 'live'),
                   count(*) FILTER (WHERE a.status = ready_status),
                   count(*)
              FROM agents a
             WHERE a.tenant_id = t AND a.deleted_at IS NULL AND a.engine_voice_id IS NOT NULL
             GROUP BY a.tenant_id, a.engine_voice_id;
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


def upgrade() -> None:
    op.execute(_HOLDING)
    op.execute(_QA_QUEUE)
    op.execute(_VOICE_USE)


def downgrade() -> None:
    op.execute("DROP FUNCTION IF EXISTS voice_use_scan(text)")
    op.execute("DROP FUNCTION IF EXISTS qa_queue_scan()")
    op.execute("DROP FUNCTION IF EXISTS clients_holding(text, text[])")
