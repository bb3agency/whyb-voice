"""a client can ask us for something, and an operator says yes or no (D-1225)

Revision ID: d2f6b9a4c815
Revises: c8e2a5d7f190
Create Date: 2026-12-26 12:00:00.000000

`client_requests`: one row per "Ask us" (`tenancy/client_requests`). Tenant data, FORCEd
`tenant_isolation` like every other tenant table. At most one request is open per client, kind
and subject: the unique partial index is what makes a second tap return the open one.

`open_client_request_scan()` returns every client's open requests for the operators' list, in the
shape of `open_call_line_request_scan()` (f2c6a8d4b1e3): SECURITY INVOKER, one organization at a
time under its own policy, `app.tenant_id` put back on the way out.

No DML, so no NO FORCE / FORCE bracket. Reversible: `downgrade()` drops the function, the policy,
the indexes and the table.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d2f6b9a4c815"
down_revision: str | Sequence[str] | None = "c8e2a5d7f190"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "client_requests"
# Literal copies of `tenancy/models.CLIENT_REQUEST_*`: a migration states the schema it made.
_TEXT_MAX, _SUBJECT_MAX = 280, 320

_SCAN = """
CREATE OR REPLACE FUNCTION open_client_request_scan()
RETURNS TABLE (
    scanned_tenant_id uuid,
    id uuid,
    kind text,
    subject_label text,
    note text,
    asked_by text,
    created_at timestamptz
)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    ids uuid[];
    t uuid;
BEGIN
    SELECT coalesce(array_agg(o.id), '{}') INTO ids
      FROM organizations o WHERE o.deleted_at IS NULL;
    FOREACH t IN ARRAY ids LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY
            SELECT r.tenant_id, r.id, r.kind, r.subject_label, r.note,
                   (SELECT coalesce(u.name, u.email)::text FROM users u WHERE u.id = r.requested_by),
                   r.created_at
              FROM client_requests r
             WHERE r.tenant_id = t AND r.status = 'open';
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        _TABLE,
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("requested_by", sa.UUID(), nullable=True),
        sa.Column("kind", sa.Text(), nullable=False),
        sa.Column("subject", sa.Text(), server_default="", nullable=False),
        sa.Column("subject_label", sa.Text(), nullable=True),
        sa.Column("note", sa.Text(), nullable=True),
        sa.Column("status", sa.Text(), server_default="open", nullable=False),
        sa.Column("resolved_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("resolved_by", sa.UUID(), nullable=True),
        sa.Column("answer", sa.Text(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_client_requests_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["requested_by"],
            ["users.id"],
            name=op.f("fk_client_requests_requested_by_users"),
            ondelete="SET NULL",
        ),
        sa.ForeignKeyConstraint(
            ["resolved_by"],
            ["admin_users.id"],
            name=op.f("fk_client_requests_resolved_by_admin_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_client_requests")),
        sa.CheckConstraint(
            "status IN ('open', 'done', 'declined')", name=op.f("ck_client_requests_status_enum")
        ),
        sa.CheckConstraint(
            "char_length(kind) BETWEEN 1 AND 40", name=op.f("ck_client_requests_kind_length")
        ),
        sa.CheckConstraint(
            f"char_length(subject) <= {_SUBJECT_MAX}",
            name=op.f("ck_client_requests_subject_length"),
        ),
        sa.CheckConstraint(
            f"note IS NULL OR char_length(note) BETWEEN 1 AND {_TEXT_MAX}",
            name=op.f("ck_client_requests_note_length"),
        ),
        sa.CheckConstraint(
            f"answer IS NULL OR char_length(answer) BETWEEN 1 AND {_TEXT_MAX}",
            name=op.f("ck_client_requests_answer_length"),
        ),
        sa.CheckConstraint(
            "(status = 'open') = (resolved_at IS NULL)",
            name=op.f("ck_client_requests_resolved_when_closed"),
        ),
        sa.CheckConstraint(
            "status <> 'declined' OR answer IS NOT NULL",
            name=op.f("ck_client_requests_reason_when_declined"),
        ),
    )
    op.create_index(op.f("ix_client_requests_tenant_id"), _TABLE, ["tenant_id"], unique=False)
    op.create_index(
        "uq_client_requests_one_open",
        _TABLE,
        ["tenant_id", "kind", "subject"],
        unique=True,
        postgresql_where=sa.text("status = 'open'"),
    )
    op.execute(f"ALTER TABLE {_TABLE} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {_TABLE} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {_TABLE} USING ("
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)"
    )
    op.execute(_SCAN)


def downgrade() -> None:
    op.execute("DROP FUNCTION IF EXISTS open_client_request_scan()")
    op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {_TABLE}")
    op.drop_index("uq_client_requests_one_open", table_name=_TABLE)
    op.drop_index(op.f("ix_client_requests_tenant_id"), table_name=_TABLE)
    op.drop_table(_TABLE)
