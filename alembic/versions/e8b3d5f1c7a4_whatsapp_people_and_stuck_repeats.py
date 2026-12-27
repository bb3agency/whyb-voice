"""no WhatsApp STOP or failed delivery is left without its person, and repeats stuck for good (D-1246)

Revision ID: e8b3d5f1c7a4
Revises: d7a2c9e4f1b8
Create Date: 2026-12-27

1. `action_invocations.message_ref`: the one-way handle of the WhatsApp an agent's action sent
   (`whatsapp/webhooks.message_ref`), which Meta's later "not delivered" names, and a reply that
   answers it. `to_caller`: it went to the person on the call, so the call says whose number that
   is; an action can also message somebody else.
2. `whatsapp_people`: which number a person's WhatsApp id at this business stands for. Meta leaves
   the number out of what a person with a username writes and gives only that id. Tenant data with
   a FORCEd policy; the id is kept as a one-way handle. Kept while the person's permission to be
   messaged lasts (`workers/retention`).
3. A campaign whose repeat ended on a run nobody was called in stayed `scheduled` with no schedule,
   where nothing moves it on. `campaigns/scheduling._rewrite_schedule` ends one now; those from
   before are ended here the same way.

Both new columns are nullable and the table is new, so the release before this one runs beside it.
The downgrade drops them; a repaired campaign stays repaired.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from apps.api.db.migration_offline import execute_data_statement

revision: str = "e8b3d5f1c7a4"
down_revision: str | Sequence[str] | None = "d7a2c9e4f1b8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_RUNS = "action_invocations"
_PEOPLE = "whatsapp_people"

_END_THE_STUCK = """
UPDATE campaigns
SET status = CASE WHEN launched_at IS NULL THEN 'draft' ELSE 'completed' END, updated_at = now()
WHERE status = 'scheduled' AND schedule IS NULL
"""


def _moment(name: str) -> sa.Column[sa.DateTime]:
    return sa.Column(
        name, sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
    )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        _PEOPLE,
        sa.Column("id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=False),
        sa.Column("person_ref", sa.String(length=64), nullable=False),
        sa.Column("phone_e164", sa.Text(), nullable=False),
        _moment("created_at"),
        _moment("updated_at"),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_whatsapp_people_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_whatsapp_people")),
        sa.UniqueConstraint(
            "tenant_id", "person_ref", name=op.f("uq_whatsapp_people_tenant_id_person_ref")
        ),
    )
    op.create_index("ix_whatsapp_people_tenant_phone", _PEOPLE, ["tenant_id", "phone_e164"])
    op.execute(f"ALTER TABLE {_PEOPLE} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {_PEOPLE} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {_PEOPLE} USING ("
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)"
    )
    op.add_column(_RUNS, sa.Column("message_ref", sa.String(length=64), nullable=True))
    op.add_column(_RUNS, sa.Column("to_caller", sa.Boolean(), nullable=True))
    op.create_index(
        "ix_action_invocations_message_ref",
        _RUNS,
        ["tenant_id", "message_ref"],
        postgresql_where=sa.text("message_ref IS NOT NULL"),
    )
    # Last, because it holds `campaigns` to the commit: the migration role is not exempt from a
    # FORCE'd policy.
    op.execute("ALTER TABLE campaigns NO FORCE ROW LEVEL SECURITY")
    execute_data_statement(
        sa.text(_END_THE_STUCK), note="Ended campaigns whose repeat was over but still waited."
    )
    op.execute("ALTER TABLE campaigns FORCE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_index("ix_action_invocations_message_ref", table_name=_RUNS)
    op.drop_column(_RUNS, "to_caller")
    op.drop_column(_RUNS, "message_ref")
    op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {_PEOPLE}")
    op.drop_index("ix_whatsapp_people_tenant_phone", table_name=_PEOPLE)
    op.drop_table(_PEOPLE)
