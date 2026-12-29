"""what a campaign plays instead of the agent talking

Revision ID: b7e4a2d9c5f3
Revises: a6d3f8b1c942
Create Date: 2026-12-29 21:00:00.000000

D-1335 (founder, 29 Dec 2026), docs/PLAY-A-MESSAGE.md.

* `campaign_messages`: every message made for a campaign, typed or recorded; FORCEd
  `tenant_isolation` (hard rule 1).
* `campaigns.plays_message`, `campaigns.message_id`: the choice, and the message calls play now.
* `calls.played_message_id`, `calls.played_s`: the message one call played and how long it was.
  `played_s` alone says that a call was a played one, so it outlives its campaign's messages.
* One usage row for each played call (`ux_usage_events_tenant_call_played`): the backstop behind the
  pipeline's lock, as `ux_usage_events_tenant_call_backup` is.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b7e4a2d9c5f3"
down_revision: str | None = "a6d3f8b1c942"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_GUC = "NULLIF(current_setting('app.tenant_id', true), '')"
_OWN_TENANT = f"(tenant_id = ({_GUC})::uuid)"


def upgrade() -> None:
    op.create_table(
        "campaign_messages",
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("campaign_id", sa.UUID(), nullable=False),
        sa.Column("source", sa.Text(), nullable=False),
        sa.Column("state", sa.Text(), nullable=False, server_default="making"),
        sa.Column("problem", sa.Text(), nullable=True),
        sa.Column("body", sa.Text(), nullable=True),
        sa.Column("begins_with", sa.Text(), nullable=True),
        sa.Column("voice_id", sa.Text(), nullable=True),
        sa.Column("file_name", sa.Text(), nullable=True),
        sa.Column("audio_key", sa.Text(), nullable=True),
        sa.Column("seconds", sa.Numeric(6, 1), nullable=True),
        sa.Column("bars", postgresql.ARRAY(sa.SmallInteger()), nullable=True),
        sa.Column("created_by", sa.UUID(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), nullable=False, server_default=sa.text("now()")
        ),
        sa.CheckConstraint(
            "source IN ('typed', 'recording')", name=op.f("ck_campaign_messages_source_enum")
        ),
        sa.CheckConstraint(
            "state IN ('making', 'ready', 'failed')", name=op.f("ck_campaign_messages_state_enum")
        ),
        sa.CheckConstraint(
            "state <> 'ready' OR (audio_key IS NOT NULL AND seconds > 0 AND body IS NOT NULL)",
            name=op.f("ck_campaign_messages_ready_is_whole"),
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_campaign_messages_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["campaign_id"],
            ["campaigns.id"],
            name=op.f("fk_campaign_messages_campaign_id_campaigns"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["created_by"],
            ["users.id"],
            name=op.f("fk_campaign_messages_created_by_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_campaign_messages")),
    )
    op.create_index(op.f("ix_campaign_messages_tenant_id"), "campaign_messages", ["tenant_id"])
    op.create_index(
        "ix_campaign_messages_campaign", "campaign_messages", ["campaign_id", "created_at"]
    )
    op.execute("ALTER TABLE campaign_messages ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE campaign_messages FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY tenant_isolation ON campaign_messages FOR ALL "
        f"USING {_OWN_TENANT} WITH CHECK {_OWN_TENANT}"
    )

    op.add_column(
        "campaigns",
        sa.Column("plays_message", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    op.add_column("campaigns", sa.Column("message_id", sa.UUID(), nullable=True))
    op.create_foreign_key(
        op.f("fk_campaigns_message_id_campaign_messages"),
        "campaigns",
        "campaign_messages",
        ["message_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.add_column("calls", sa.Column("played_message_id", sa.UUID(), nullable=True))
    op.add_column("calls", sa.Column("played_s", sa.Numeric(6, 1), nullable=True))
    op.create_foreign_key(
        op.f("fk_calls_played_message_id_campaign_messages"),
        "calls",
        "campaign_messages",
        ["played_message_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_calls_played_message",
        "calls",
        ["played_message_id"],
        postgresql_where=sa.text("played_message_id IS NOT NULL"),
    )
    op.execute(
        "CREATE UNIQUE INDEX ux_usage_events_tenant_call_played ON usage_events "
        "(tenant_id, call_id) WHERE meta->>'kind' = 'played_message'"
    )


def downgrade() -> None:
    op.execute("DROP INDEX IF EXISTS ux_usage_events_tenant_call_played")
    op.drop_index("ix_calls_played_message", table_name="calls")
    op.drop_constraint(
        op.f("fk_calls_played_message_id_campaign_messages"), "calls", type_="foreignkey"
    )
    op.drop_column("calls", "played_s")
    op.drop_column("calls", "played_message_id")
    op.drop_constraint(
        op.f("fk_campaigns_message_id_campaign_messages"), "campaigns", type_="foreignkey"
    )
    op.drop_column("campaigns", "message_id")
    op.drop_column("campaigns", "plays_message")
    op.drop_table("campaign_messages")
