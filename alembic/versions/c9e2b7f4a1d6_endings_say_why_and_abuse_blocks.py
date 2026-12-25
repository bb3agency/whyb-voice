"""why a reopened or departed pause happened, and who may not open a new account

Revision ID: c9e2b7f4a1d6
Revises: b7d4e9a2c613
Create Date: 2026-12-26 09:30:00.000000

* `campaigns.auto_pause_reason` also takes `account_reopened`: a campaign that was running
  when the account closed comes back paused.
* `follow_ups.pause_reason` says the same of a Follow-up. NULL is a pause a person made, or
  no pause. No CHECK ties it to the `paused` status: the image before this release resumes a
  Follow-up without clearing it, and a rollback to that image must not fail there.
* `outbound_webhooks.pause_reason` tells a destination paused because the person whose API
  key made it left the team from one the breaker paused after three days of failures (NULL).
* `signup_blocks`: the owners of an account closed for abuse, as keyed one-way references of
  the login and the email address (`tenancy/signup_blocks.py`), never the address. It outlives
  the account's erasure. Tenant data, so the FORCEd `tenant_isolation` policy ships here (hard
  rule 1; the cross-tenant zero-rows proof is `tests/account_abuse_block_test.py`). Sign-up
  has no tenant to be in, so a second FOR SELECT policy opens the table to
  `db/session.credential_session` and to no other session.

The campaigns CHECK is replaced NOT VALID then validated, under `lock_timeout`. Downgrade
first turns the new campaign reason into a person's pause, or the old CHECK would refuse the
rows; the RLS bracket is what lets that UPDATE see them. The blocks are lost with their table.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c9e2b7f4a1d6"
down_revision: str | None = "b7d4e9a2c613"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CAMPAIGN_CHECK = "ck_campaigns_auto_pause_reason_enum"
_BEFORE = "('complaint_spike', 'out_of_credit', 'spend_cap')"
_AFTER = "('complaint_spike', 'out_of_credit', 'spend_cap', 'account_reopened')"
_BLOCKS = "signup_blocks"
_OWN_TENANT = "(tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)"


def _campaign_reasons(allowed: str) -> None:
    op.execute(f"ALTER TABLE campaigns DROP CONSTRAINT IF EXISTS {_CAMPAIGN_CHECK}")
    op.execute(
        f"ALTER TABLE campaigns ADD CONSTRAINT {_CAMPAIGN_CHECK} CHECK "
        f"(auto_pause_reason IS NULL OR auto_pause_reason IN {allowed}) NOT VALID"
    )
    op.execute(f"ALTER TABLE campaigns VALIDATE CONSTRAINT {_CAMPAIGN_CHECK}")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    _campaign_reasons(_AFTER)

    op.add_column("follow_ups", sa.Column("pause_reason", sa.String(), nullable=True))
    op.create_check_constraint(
        op.f("ck_follow_ups_pause_reason_enum"),
        "follow_ups",
        "pause_reason IS NULL OR pause_reason = 'account_reopened'",
    )
    op.add_column("outbound_webhooks", sa.Column("pause_reason", sa.String(), nullable=True))
    op.create_check_constraint(
        op.f("ck_outbound_webhooks_pause_reason_enum"),
        "outbound_webhooks",
        "pause_reason IS NULL OR pause_reason = 'key_maker_left'",
    )

    op.create_table(
        _BLOCKS,
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("subject_ref", sa.Text(), nullable=False),
        sa.Column("kek_id", sa.Integer(), nullable=False),
        sa.Column("lifted_at", sa.DateTime(timezone=True), nullable=True),
        sa.Column("lifted_by", sa.Uuid(), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.CheckConstraint("kind IN ('login', 'email')", name=op.f("ck_signup_blocks_kind_enum")),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_signup_blocks_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_signup_blocks")),
    )
    op.create_index(op.f("ix_signup_blocks_tenant_id"), _BLOCKS, ["tenant_id"])
    op.create_index(
        "ix_signup_blocks_live_ref",
        _BLOCKS,
        ["subject_ref"],
        postgresql_where=sa.text("lifted_at IS NULL"),
    )
    op.create_index(
        "uq_signup_blocks_live",
        _BLOCKS,
        ["tenant_id", "subject_ref"],
        unique=True,
        postgresql_where=sa.text("lifted_at IS NULL"),
    )
    op.execute(f"ALTER TABLE {_BLOCKS} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {_BLOCKS} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {_BLOCKS} FOR ALL "
        f"USING {_OWN_TENANT} WITH CHECK {_OWN_TENANT}"
    )
    op.execute(
        f"CREATE POLICY signup_lookup ON {_BLOCKS} FOR SELECT "
        "USING (NULLIF(current_setting('app.tenant_id', true), '') IS NULL "
        "AND current_setting('app.auth', true) = 'on')"
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(f"DROP POLICY IF EXISTS signup_lookup ON {_BLOCKS}")
    op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {_BLOCKS}")
    op.drop_table(_BLOCKS)
    op.drop_constraint(op.f("ck_outbound_webhooks_pause_reason_enum"), "outbound_webhooks")
    op.drop_column("outbound_webhooks", "pause_reason")
    op.drop_constraint(op.f("ck_follow_ups_pause_reason_enum"), "follow_ups")
    op.drop_column("follow_ups", "pause_reason")
    op.execute("ALTER TABLE campaigns NO FORCE ROW LEVEL SECURITY")
    op.execute(
        "UPDATE campaigns SET auto_pause_reason = NULL "
        "WHERE auto_pause_reason = 'account_reopened'"
    )
    op.execute("ALTER TABLE campaigns FORCE ROW LEVEL SECURITY")
    _campaign_reasons(_BEFORE)
