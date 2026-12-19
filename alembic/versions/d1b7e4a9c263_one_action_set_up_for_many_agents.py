"""one action set-up for the client, used by its agents (D-1155)

Revision ID: d1b7e4a9c263
Revises: c5a9e3f7b218
Create Date: 2026-12-19 23:30:00.000000

* `action_setups`: an in-call action as the CLIENT set it up, once. Tenant table, FORCEd RLS.
* `action_tools.setup_id`: the set-up an agent's action comes from. `action_tools` stays the
  row every call reads, with every value in it, so nothing on a live call changes and the
  release before this one still runs on the same rows after a rollback.
* `action_tools.own_settings`: the settings this agent keeps for itself, by name. An edit to
  the set-up reaches every other setting.

EXISTING ROWS. Each action becomes a set-up of its own, used by the agent that has it: the
set-up takes the action's id, its values are copied as they stand, and no value of
`action_tools` is written but the link. Two that are alike are never joined here.

A row the previous release writes during a deploy has no link; `actions/setups.ensure_setup`
makes it when the row is next edited.

DOWNGRADE drops the link and the table. Every agent keeps its actions, which hold their values
themselves; a set-up no agent uses is lost.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "d1b7e4a9c263"
down_revision: str | None = "c5a9e3f7b218"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_KINDS = "'custom_api', 'whatsapp', 'calendar', 'sheets', 'payment_link', 'crm', 'caller_lookup'"
_PROVIDERS = (
    "'aisensy', 'meta_cloud', 'interakt', 'custom', 'google', 'zoho', 'hubspot', 'razorpay', "
    "'sheet', 'api'"
)
_COPIED = (
    "id, tenant_id, kind, provider, name, description, trigger, pre_call_message, "
    "credential_id, config, params, created_at, updated_at"
)
#: Run as they stand by `tests/shared_actions_test.py` too, to hold "nothing changes".
COPY_SQL = f"INSERT INTO action_setups ({_COPIED}) SELECT {_COPIED} FROM action_tools"
LINK_SQL = "UPDATE action_tools SET setup_id = id"


def _stamp(name: str) -> sa.Column[sa.DateTime]:
    return sa.Column(
        name, sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
    )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        "action_setups",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("provider", sa.String(), nullable=True),
        sa.Column("name", sa.String(), nullable=False),
        sa.Column("description", sa.Text(), nullable=False),
        sa.Column("trigger", sa.String(), server_default="during_call", nullable=False),
        sa.Column("pre_call_message", sa.Text(), nullable=True),
        sa.Column("credential_id", sa.UUID(), nullable=True),
        sa.Column("config", postgresql.JSONB(), nullable=False),
        sa.Column("params", postgresql.JSONB(), nullable=False),
        sa.Column("every_agent", sa.Boolean(), server_default="false", nullable=False),
        _stamp("created_at"),
        _stamp("updated_at"),
        sa.CheckConstraint(f"kind IN ({_KINDS})", name=op.f("ck_action_setups_kind_enum")),
        sa.CheckConstraint(
            "trigger IN ('during_call', 'after_call')", name=op.f("ck_action_setups_trigger_enum")
        ),
        sa.CheckConstraint(
            f"provider IS NULL OR provider IN ({_PROVIDERS})",
            name=op.f("ck_action_setups_provider_enum"),
        ),
        sa.CheckConstraint("length(btrim(name)) > 0", name=op.f("ck_action_setups_name_not_blank")),
        # What messages a customer or asks for money is switched on agent by agent.
        sa.CheckConstraint(
            "NOT (every_agent AND kind IN ('whatsapp', 'payment_link'))",
            name=op.f("ck_action_setups_every_agent_kind"),
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_action_setups_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["credential_id"],
            ["integration_credentials.id"],
            name=op.f("fk_action_setups_credential_id_integration_credentials"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_action_setups")),
    )
    op.create_index("ix_action_setups_tenant_id", "action_setups", ["tenant_id"])
    op.add_column("action_tools", sa.Column("setup_id", sa.UUID(), nullable=True))
    op.add_column(
        "action_tools",
        sa.Column(
            "own_settings", postgresql.ARRAY(sa.String()), server_default="{}", nullable=False
        ),
    )
    # The owner is subject to a FORCEd policy, so it would copy and link nothing.
    op.execute("ALTER TABLE action_tools NO FORCE ROW LEVEL SECURITY")
    op.execute(COPY_SQL)
    op.execute(LINK_SQL)
    op.execute("ALTER TABLE action_tools FORCE ROW LEVEL SECURITY")
    op.create_foreign_key(
        op.f("fk_action_tools_setup_id_action_setups"),
        "action_tools",
        "action_setups",
        ["setup_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index("ix_action_tools_setup_id", "action_tools", ["setup_id"])

    op.execute("ALTER TABLE action_setups ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE action_setups FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY tenant_isolation ON action_setups USING ("
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)"
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_index("ix_action_tools_setup_id", table_name="action_tools")
    op.drop_constraint(
        op.f("fk_action_tools_setup_id_action_setups"), "action_tools", type_="foreignkey"
    )
    op.drop_column("action_tools", "own_settings")
    op.drop_column("action_tools", "setup_id")
    op.execute("DROP POLICY IF EXISTS tenant_isolation ON action_setups")
    op.drop_index("ix_action_setups_tenant_id", table_name="action_setups")
    op.drop_table("action_setups")
