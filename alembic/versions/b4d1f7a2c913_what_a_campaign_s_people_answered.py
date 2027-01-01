"""what a campaign's people answered, and what the owner does with them

Revision ID: b4d1f7a2c913
Revises: f3a8d1c6b7e2
Create Date: 2027-01-01

D-1413. `call_extractions.campaign_answer` is what the person of a campaign call answered, read in
the after-call request; `campaigns.answer_reasons` the campaign's own list of why, and
`campaigns.again_aim` the one suggested aim for calling them again. `leads.handed_at` says that the
person on `assigned_to` was given them to call, so no agent does meanwhile. `campaign_people_marks`
holds what a person did by hand: put somebody in another group, or wrote down how their own call
went. It is tenant-scoped under FORCEd RLS and names nobody: the person is the contact it points at.

Every added column is nullable with no default, so no table is rewritten. No DML either way;
`downgrade()` drops them all, and the calls, people and stages stay as they are.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "b4d1f7a2c913"
down_revision: str | Sequence[str] | None = "f3a8d1c6b7e2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_MARKS = "campaign_people_marks"
_ADDED: tuple[tuple[str, str], ...] = (
    ("call_extractions", "campaign_answer"),
    ("campaigns", "answer_reasons"),
    ("campaigns", "again_aim"),
)


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for table, column in _ADDED:
        op.add_column(table, sa.Column(column, postgresql.JSONB(), nullable=True))
    op.add_column("leads", sa.Column("handed_at", sa.DateTime(timezone=True), nullable=True))
    op.create_index(
        "ix_leads_handed",
        "leads",
        ["tenant_id", "phone_e164"],
        postgresql_where=sa.text("handed_at IS NOT NULL"),
    )
    op.create_table(
        _MARKS,
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("campaign_id", sa.Uuid(), nullable=False),
        sa.Column("contact_id", sa.Uuid(), nullable=False),
        sa.Column("kind", sa.String(), nullable=False),
        sa.Column("group_key", sa.String(), nullable=True),
        sa.Column("result_key", sa.Text(), nullable=True),
        sa.Column("result_label", sa.Text(), nullable=True),
        sa.Column("does", sa.String(), nullable=True),
        sa.Column("call_on", sa.Date(), nullable=True),
        sa.Column("stage_from", sa.String(), nullable=True),
        sa.Column("stage_to", sa.String(), nullable=True),
        sa.Column("by_user_id", sa.Uuid(), nullable=True),
        sa.Column("undone_at", sa.DateTime(timezone=True), nullable=True),
        *(
            sa.Column(
                name, sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
            )
            for name in ("created_at", "updated_at")
        ),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.CheckConstraint(
            "(kind = 'move' AND does IS NULL AND group_key IN "
            "('interested', 'undecided', 'not_interested')) OR (kind = 'result' "
            "AND group_key IS NULL AND result_key IS NOT NULL AND result_label IS NOT NULL "
            "AND does IN ('done', 'again', 'no_reply', 'stop'))",
            name=op.f("ck_campaign_people_marks_says_one_thing"),
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_campaign_people_marks_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["campaign_id"],
            ["campaigns.id"],
            name=op.f("fk_campaign_people_marks_campaign_id_campaigns"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["contact_id"],
            ["campaign_contacts.id"],
            name=op.f("fk_campaign_people_marks_contact_id_campaign_contacts"),
            ondelete="CASCADE",
        ),
        sa.ForeignKeyConstraint(
            ["by_user_id"],
            ["users.id"],
            name=op.f("fk_campaign_people_marks_by_user_id_users"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_campaign_people_marks")),
    )
    op.create_index(op.f("ix_campaign_people_marks_tenant_id"), _MARKS, ["tenant_id"])
    op.create_index("ix_campaign_people_marks_campaign", _MARKS, ["campaign_id", "contact_id"])
    op.create_index(op.f("ix_campaign_people_marks_contact_id"), _MARKS, ["contact_id"])
    op.execute(f"ALTER TABLE {_MARKS} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {_MARKS} FORCE ROW LEVEL SECURITY")
    op.execute(
        f"CREATE POLICY tenant_isolation ON {_MARKS} USING ("
        "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)"
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {_MARKS}")
    op.drop_table(_MARKS)
    op.drop_index("ix_leads_handed", table_name="leads")
    op.drop_column("leads", "handed_at")
    for table, column in reversed(_ADDED):
        op.drop_column(table, column)
