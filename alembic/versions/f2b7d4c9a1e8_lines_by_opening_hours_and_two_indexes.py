"""Call lines go by the opening hours of a business that saved no calling hours; two indexes

Revision ID: f2b7d4c9a1e8
Revises: c4f1a8d2e6b9
Create Date: 2026-12-27

* `call_line_scan(...)` (d9f4b1c7e263) holds a frozen copy of the rule for a campaign's hours. A
  business that saved none has called inside its opening hours since
  `ingest/starting_hours.py`, and the copy did not know: while it was closed its campaign was dealt
  lines it never used. Only that expression changes;
  `tests/line_scan_hours_test.py` now holds the copy and the code together.
* `ix_lead_events_status_moves`: who became a lead is read from the stage moves
  (`crm/lead_definition.BECAME_LEADS_SQL`), on the dashboard, Performance, Leads and before each
  answer of Pip. 1.3 MB for 29,000 moves; written only when a person changes stage.
* `ix_lead_events_notes_recent`: the recent notes, for the bell and "what needs you". They are few
  among the timeline's rows: 7,487 pages read before, 36 after.

The indexes are built CONCURRENTLY, outside the transaction: the timeline is written after every
call. A build that is stopped leaves an INVALID index that `IF NOT EXISTS` would take for a
finished one, so it is dropped first. The function is replaced in a transaction of its own before
them, and replacing it twice is harmless.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "f2b7d4c9a1e8"
down_revision: str | None = "c4f1a8d2e6b9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: FROZEN COPIES, not imports: a migration keeps meaning what it meant on the day it ran.
#: `campaigns/business_window.effective_hours_sql('c')`, today's and that of d9f4b1c7e263.
_HOURS = (
    "(SELECT NULLIF(jsonb_strip_nulls(jsonb_build_object('start', "
    "coalesce(c.calling_hours->>'start', business.plan->>'start'), 'end', "
    "coalesce(c.calling_hours->>'end', business.plan->>'end'), 'days', "
    "coalesce(to_jsonb(c.calling_days), business.plan->'days'))), '{}'::jsonb) FROM "
    "(SELECT coalesce((SELECT jsonb_build_object('start', substr(p.hours_start::text, 1, "
    "5), 'end', substr(p.hours_end::text, 1, 5), 'days', to_jsonb(p.days)) FROM "
    "lead_call_policies p WHERE p.tenant_id = c.tenant_id), (SELECT (SELECT CASE WHEN "
    "said.days IS NULL THEN NULL WHEN said.first < said.last THEN "
    "jsonb_build_object('start', said.first, 'end', said.last, 'days', said.days) ELSE "
    "jsonb_build_object('start', '09:00', 'end', '21:00', 'days', said.days) END FROM "
    "(SELECT greatest('09:00', coalesce(min(left(b.hours->week.day->>'opens', 5)) FILTER "
    "(WHERE b.hours->week.day->>'opens' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]' AND "
    "b.hours->week.day->>'closes' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]' AND "
    "left(b.hours->week.day->>'closes', 5) > left(b.hours->week.day->>'opens', 5)), "
    "'09:00')) AS first, least('21:00', coalesce(max(left(b.hours->week.day->>'closes', "
    "5)) FILTER (WHERE b.hours->week.day->>'opens' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]' "
    "AND b.hours->week.day->>'closes' ~ '^([01][0-9]|2[0-3]):[0-5][0-9]' AND "
    "left(b.hours->week.day->>'closes', 5) > left(b.hours->week.day->>'opens', 5)), "
    "'21:00')) AS last, jsonb_agg(week.day ORDER BY week.n) AS days FROM "
    "unnest(ARRAY['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun']) WITH ORDINALITY AS "
    "week(day, n) WHERE jsonb_typeof(b.hours) = 'object' AND b.hours <> '{}'::jsonb AND "
    "(b.hours->week.day) IS DISTINCT FROM 'null'::jsonb) AS said) FROM business_profiles "
    "b WHERE b.tenant_id = c.tenant_id)) AS plan) AS business)"
)
_SAVED_HOURS = (
    "NULLIF(jsonb_strip_nulls(jsonb_build_object("
    "'start', coalesce(c.calling_hours->>'start', (SELECT substr(p.hours_start::text, 1, 5) "
    "FROM lead_call_policies p WHERE p.tenant_id = c.tenant_id)), "
    "'end', coalesce(c.calling_hours->>'end', (SELECT substr(p.hours_end::text, 1, 5) "
    "FROM lead_call_policies p WHERE p.tenant_id = c.tenant_id)), "
    "'days', coalesce(to_jsonb(c.calling_days), (SELECT to_jsonb(p.days) "
    "FROM lead_call_policies p WHERE p.tenant_id = c.tenant_id)))), '{}'::jsonb)"
)
#: `engine/voice_records.PERSON_UNREACHED`.
_UNREACHED = "'busy', 'failed', 'cancel', 'canceled', 'timeout', 'no-answer'"

#: One client's calls on now. `v` is our own loop's account of a call; a call without one is
#: another engine's, or one whose dial is this moment being written.
_ON_NOW = f"""
        SELECT v.direction, v.engine_agent_ref AS ref,
               v.handed_over_at IS NULL AND v.settled_at IS NULL AS on_loop,
               1 + CASE WHEN v.handed_over_at IS NOT NULL AND v.hand_over_s IS NULL
                         AND coalesce(v.hand_over_status, '') NOT IN ({_UNREACHED})
                        THEN 1 ELSE 0 END AS legs,
               CASE WHEN v.settled_at IS NULL THEN 1 ELSE 0 END AS calls, v.id AS call_id
          FROM voice_calls v
         WHERE v.tenant_id = t AND v.carrier_over_at IS NULL
           AND v.created_at > now() - interval '1 day'
           AND (v.settled_at IS NULL
                OR (v.reported_at IS NOT NULL AND v.settled_at > now() - interval '30 seconds'))
        UNION ALL
        SELECT c.direction, coalesce(c.engine_agent_ref, ''), true, 1, 1, c.id
          FROM calls c
         WHERE c.tenant_id = t AND c.status IN ('queued', 'ringing', 'in_progress')
           AND c.created_at > now() - p_horizon
           AND NOT EXISTS (SELECT 1 FROM voice_calls v WHERE v.id = c.id)
"""


def _scan(hours: str) -> str:
    return f"""
CREATE OR REPLACE FUNCTION call_line_scan(p_horizon interval, p_claim interval, p_held_rule text, p_only uuid)
RETURNS TABLE (scanned_tenant_id uuid, facts jsonb)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    ids uuid[];
    t uuid;
    lines jsonb;
    -- Read once and looked up by id: joined to the campaign's calls, a list called for weeks was
    -- walked for each line.
    going uuid[];
    relayed integer;
    extra integer;
    waiting jsonb;
    promised integer;
BEGIN
    PERFORM set_config('app.tenant_id', '', true);
    SELECT coalesce(array_agg(DISTINCT r.tenant_id), '{{}}') INTO ids FROM engine_agent_routes r;
    IF p_only IS NOT NULL AND NOT p_only = ANY (ids) THEN
        ids := ids || p_only;
    END IF;
    FOREACH t IN ARRAY ids LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        SELECT coalesce(jsonb_agg(jsonb_build_object('ref', l.ref, 'in', l.direction = 'inbound',
                 'on_loop', l.on_loop, 'legs', l.legs, 'calls', l.calls)), '[]'::jsonb),
               coalesce(array_agg(l.call_id) FILTER (WHERE l.calls = 1), '{{}}')
          INTO lines, going
          FROM ({_ON_NOW}) l;
        SELECT count(*) FILTER (WHERE r.legs = 2), coalesce(sum(r.legs), 0) INTO relayed, extra
          FROM relayed_calls r
         WHERE r.tenant_id = t AND r.over_at IS NULL AND r.began_at > now() - interval '4 hours';
        SELECT coalesce(jsonb_agg(jsonb_build_object(
                 'id', c.id, 'slider', c.concurrency, 'hours', {hours},
                 'ref', coalesce(c.engine_agent_ref, a.engine_agent_ref, ''),
                 'held', coalesce(c.dial_held_until > now(), false),
                 'on', (SELECT count(*) FROM calls k WHERE k.id = ANY (going)
                         AND k.campaign_id = c.id AND k.direction = 'outbound'),
                 'due', (SELECT count(*) FROM (
                           SELECT 1 FROM campaign_contacts cc
                            WHERE cc.campaign_id = c.id AND cc.status = 'pending' AND cc.included
                              AND cc.attempts < CASE
                                    WHEN pg_input_is_valid(c.retry_policy->>'max_attempts', 'integer')
                                    THEN (c.retry_policy->>'max_attempts')::int ELSE 3 END
                              AND (cc.next_attempt_at IS NULL OR cc.next_attempt_at <= now())
                            LIMIT c.concurrency) d)
                      + (SELECT count(*) FROM campaign_contacts cc
                          WHERE cc.campaign_id = c.id AND cc.status = 'dialing'
                            AND cc.last_attempt_at > now() - p_claim
                            AND NOT EXISTS (SELECT 1 FROM calls k WHERE k.id = cc.last_call_id
                                             AND k.created_at >= cc.last_attempt_at))
               ) ORDER BY c.created_at, c.id), '[]'::jsonb)
          INTO waiting
          FROM campaigns c JOIN agents a ON a.id = c.agent_id
         WHERE c.status = 'running' AND c.archived_at IS NULL;
        SELECT count(*) INTO promised FROM (
            SELECT 1 FROM scheduled_callbacks s
             WHERE (s.status = 'scheduled' AND s.requested_at <= now()
                    AND (s.next_attempt_at IS NULL OR s.next_attempt_at <= now())
                    AND s.last_refusal_rule IS DISTINCT FROM p_held_rule)
                OR (s.status = 'dialing' AND s.last_call_id IS NULL
                    AND s.updated_at > now() - p_claim)
             LIMIT 5) d;
        IF t = p_only OR lines <> '[]'::jsonb OR extra > 0 OR waiting <> '[]'::jsonb
           OR promised > 0 THEN
            scanned_tenant_id := t;
            facts := jsonb_build_object(
                'lines', lines, 'relayed', relayed, 'relayed_legs', extra, 'campaigns', waiting,
                'callbacks', promised,
                'chosen', (SELECT o.call_lines FROM organizations o WHERE o.id = t),
                'plan', (SELECT p.concurrency_ceiling FROM plans p WHERE p.tenant_id = t
                           AND (p.effective_from IS NULL OR p.effective_from <= now())
                           AND (p.effective_to IS NULL OR p.effective_to > now())
                         ORDER BY COALESCE(p.effective_from, '-infinity'::timestamptz) DESC,
                                  p.created_at DESC, p.id DESC LIMIT 1),
                'holidays', (SELECT to_jsonb(p.holidays) FROM lead_call_policies p
                              WHERE p.tenant_id = t LIMIT 1),
                'last_dial', CASE WHEN waiting <> '[]'::jsonb OR promised > 0 OR t = p_only THEN
                    (SELECT extract(epoch FROM k.created_at) FROM calls k
                      WHERE k.tenant_id = t AND k.direction = 'outbound'
                        AND k.created_at > now() - interval '7 days'
                      ORDER BY k.created_at DESC LIMIT 1) END);
            RETURN NEXT;
        END IF;
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


_INDEXES: dict[str, str] = {
    "ix_lead_events_status_moves": "lead_events (tenant_id, lead_id) WHERE type = 'status_change'",
    "ix_lead_events_notes_recent": "lead_events (tenant_id, created_at) WHERE type = 'note'",
}


def upgrade() -> None:
    op.execute(_scan(_HOURS))
    with op.get_context().autocommit_block():
        op.execute("SET lock_timeout = '30s'")
        for name, on in _INDEXES.items():
            op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
            op.execute(f"CREATE INDEX CONCURRENTLY {name} ON {on}")


def downgrade() -> None:
    op.execute(_scan(_SAVED_HOURS))
    with op.get_context().autocommit_block():
        op.execute("SET lock_timeout = '30s'")
        for name in _INDEXES:
            op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
