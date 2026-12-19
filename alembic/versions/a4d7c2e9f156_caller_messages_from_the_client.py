"""the messages to a client's callers, sent from the client's own WhatsApp (D-1152)

Revision ID: a4d7c2e9f156
Revises: c3f8a1d6e2b7
Create Date: 2026-12-19

1. `organizations.missed_call_message_enabled`, off by default: the missed-call WhatsApp now
   goes from the client's own number and Meta charges the client's card, so its owner turns it on.
   `save_number_message_enabled` keeps each client's present choice.
2. `caller_message_providers` (tenant, FORCE-RLS): for a client on a pasted AiSensy, Interakt or
   Meta key, the name and language its owner set one message up under at that company. Deleting
   the key deletes it.
3. `save_number_messages`: which WhatsApp account sent it, the one-way `message_ref` a failed
   delivery is matched by, and the `not_delivered` status that report leaves.

The downgrade folds `not_delivered` into `failed`, the older word for a message that did not go.
"""

from __future__ import annotations

from collections.abc import Sequence

import sqlalchemy as sa
from sqlalchemy.dialects import postgresql

from alembic import op

revision: str = "a4d7c2e9f156"
down_revision: str | Sequence[str] | None = "c3f8a1d6e2b7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

PROVIDERS = "caller_message_providers"
SAVES = "save_number_messages"
_OWN_TENANT = "(tenant_id = (NULLIF(current_setting('app.tenant_id', true), ''))::uuid)"


def _saves_status(values: tuple[str, ...]) -> None:
    op.execute(f"ALTER TABLE {SAVES} DROP CONSTRAINT ck_{SAVES}_status_enum")
    op.execute(
        f"ALTER TABLE {SAVES} ADD CONSTRAINT ck_{SAVES}_status_enum CHECK (status IN {values!r})"
    )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "organizations",
        sa.Column(
            "missed_call_message_enabled",
            sa.Boolean(),
            server_default=sa.false(),
            nullable=False,
        ),
    )

    op.create_table(
        PROVIDERS,
        sa.Column("id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("tenant_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("message", sa.String(length=16), nullable=False),
        sa.Column("credential_id", postgresql.UUID(as_uuid=True), nullable=False),
        sa.Column("template", sa.String(length=512), nullable=False),
        sa.Column("language", sa.String(length=16), nullable=False),
        sa.Column("phone_number_id", sa.String(length=64), nullable=True),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.Column(
            "updated_at", sa.DateTime(timezone=True), server_default=sa.func.now(), nullable=False
        ),
        sa.CheckConstraint(
            "message IN ('missed_call', 'save_number')", name=op.f(f"ck_{PROVIDERS}_message_enum")
        ),
        sa.CheckConstraint(
            "phone_number_id IS NULL OR phone_number_id ~ '^[0-9]{1,64}$'",
            name=op.f(f"ck_{PROVIDERS}_phone_number_id_digits"),
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f(f"fk_{PROVIDERS}_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["credential_id"],
            ["integration_credentials.id"],
            name=op.f(f"fk_{PROVIDERS}_credential_id_integration_credentials"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f(f"pk_{PROVIDERS}")),
        sa.UniqueConstraint("tenant_id", "message", name=op.f(f"uq_{PROVIDERS}_tenant_id_message")),
    )
    op.create_index(op.f(f"ix_{PROVIDERS}_credential_id"), PROVIDERS, ["credential_id"])
    op.execute(f"ALTER TABLE {PROVIDERS} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {PROVIDERS} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {PROVIDERS} FOR ALL "
        f"USING {_OWN_TENANT} WITH CHECK {_OWN_TENANT}"
    )

    op.add_column(SAVES, sa.Column("account_id", postgresql.UUID(as_uuid=True), nullable=True))
    op.create_foreign_key(
        op.f(f"fk_{SAVES}_account_id_whatsapp_accounts"),
        SAVES,
        "whatsapp_accounts",
        ["account_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.add_column(SAVES, sa.Column("message_ref", sa.String(length=64), nullable=True))
    _saves_status(("queued", "sent", "refused", "failed", "not_delivered"))


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    # The migration role is not exempt from a FORCE'd policy, so the rows are re-worded with the
    # policy lifted for this transaction only.
    op.execute(f"ALTER TABLE {SAVES} NO FORCE ROW LEVEL SECURITY")
    op.execute(f"UPDATE {SAVES} SET status = 'failed' WHERE status = 'not_delivered'")
    op.execute(f"ALTER TABLE {SAVES} FORCE ROW LEVEL SECURITY")
    _saves_status(("queued", "sent", "refused", "failed"))
    op.drop_column(SAVES, "message_ref")
    op.drop_constraint(
        op.f(f"fk_{SAVES}_account_id_whatsapp_accounts"), SAVES, type_="foreignkey"
    )
    op.drop_column(SAVES, "account_id")
    op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {PROVIDERS}")
    op.drop_table(PROVIDERS)
    op.drop_column("organizations", "missed_call_message_enabled")
