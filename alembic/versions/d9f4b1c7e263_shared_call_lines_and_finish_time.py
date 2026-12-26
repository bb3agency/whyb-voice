"""Call lines shared by every client, and when a campaign will finish

Revision ID: d9f4b1c7e263
Revises: c9e2b7f4a1d6
Create Date: 2026-12-26

* `call_line_scan(...)`: every client's calls on now and the calls it is waiting to make, which is
  all `engine/line_sharing.deal` needs. A call of our own loop is on until it is settled, and its
  phone line until the phone company says so too (`voice_calls.carrier_over_at`), for half a
  minute at most; any other is on while its `calls` row is live and younger than the horizon. `legs` counts phone lines as the phone company does:
  a caller put through to a person holds two. SECURITY INVOKER over the un-RLS'd
  `engine_agent_routes`, one statement per tenant under that tenant's own policies, the
  construction of `dispatch_scan` (a8d4f21c9b06). No policy is widened (hard rule 1).
* `inbound_call_hours(since)` and `outbound_call_shapes(since)`: how long callers held lines, hour
  by hour, and how campaign calls went, as counts. The same construction; no number, no name.
* `relayed_calls`: a caller the phone company put through to the business's own phone without a
  call of ours on it (a held number, a loop that is down). Tenant data, FORCEd RLS.
* `campaign_finishes`: what we said of when a campaign ends, and when it did. Tenant data, FORCEd
  RLS.
* `call_capacity`: one row for the platform: the phone company's real limit when it proves lower
  than our setting, its count of lines against ours, and the lines kept for callers.
* `campaigns.dial_held_until`: a campaign that could call nobody when it was its turn is not
  counted as waiting for a line until then, so it holds none that another could use.

REVERSIBILITY. `downgrade()` drops all of it. Nothing here is the only copy of a client's record.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "d9f4b1c7e263"
down_revision: str | None = "c9e2b7f4a1d6"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

RELAYED = "relayed_calls"
FINISHES = "campaign_finishes"
CAPACITY = "call_capacity"
_GUC = "NULLIF(current_setting('app.tenant_id', true), '')"
_OWN_TENANT = f"(tenant_id = ({_GUC})::uuid)"

#: FROZEN COPIES, not imports: a migration keeps meaning what it meant on the day it ran.
#: `campaigns/business_window.effective_hours_sql('c')`.
_HOURS = (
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

_SCAN = f"""
CREATE FUNCTION call_line_scan(p_horizon interval, p_claim interval, p_held_rule text, p_only uuid)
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
                 'id', c.id, 'slider', c.concurrency, 'hours', {_HOURS},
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

_INBOUND = """
CREATE FUNCTION inbound_call_hours(p_since timestamptz)
RETURNS TABLE (hour timestamptz, seconds numeric)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    ids uuid[];
    t uuid;
BEGIN
    PERFORM set_config('app.tenant_id', '', true);
    SELECT coalesce(array_agg(DISTINCT r.tenant_id), '{}') INTO ids FROM engine_agent_routes r;
    FOREACH t IN ARRAY ids LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY
        SELECT h.at, sum(extract(epoch FROM least(k.ended, h.at + interval '1 hour')
                                             - greatest(k.began, h.at)))
          FROM (SELECT c.started_at AS began,
                       least(coalesce(c.ended_at, c.started_at + make_interval(secs => c.duration_s)),
                             c.started_at + interval '4 hours') AS ended
                  FROM calls c
                 WHERE c.tenant_id = t AND c.direction = 'inbound' AND c.created_at > p_since
                   AND c.started_at IS NOT NULL
                   AND (c.ended_at IS NOT NULL OR c.duration_s IS NOT NULL)) k,
               generate_series(date_trunc('hour', k.began), k.ended, interval '1 hour') AS h(at)
         WHERE k.ended > k.began AND least(k.ended, h.at + interval '1 hour') > greatest(k.began, h.at)
         GROUP BY h.at;
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""

#: `campaigns/finish_inputs.HOLD_EDGES` as this migration found it. The edges travel with the
#: counts only through this function, so a change to either is a new migration.
_EDGES = "5,10,15,20,25,30,40,50,60,75,90,120,150,180,240,300,420,600,900,1500"
_SHAPES = f"""
CREATE FUNCTION outbound_call_shapes(p_since timestamptz, p_only uuid, p_campaign uuid)
RETURNS TABLE (kind text, hour integer, answered boolean, bin integer, calls bigint)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    ids uuid[];
    t uuid;
BEGIN
    IF p_only IS NOT NULL THEN
        ids := ARRAY[p_only];
    ELSE
        PERFORM set_config('app.tenant_id', '', true);
        SELECT coalesce(array_agg(DISTINCT r.tenant_id), '{{}}') INTO ids FROM engine_agent_routes r;
    END IF;
    FOREACH t IN ARRAY ids LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY
        SELECT (SELECT o.vertical_template FROM organizations o WHERE o.id = t),
               extract(hour FROM c.created_at AT TIME ZONE 'Asia/Kolkata')::integer,
               c.status = 'completed',
               width_bucket(extract(epoch FROM greatest(e.ended - c.created_at, interval '0')),
                            ARRAY[{_EDGES}]::numeric[]),
               count(*)
          FROM calls c
          LEFT JOIN voice_calls v ON v.id = c.id
          CROSS JOIN LATERAL (SELECT coalesce(v.carrier_over_at, v.ended_at, c.ended_at,
                c.started_at + make_interval(secs => c.duration_s)) AS ended) e
         WHERE c.tenant_id = t AND c.campaign_id IS NOT NULL AND c.direction = 'outbound'
           AND c.created_at > p_since AND c.not_placed_reason IS NULL AND NOT c.trial_call
           AND NOT c.paid_test_call AND e.ended IS NOT NULL
           AND c.status IN ('completed', 'busy', 'no_answer', 'failed', 'voicemail')
           AND (p_campaign IS NULL OR c.campaign_id = p_campaign)
         GROUP BY 2, 3, 4;
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


#: A campaign that ran to its end says so on every estimate made of it; one paused, stopped or
#: changed is no test of what was foreseen. A trigger, because eight writers move these columns.
_ENDED = """
CREATE FUNCTION campaign_finish_known() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.status = 'running' AND NEW.status IN ('completed', 'scheduled') THEN
        UPDATE campaign_finishes SET finished_at = now(), updated_at = now()
         WHERE campaign_id = NEW.id AND finished_at IS NULL;
    ELSIF (OLD.status, OLD.concurrency, OLD.calling_hours, OLD.calling_days, OLD.retry_policy)
          IS DISTINCT FROM
          (NEW.status, NEW.concurrency, NEW.calling_hours, NEW.calling_days, NEW.retry_policy) THEN
        UPDATE campaign_finishes SET counted = false, updated_at = now()
         WHERE campaign_id = NEW.id AND finished_at IS NULL AND counted;
    END IF;
    RETURN NULL;
END;
$$
"""

#: The first thing said of each campaign that then ran to its end, and how far off it was: 1 is
#: exactly at the edge of the simulation's own range.
_SCORES = """
CREATE FUNCTION campaign_finish_scores(p_since timestamptz)
RETURNS TABLE (inside boolean, off numeric)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    ids uuid[];
    t uuid;
BEGIN
    PERFORM set_config('app.tenant_id', '', true);
    SELECT coalesce(array_agg(DISTINCT r.tenant_id), '{}') INTO ids FROM engine_agent_routes r;
    FOREACH t IN ARRAY ids LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY
        SELECT f.finished_at BETWEEN f.finish_from AND f.finish_to,
               CASE WHEN f.finished_at >= f.finish_at
                    THEN extract(epoch FROM f.finished_at - f.finish_at)
                         / greatest(extract(epoch FROM f.raw_to - f.finish_at), 60)
                    ELSE extract(epoch FROM f.finish_at - f.finished_at)
                         / greatest(extract(epoch FROM f.finish_at - f.raw_from), 60) END
          FROM (SELECT DISTINCT ON (c.campaign_id, c.finished_at) c.* FROM campaign_finishes c
                 WHERE c.tenant_id = t AND c.counted AND c.state = 'ready'
                   AND c.finished_at > p_since
                 ORDER BY c.campaign_id, c.finished_at, c.made_at) f;
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


def _ts(name: str, *, nullable: bool = True) -> sa.Column[object]:
    default = None if nullable else sa.text("now()")
    return sa.Column(name, sa.DateTime(timezone=True), server_default=default, nullable=nullable)


def _tenant_table(name: str, *columns: sa.schema.SchemaItem) -> None:
    op.create_table(
        name,
        sa.Column("id", sa.UUID(as_uuid=True), primary_key=True),
        sa.Column(
            "tenant_id",
            sa.UUID(as_uuid=True),
            sa.ForeignKey("organizations.id", ondelete="RESTRICT"),
            nullable=False,
        ),
        *columns,
        _ts("created_at", nullable=False),
        _ts("updated_at", nullable=False),
    )
    op.create_index(f"ix_{name}_tenant_id", name, ["tenant_id"])
    op.execute(f"ALTER TABLE {name} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {name} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {name} FOR ALL USING {_OWN_TENANT} "
        f"WITH CHECK {_OWN_TENANT}"
    )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "campaigns", sa.Column("dial_held_until", sa.DateTime(timezone=True), nullable=True)
    )
    _tenant_table(
        RELAYED,
        sa.Column("carrier", sa.Text(), nullable=False),
        sa.Column("carrier_call_id", sa.Text(), nullable=False),
        sa.Column("legs", sa.Integer(), nullable=False),
        _ts("began_at", nullable=False),
        _ts("over_at"),
        sa.CheckConstraint("legs IN (1, 2)", name=op.f(f"ck_{RELAYED}_legs_range")),
        sa.UniqueConstraint(
            "carrier_call_id", "carrier", name=op.f(f"uq_{RELAYED}_carrier_call_id_carrier")
        ),
    )
    _tenant_table(
        FINISHES,
        sa.Column(
            "campaign_id",
            sa.UUID(as_uuid=True),
            sa.ForeignKey("campaigns.id", ondelete="CASCADE"),
            nullable=False,
        ),
        _ts("made_at", nullable=False),
        sa.Column("state", sa.Text(), nullable=False),
        _ts("finish_at"),
        _ts("finish_from"),
        _ts("finish_to"),
        _ts("raw_from"),
        _ts("raw_to"),
        sa.Column("based_on", sa.Text(), nullable=True),
        sa.Column("calls_used", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("people_left", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("people_listed", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("counted", sa.Boolean(), nullable=False, server_default=sa.text("true")),
        _ts("finished_at"),
        sa.CheckConstraint("state IN ('ready', 'learning')", name=op.f(f"ck_{FINISHES}_state_enum")),
        sa.CheckConstraint(
            "based_on IS NULL OR based_on IN ('campaign', 'client', 'similar', 'everyone')",
            name=op.f(f"ck_{FINISHES}_based_on_enum"),
        ),
        sa.CheckConstraint(
            "(state = 'ready') = (finish_at IS NOT NULL AND finish_from IS NOT NULL "
            "AND finish_to IS NOT NULL AND raw_from IS NOT NULL AND raw_to IS NOT NULL "
            "AND based_on IS NOT NULL)",
            name=op.f(f"ck_{FINISHES}_ready_is_whole"),
        ),
    )
    op.create_index(
        f"ix_{FINISHES}_campaign_made", FINISHES, ["campaign_id", sa.text("made_at DESC")]
    )
    op.create_index(
        "ix_calls_on_now",
        "calls",
        ["tenant_id", "created_at"],
        postgresql_where=sa.text("status IN ('queued', 'ringing', 'in_progress')"),
    )
    op.create_index(
        "ix_voice_calls_line_open",
        "voice_calls",
        ["tenant_id", "created_at"],
        postgresql_where=sa.text("carrier_over_at IS NULL"),
    )
    op.create_table(
        CAPACITY,
        sa.Column("id", sa.SmallInteger(), primary_key=True, autoincrement=False),
        sa.Column("carrier_working", sa.Integer(), nullable=True),
        _ts("carrier_working_until"),
        _ts("carrier_refused_at"),
        sa.Column("carrier_refusals", sa.Integer(), nullable=False, server_default="0"),
        _ts("carrier_refusals_since"),
        sa.Column("carrier_listed", sa.Integer(), nullable=True),
        sa.Column("carrier_counted", sa.Integer(), nullable=True),
        sa.Column("carrier_unread", sa.Integer(), nullable=False, server_default="0"),
        _ts("carrier_compared_at"),
        sa.Column("inbound_lines", sa.Integer(), nullable=True),
        sa.Column("inbound_busiest", sa.Numeric(10, 3), nullable=True),
        _ts("inbound_at"),
        sa.Column("call_shapes", postgresql.JSONB(), nullable=True),
        sa.Column("finish_widening", sa.Numeric(6, 3), nullable=False, server_default="1"),
        sa.Column("finishes_scored", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("finishes_inside", sa.Integer(), nullable=False, server_default="0"),
        _ts("finishes_scored_at"),
        _ts("updated_at", nullable=False),
        sa.CheckConstraint("id = 1", name=op.f(f"ck_{CAPACITY}_one_row")),
        sa.CheckConstraint(
            "carrier_working IS NULL OR carrier_working >= 1",
            name=op.f(f"ck_{CAPACITY}_working_positive"),
        ),
    )
    op.execute(f"INSERT INTO {CAPACITY} (id) VALUES (1)")
    op.execute(_ENDED)
    op.execute(
        "CREATE TRIGGER campaign_finish_known AFTER UPDATE OF status, concurrency, calling_hours, "
        "calling_days, retry_policy ON campaigns FOR EACH ROW EXECUTE FUNCTION "
        "campaign_finish_known()"
    )
    op.execute(_SCORES)
    op.execute(_SCAN)
    op.execute(_INBOUND)
    op.execute(_SHAPES)


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute("DROP FUNCTION IF EXISTS outbound_call_shapes(timestamptz, uuid, uuid)")
    op.execute("DROP FUNCTION IF EXISTS inbound_call_hours(timestamptz)")
    op.execute("DROP FUNCTION IF EXISTS call_line_scan(interval, interval, text, uuid)")
    op.execute("DROP FUNCTION IF EXISTS campaign_finish_scores(timestamptz)")
    op.execute("DROP TRIGGER IF EXISTS campaign_finish_known ON campaigns")
    op.execute("DROP FUNCTION IF EXISTS campaign_finish_known()")
    op.drop_table(CAPACITY)
    for name in (FINISHES, RELAYED):
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {name}")
        op.drop_table(name)
    op.drop_index("ix_voice_calls_line_open", table_name="voice_calls")
    op.drop_index("ix_calls_on_now", table_name="calls")
    op.drop_column("campaigns", "dial_held_until")
