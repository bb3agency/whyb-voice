"""what a client and we agreed about a monthly amount

Revision ID: b4e9d2c7a615
Revises: d6b2f8a4c913
Create Date: 2026-12-29

D-1326. `commitment_events`: an offer an operator sent, and what became of it, each a row of its own.
Rows of one `commitment_id` are one agreement: `offered` carries the amount and the two prices,
`accepted` who accepted and the exact words they saw. Nothing is ever changed, so what was agreed can
be shown years later. The price itself is the client's own price (`client_prices`), written in the same
transaction.

A client may also take back something it asked us for: `client_requests.status` gains `withdrawn`.

DOWNGRADE drops the table: the prices already agreed stay in `client_prices` and on the credit bought at them. A request taken back reads as one we declined.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b4e9d2c7a615"
down_revision: str | Sequence[str] | None = "d6b2f8a4c913"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

TABLE = "commitment_events"
_STATUS_CK = "ck_client_requests_status_enum"


def _request_statuses(statuses: str) -> None:
    op.drop_constraint(op.f(_STATUS_CK), "client_requests", type_="check")
    op.create_check_constraint(op.f(_STATUS_CK), "client_requests", f"status IN ({statuses})")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    _request_statuses("'open', 'done', 'declined', 'withdrawn'")
    op.create_table(
        TABLE,
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("commitment_id", sa.UUID(), nullable=False),
        sa.Column("event", sa.Text(), nullable=False),
        sa.Column("monthly_inr", sa.Numeric(14, 2), nullable=True),
        sa.Column("clear_inr_per_min", sa.Numeric(12, 4), nullable=True),
        sa.Column("studio_inr_per_min", sa.Numeric(12, 4), nullable=True),
        sa.Column("open_until", sa.Date(), nullable=True),
        sa.Column("shown", sa.Text(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=True),
        sa.Column("by_admin", sa.UUID(), nullable=True),
        sa.Column("by_user", sa.UUID(), nullable=True),
        sa.Column("at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False),
        sa.CheckConstraint(
            "event IN ('offered', 'accepted', 'declined', 'withdrawn', 'ended')",
            name=op.f(f"ck_{TABLE}_event_enum"),
        ),
        sa.CheckConstraint(
            "(event = 'offered') = (monthly_inr IS NOT NULL AND clear_inr_per_min IS NOT NULL "
            "AND studio_inr_per_min IS NOT NULL AND open_until IS NOT NULL)",
            name=op.f(f"ck_{TABLE}_terms_on_the_offer"),
        ),
        sa.CheckConstraint("monthly_inr > 0", name=op.f(f"ck_{TABLE}_amount_positive")),
        sa.CheckConstraint("clear_inr_per_min > 0", name=op.f(f"ck_{TABLE}_clear_positive")),
        sa.CheckConstraint(
            "studio_inr_per_min >= clear_inr_per_min", name=op.f(f"ck_{TABLE}_studio_not_below")
        ),
        sa.CheckConstraint(
            "event <> 'accepted' OR (shown IS NOT NULL AND by_user IS NOT NULL)",
            name=op.f(f"ck_{TABLE}_accepted_with_words"),
        ),
        sa.CheckConstraint(
            "event <> 'ended' OR btrim(coalesce(reason, '')) <> ''",
            name=op.f(f"ck_{TABLE}_ended_with_reason"),
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f(f"fk_{TABLE}_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["by_admin"],
            ["admin_users.id"],
            name=op.f(f"fk_{TABLE}_by_admin_admin_users"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{TABLE}")),
    )
    op.execute(f"CREATE INDEX ix_{TABLE}_latest ON {TABLE} (tenant_id, at DESC, id DESC)")
    # One of each event for an agreement, and one answer to an offer: two owners pressing at once,
    # or an operator taking it back as they accept, leave one row.
    op.execute(f"CREATE UNIQUE INDEX ux_{TABLE}_once ON {TABLE} (commitment_id, event)")
    op.execute(
        f"CREATE UNIQUE INDEX ux_{TABLE}_one_answer ON {TABLE} (commitment_id) "
        "WHERE event IN ('accepted', 'declined', 'withdrawn')"
    )

    op.execute(f"ALTER TABLE {TABLE} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {TABLE} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {TABLE} USING ("
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)"
    )

    # ALWAYS: a restore runs as `session_replication_role = replica`, which skips ORIGIN triggers.
    op.execute(
        f"CREATE TRIGGER {TABLE}_append_only BEFORE UPDATE OR DELETE ON {TABLE} "
        "FOR EACH ROW EXECUTE FUNCTION whyb_forbid_mutation()"
    )
    op.execute(
        f"CREATE TRIGGER {TABLE}_forbid_truncate BEFORE TRUNCATE ON {TABLE} "
        "FOR EACH STATEMENT EXECUTE FUNCTION whyb_forbid_truncate()"
    )
    op.execute(f"ALTER TABLE {TABLE} ENABLE ALWAYS TRIGGER {TABLE}_append_only")
    op.execute(f"ALTER TABLE {TABLE} ENABLE ALWAYS TRIGGER {TABLE}_forbid_truncate")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_table(TABLE)
    # FORCE binds a non-superuser owner to the fail-closed policy, so it is lifted for the statement.
    op.execute("ALTER TABLE client_requests NO FORCE ROW LEVEL SECURITY")
    try:
        op.execute(
            "UPDATE client_requests SET status = 'declined', answer = 'Taken back.' "
            "WHERE status = 'withdrawn'"
        )
    finally:
        op.execute("ALTER TABLE client_requests FORCE ROW LEVEL SECURITY")
    _request_statuses("'open', 'done', 'declined'")
