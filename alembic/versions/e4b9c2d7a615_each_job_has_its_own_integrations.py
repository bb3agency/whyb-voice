"""each campaign and inbound line has its own say over its agent's integrations (D-1178)

Revision ID: e4b9c2d7a615
Revises: c8a1f6d3e9b2
Create Date: 2026-12-22 20:00:00.000000

* `job_actions`: what one campaign or inbound line does with one of its agent's actions: on or
  off, and the settings it changed. NO ROW means on, with the shared set-up, so a new campaign
  or line works at once.
* `outbound_webhooks.every_call`: a destination for the whole business, or one that only the
  campaigns and lines that chose it send to.
* `job_destinations`: one campaign's or line's choice about one destination. NO ROW means "as
  the destination says".
* `action_invocations.credential_id`: the account a run used, now that one action can run on
  more than one.

EXISTING ROWS keep doing what they do. An action a line had switched off becomes a row that is
off; everything else has no row, which is on and shared, as before. Every destination stays one
for the whole business. `inbound_lines.actions_off` is kept in step by the application so that
the release before this one still honours it after a rollback.

DOWNGRADE drops the tables: a campaign or line goes back to its agent's own settings, and a
destination that only some of them used is switched off rather than sent every call.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "e4b9c2d7a615"
down_revision: str | None = "c8a1f6d3e9b2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: Run as it stands by `tests/job_integrations_test.py` too.
CARRY_LINES_SQL = (
    "INSERT INTO job_actions (id, tenant_id, tool_id, inbound_line_id, enabled) "
    "SELECT gen_random_uuid(), l.tenant_id, t.id, l.id, false FROM inbound_lines l "
    "JOIN action_tools t ON t.agent_id = l.agent_id AND t.name = ANY(l.actions_off)"
)


def _columns(name: str, *extra: sa.schema.SchemaItem) -> list[sa.schema.SchemaItem]:
    return [
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("campaign_id", sa.UUID(), nullable=True),
        sa.Column("inbound_line_id", sa.UUID(), nullable=True),
        sa.Column("enabled", sa.Boolean(), nullable=False),
        *[
            sa.Column(
                stamp, sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
            )
            for stamp in ("created_at", "updated_at")
        ],
        *extra,
        sa.CheckConstraint(
            "(campaign_id IS NULL) <> (inbound_line_id IS NULL)", name=op.f(f"ck_{name}_one_job")
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f(f"fk_{name}_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["campaign_id"],
            ["campaigns.id"],
            name=op.f(f"fk_{name}_campaign_id_campaigns"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["inbound_line_id"],
            ["inbound_lines.id"],
            name=op.f(f"fk_{name}_inbound_line_id_inbound_lines"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{name}")),
    ]


def _secure(name: str) -> None:
    op.execute(f"ALTER TABLE {name} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {name} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {name} USING ("
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)"
    )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        "job_actions",
        *_columns(
            "job_actions",
            sa.Column("tool_id", sa.UUID(), nullable=False),
            sa.Column(
                "own_settings", postgresql.ARRAY(sa.String()), server_default="{}", nullable=False
            ),
            sa.Column("settings", postgresql.JSONB(), server_default="{}", nullable=False),
            sa.Column("credential_id", sa.UUID(), nullable=True),
            sa.ForeignKeyConstraint(
                ["tool_id"],
                ["action_tools.id"],
                name=op.f("fk_job_actions_tool_id_action_tools"),
                ondelete="CASCADE",
            ),
            sa.ForeignKeyConstraint(
                ["credential_id"],
                ["integration_credentials.id"],
                name=op.f("fk_job_actions_credential_id_integration_credentials"),
                ondelete="SET NULL",
            ),
        ),
    )
    op.create_index("ix_job_actions_tenant_id", "job_actions", ["tenant_id"])
    op.create_table(
        "job_destinations",
        *_columns(
            "job_destinations",
            sa.Column("endpoint_id", sa.UUID(), nullable=False),
            sa.ForeignKeyConstraint(
                ["endpoint_id"],
                ["outbound_webhooks.id"],
                name=op.f("fk_job_destinations_endpoint_id_outbound_webhooks"),
                ondelete="CASCADE",
            ),
        ),
    )
    op.create_index("ix_job_destinations_tenant_id", "job_destinations", ["tenant_id"])
    for table, column in (("job_actions", "tool_id"), ("job_destinations", "endpoint_id")):
        op.create_index(f"ix_{table}_{column}", table, [column])
        for job in ("campaign_id", "inbound_line_id"):
            op.create_index(
                f"uq_{table}_{job}",
                table,
                [job, column],
                unique=True,
                postgresql_where=sa.text(f"{job} IS NOT NULL"),
            )
    op.add_column(
        "outbound_webhooks",
        sa.Column("every_call", sa.Boolean(), server_default="true", nullable=False),
    )
    # No foreign key: the log outlives a disconnected account, as `agent_id` does its agent.
    op.add_column("action_invocations", sa.Column("credential_id", sa.UUID(), nullable=True))
    # The owner is subject to a FORCEd policy, so it would read nothing. Each table is named
    # in full because `tests/migration_rls_bracket_test.py` reads the text and runs no loop.
    op.execute("ALTER TABLE inbound_lines NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE action_tools NO FORCE ROW LEVEL SECURITY")
    op.execute(CARRY_LINES_SQL)
    op.execute("ALTER TABLE inbound_lines FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE action_tools FORCE ROW LEVEL SECURITY")
    _secure("job_actions")
    _secure("job_destinations")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute("ALTER TABLE outbound_webhooks NO FORCE ROW LEVEL SECURITY")
    op.execute("UPDATE outbound_webhooks SET active = false WHERE NOT every_call")
    op.execute("ALTER TABLE outbound_webhooks FORCE ROW LEVEL SECURITY")
    op.drop_column("outbound_webhooks", "every_call")
    op.drop_column("action_invocations", "credential_id")
    op.drop_table("job_destinations")
    op.drop_table("job_actions")
