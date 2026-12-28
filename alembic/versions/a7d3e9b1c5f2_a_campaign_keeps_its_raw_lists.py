"""a campaign keeps the raw lists its people come from

Revision ID: a7d3e9b1c5f2
Revises: e1c9d4b7a385
Create Date: 2026-12-28

D-1313. `contact_lists` is one file, paste, Google Sheet or pick of leads somebody gave a campaign;
`contact_list_rows` holds its rows from the reading until they are added to the campaign, and the ones
still to be put right after that. `campaign_contacts.list_id` says which list a person came from, NULL
for everybody added before this and for anybody added one by one. Both tables are tenant-scoped under
FORCEd RLS. No DML in either direction; `downgrade()` drops both and the column, and the people already
on campaigns stay.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "a7d3e9b1c5f2"
down_revision: str | Sequence[str] | None = "e1c9d4b7a385"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_LISTS = "contact_lists"
_ROWS = "contact_list_rows"


def _stamps() -> list[sa.Column[object]]:
    return [
        sa.Column(
            name, sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        )
        for name in ("created_at", "updated_at")
    ]


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        _LISTS,
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("campaign_id", sa.Uuid(), nullable=False),
        sa.Column("name", sa.Text(), nullable=False),
        sa.Column("source", sa.String(), nullable=False),
        sa.Column("state", sa.String(), nullable=False),
        sa.Column("detail", sa.Text(), nullable=True),
        sa.Column(
            "columns", postgresql.JSONB(), server_default=sa.text("'[]'::jsonb"), nullable=False
        ),
        sa.Column("files", sa.Integer(), server_default="0", nullable=False),
        sa.Column("parts", sa.Integer(), server_default="0", nullable=False),
        sa.Column("rows_read", sa.Integer(), server_default="0", nullable=False),
        sa.Column("pages", sa.Integer(), nullable=True),
        sa.Column("pages_read", sa.Integer(), nullable=True),
        sa.Column("added_at", sa.DateTime(timezone=True), nullable=True),
        *_stamps(),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.CheckConstraint(
            "source IN ('file', 'photos', 'paste', 'sheet', 'leads')",
            name=op.f("ck_contact_lists_source_enum"),
        ),
        sa.CheckConstraint(
            "state IN ('reading', 'ready', 'failed')", name=op.f("ck_contact_lists_state_enum")
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_contact_lists_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["campaign_id"],
            ["campaigns.id"],
            name=op.f("fk_contact_lists_campaign_id_campaigns"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_contact_lists")),
    )
    op.create_index(op.f("ix_contact_lists_tenant_id"), _LISTS, ["tenant_id"])
    op.create_index(op.f("ix_contact_lists_campaign_id"), _LISTS, ["campaign_id"])
    op.create_table(
        _ROWS,
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("list_id", sa.Uuid(), nullable=False),
        sa.Column("position", sa.Integer(), nullable=False),
        sa.Column("cells", postgresql.JSONB(), nullable=False),
        sa.Column("fixes", postgresql.JSONB(), nullable=True),
        sa.Column("decision", sa.String(), nullable=True),
        sa.Column("phone_e164", sa.Text(), nullable=True),
        sa.Column("name", sa.Text(), nullable=True),
        sa.Column("details", postgresql.JSONB(), nullable=True),
        sa.Column("problem", sa.String(), nullable=True),
        sa.Column(
            "may_be", postgresql.ARRAY(sa.Text()), server_default=sa.text("'{}'"), nullable=False
        ),
        sa.Column("written", sa.Text(), nullable=True),
        *_stamps(),
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.CheckConstraint(
            "decision IS NULL OR decision IN ('leave_out', 'call')",
            name=op.f("ck_contact_list_rows_decision_enum"),
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_contact_list_rows_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.ForeignKeyConstraint(
            ["list_id"],
            [f"{_LISTS}.id"],
            name=op.f("fk_contact_list_rows_list_id_contact_lists"),
            ondelete="CASCADE",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_contact_list_rows")),
    )
    op.create_index("ix_contact_list_rows_tenant_id_phone_e164", _ROWS, ["tenant_id", "phone_e164"])
    op.create_index("ix_contact_list_rows_list_id_position", _ROWS, ["list_id", "position"])
    for table in (_LISTS, _ROWS):
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY tenant_isolation ON {table} USING ("
            "tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid)"
        )
    # Nullable, no default: the table is not rewritten and nobody's row changes.
    op.add_column("campaign_contacts", sa.Column("list_id", sa.Uuid(), nullable=True))
    op.create_foreign_key(
        op.f("fk_campaign_contacts_list_id_contact_lists"),
        "campaign_contacts",
        _LISTS,
        ["list_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        "ix_campaign_contacts_list_id",
        "campaign_contacts",
        ["list_id"],
        postgresql_where=sa.text("list_id IS NOT NULL"),
    )


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_index("ix_campaign_contacts_list_id", table_name="campaign_contacts")
    op.drop_constraint(
        op.f("fk_campaign_contacts_list_id_contact_lists"), "campaign_contacts", type_="foreignkey"
    )
    op.drop_column("campaign_contacts", "list_id")
    for table in (_ROWS, _LISTS):
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table}")
        op.drop_table(table)
