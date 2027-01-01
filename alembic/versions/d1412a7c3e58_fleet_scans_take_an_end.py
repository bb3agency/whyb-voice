"""The fleet's three scans take the end of the dates too (D-1412)

Revision ID: d1412a7c3e58
Revises: e5b9c3d7a1f4
Create Date: 2027-01-01 13:00:00.000000

`call_reply_scan`, `call_speed_scan` and `copilot_quality_scan` took only where to begin, so a week
of last spring was read by going through every client's calls from then until now. Each gains a
second form, `(since, until)`, that stops at `until`; the body is otherwise the first form's.

The first forms stay: the release before this one calls them while this one is being put up, and
after a roll-back. SECURITY INVOKER as before, entering each tenant under its own `app.tenant_id`,
called from an `admin_session()`. No table and no policy changes. `downgrade()` drops the new forms.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "d1412a7c3e58"
down_revision: str | None = "e5b9c3d7a1f4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def _scan(name: str, columns: str, body: str) -> str:
    return f"""
CREATE FUNCTION {name}(since timestamptz, until timestamptz)
RETURNS TABLE ({columns})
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
        {body}
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


_REPLY = _scan(
    "call_reply_scan",
    """
    scanned_tenant_id uuid, call_id uuid, agent_id uuid, agent_name text,
    started_at timestamptz, quality jsonb, slow_reply boolean, voice_tier text,
    voice_settings jsonb, timeline jsonb""",
    """
        RETURN QUERY
            SELECT t, c.id, c.agent_id, a.name::text, c.started_at, c.engine_quality,
                   EXISTS (SELECT 1 FROM call_engine_signals s
                           WHERE s.engine_call_id = c.engine_call_id AND s.kind = 'slow_reply'),
                   (SELECT max(u.meta ->> 'voice_tier') FROM usage_events u
                     WHERE u.call_id = c.id), c.voice_settings, c.engine_timeline
              FROM calls c
              LEFT JOIN agents a ON a.id = c.agent_id
             WHERE c.started_at >= since AND c.started_at < until AND c.status = 'completed';""",
)

_SPEED = _scan(
    "call_speed_scan",
    """
    scanned_tenant_id uuid, started_at timestamptz, language text, status text,
    duration_s integer, answer_median double precision, answer_p90 double precision,
    test_call boolean""",
    """
        RETURN QUERY
            SELECT t, c.started_at,
                   COALESCE(c.summary_language, a.language_primary)::text,
                   c.status::text,
                   c.duration_s,
                   (c.engine_quality ->> 'answer_ms_median')::float8,
                   (c.engine_quality ->> 'answer_ms_p90')::float8,
                   (c.trial_call OR c.paid_test_call)
              FROM calls c
              LEFT JOIN agents a ON a.id = c.agent_id
             WHERE c.started_at >= since AND c.started_at < until;""",
)

_PIP = _scan(
    "copilot_quality_scan",
    """
    scanned_tenant_id uuid, kind text, turn_id uuid, created_at timestamptz,
    tools text[], failed_tools text[], refused_tools text[],
    acted boolean, kept boolean, undone boolean, proposed_tool text, navigated boolean,
    provider text, fell_back boolean, first_token_ms integer, total_ms integer,
    completed boolean, refusal text, vote text, vote_reason text,
    action_tool text, action_tier text, action_status text, action_source text,
    vote_note text, voted_at timestamptz""",
    """
        RETURN QUERY
            SELECT t, 'answer'::text, a.turn_id, a.created_at,
                   a.tools::text[], a.failed_tools::text[], a.refused_tools::text[],
                   cardinality(a.action_ids) > 0,
                   EXISTS (SELECT 1 FROM copilot_actions x
                            WHERE x.id = ANY (a.action_ids) AND x.status = 'done'),
                   EXISTS (SELECT 1 FROM copilot_actions x
                            WHERE x.id = ANY (a.action_ids) AND x.status = 'undone'),
                   a.proposed_tool::text, a.navigated, a.provider::text, a.fell_back,
                   a.first_token_ms, a.total_ms, a.completed, a.refusal::text,
                   a.vote::text, a.vote_reason::text,
                   NULL::text, NULL::text, NULL::text, NULL::text,
                   a.vote_note::text, a.voted_at
              FROM copilot_answer_outcomes a
             WHERE a.created_at >= since AND a.created_at < until;
        RETURN QUERY
            SELECT t, 'action'::text, NULL::uuid, x.created_at,
                   NULL::text[], NULL::text[], NULL::text[],
                   NULL::boolean, NULL::boolean, NULL::boolean, NULL::text, NULL::boolean,
                   NULL::text, NULL::boolean, NULL::integer, NULL::integer, NULL::boolean,
                   NULL::text, NULL::text, NULL::text,
                   x.tool::text, x.tier::text, x.status::text, x.source::text,
                   NULL::text, NULL::timestamptz
              FROM copilot_actions x
             WHERE x.created_at >= since AND x.created_at < until;""",
)


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for statement in (_REPLY, _SPEED, _PIP):
        op.execute(statement)


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for name in ("call_reply_scan", "call_speed_scan", "copilot_quality_scan"):
        op.execute(f"DROP FUNCTION IF EXISTS {name}(timestamptz, timestamptz)")
