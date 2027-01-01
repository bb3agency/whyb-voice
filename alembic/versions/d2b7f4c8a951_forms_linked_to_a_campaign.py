"""a form linked to one campaign, and the Google Sheets forms save to

Revision ID: d2b7f4c8a951
Revises: c8f2a6d4e1b7
Create Date: 2027-01-01

D-1416. `inbound_webhooks.campaign_id` names the one campaign that calls a form's people; NULL is
the account's own new-people calls, as before. The key is (tenant_id, campaign_id), so a source can
never point at another tenant's campaign. `entry_kind` says how its entries reach us: signed with a
header or a push address (every source so far), one address that carries its secret, or a Google
Sheet we read. The counters are numbers only. `campaign_contacts.form_asked_at` is when somebody
filled a linked form in, and `call_before` the last moment they may be called for it, NULL for
somebody the campaign had already; `left_out`
gains `late` for somebody that moment passed. `campaigns.ends_at` keeps a repeat's end date past
its last run.

`form_sheets` is the sheet a Google Form saves its answers to, and `form_sheet_rows` the rows read
from it once, by the time Google stamped on each: no name, number or answer is in either. Both are
tenant-scoped under FORCEd RLS. `linked_form_scan()` is the minute tick's worklist, one statement,
`calendar_scan`'s shape.

Every added column is nullable or has a constant default, so no table is rewritten. `downgrade()`
drops them; a person left out as late goes back to waiting, and a Google Form source becomes a
`custom` one that is switched off, because nothing before this can read its sheet.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op
from sqlalchemy.dialects import postgresql

revision: str = "d2b7f4c8a951"
down_revision: str | Sequence[str] | None = "c8f2a6d4e1b7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_SOURCES_BEFORE = (
    "meta_lead_ads",
    "website_form",
    "zoho",
    "sheets",
    "custom",
    "indiamart",
    "99acres",
    "magicbricks",
    "housing",
    "leadsquared",
)
_NEW_TABLES = ("form_sheets", "form_sheet_rows")
_GUC = "NULLIF(current_setting('app.tenant_id', true), '')::uuid"

_SCAN = """
CREATE OR REPLACE FUNCTION linked_form_scan()
RETURNS TABLE (scanned_tenant_id uuid)
LANGUAGE plpgsql
VOLATILE
SECURITY INVOKER
AS $$
DECLARE
    entry_tenant text := current_setting('app.tenant_id', true);
    t uuid;
BEGIN
    FOR t IN SELECT o.id FROM organizations o WHERE o.deleted_at IS NULL ORDER BY 1 LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        RETURN QUERY SELECT t WHERE EXISTS (
            SELECT 1 FROM form_sheets f JOIN inbound_webhooks w ON w.id = f.webhook_id
            WHERE w.active AND f.next_read_at <= now())
        OR EXISTS (
            SELECT 1 FROM campaign_contacts c WHERE c.tenant_id = t AND c.call_before <= now()
            AND c.status = 'pending' AND c.included AND c.attempts = 0);
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


def _at(name: str, *, nullable: bool = True, now: bool = False) -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        nullable=nullable,
        server_default=sa.text("now()") if now else None,
    )


def _check(table: str, name: str, rule: str) -> None:
    op.create_check_constraint(op.f(f"ck_{table}_{name}"), table, rule)


def _source_check(sources: tuple[str, ...]) -> None:
    op.drop_constraint(op.f("ck_inbound_webhooks_source_enum"), "inbound_webhooks", type_="check")
    _check("inbound_webhooks", "source_enum", f"source IN {sources!r}")


def _every_tenants(table: str, statement: str) -> None:
    """One statement over every tenant's rows: the owner is under the policy too while it is FORCEd
    (`d3b71c9a5e08`)."""
    op.execute(f"ALTER TABLE {table} NO FORCE ROW LEVEL SECURITY")
    op.execute(statement)
    op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")


def _tenant(table: str) -> tuple[sa.Column, sa.ForeignKeyConstraint]:  # type: ignore[type-arg]
    return sa.Column("tenant_id", sa.Uuid(), nullable=False), sa.ForeignKeyConstraint(
        ["tenant_id"],
        ["organizations.id"],
        name=op.f(f"fk_{table}_tenant_id_organizations"),
        ondelete="RESTRICT",
    )


def _webhook(table: str) -> tuple[sa.Column, sa.ForeignKeyConstraint]:  # type: ignore[type-arg]
    return sa.Column("webhook_id", sa.Uuid(), nullable=False), sa.ForeignKeyConstraint(
        ["webhook_id"],
        ["inbound_webhooks.id"],
        name=op.f(f"fk_{table}_webhook_id_inbound_webhooks"),
        ondelete="CASCADE",
    )


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_unique_constraint("uq_campaigns_tenant_id_id", "campaigns", ["tenant_id", "id"])
    op.add_column("campaigns", _at("ends_at"))

    for column in (
        sa.Column("name", sa.Text(), nullable=True),
        sa.Column("campaign_id", sa.Uuid(), nullable=True),
        sa.Column("entry_kind", sa.String(16), nullable=False, server_default="signed"),
        sa.Column("seen_fields", postgresql.JSONB(), nullable=True),
        sa.Column("entries", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("entries_day", sa.Date(), nullable=True),
        sa.Column("entries_today", sa.Integer(), nullable=False, server_default="0"),
        _at("last_entry_at"),
        sa.Column("calls_day", sa.Date(), nullable=True),
        sa.Column("calls_that_day", sa.Integer(), nullable=False, server_default="0"),
    ):
        op.add_column("inbound_webhooks", column)
    _check("inbound_webhooks", "entry_kind_enum", "entry_kind IN ('signed', 'address', 'sheet')")
    _source_check((*_SOURCES_BEFORE, "google_form"))
    op.create_index(
        "ix_inbound_webhooks_campaign",
        "inbound_webhooks",
        ["campaign_id"],
        postgresql_where=sa.text("campaign_id IS NOT NULL"),
    )
    op.execute(
        "ALTER TABLE inbound_webhooks ADD CONSTRAINT fk_inbound_webhooks_campaign_same_tenant "
        "FOREIGN KEY (tenant_id, campaign_id) REFERENCES campaigns (tenant_id, id) "
        "ON DELETE SET NULL (campaign_id)"
    )

    op.add_column("campaign_contacts", sa.Column("form_id", sa.Uuid(), nullable=True))
    op.add_column("campaign_contacts", _at("form_asked_at"))
    op.add_column("campaign_contacts", _at("call_before"))
    op.create_foreign_key(
        op.f("fk_campaign_contacts_form_id_inbound_webhooks"),
        "campaign_contacts",
        "inbound_webhooks",
        ["form_id"],
        ["id"],
        ondelete="SET NULL",
    )
    op.drop_constraint(op.f("ck_campaign_contacts_left_out_enum"), "campaign_contacts", type_="check")
    _check(
        "campaign_contacts",
        "left_out_enum",
        "left_out IS NULL OR (left_out IN ('listed', 'added', 'late') AND NOT included)",
    )
    op.create_index(
        "ix_campaign_contacts_form",
        "campaign_contacts",
        ["form_id"],
        postgresql_where=sa.text("form_id IS NOT NULL"),
    )
    op.create_index(
        "ix_campaign_contacts_call_before",
        "campaign_contacts",
        ["tenant_id", "call_before"],
        postgresql_where=sa.text(
            "call_before IS NOT NULL AND status = 'pending' AND included"
        ),
    )

    op.create_table(
        "form_sheets",
        sa.Column("id", sa.Uuid(), nullable=False),
        *_tenant("form_sheets"),
        *_webhook("form_sheets"),
        sa.Column("credential_id", sa.Uuid(), nullable=True),
        sa.Column("spreadsheet_id", sa.Text(), nullable=False),
        sa.Column("worksheet", sa.Text(), nullable=False),
        sa.Column("time_column", sa.Text(), nullable=False),
        sa.Column("time_zone", sa.Text(), nullable=True),
        _at("next_read_at", nullable=False, now=True),
        _at("last_read_at"),
        _at("held_until"),
        sa.Column("failures", sa.Integer(), nullable=False, server_default="0"),
        sa.Column("problem", sa.Text(), nullable=True),
        _at("created_at", nullable=False, now=True),
        _at("updated_at", nullable=False, now=True),
        sa.ForeignKeyConstraint(
            ["credential_id"],
            ["integration_credentials.id"],
            name=op.f("fk_form_sheets_credential_id_integration_credentials"),
            ondelete="SET NULL",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_form_sheets")),
        sa.UniqueConstraint("webhook_id", name=op.f("uq_form_sheets_webhook_id")),
    )
    op.create_index(op.f("ix_form_sheets_tenant_id"), "form_sheets", ["tenant_id"])
    op.create_table(
        "form_sheet_rows",
        sa.Column("id", sa.Uuid(), nullable=False),
        *_tenant("form_sheet_rows"),
        *_webhook("form_sheet_rows"),
        sa.Column("row_key", sa.Text(), nullable=False),
        _at("created_at", nullable=False, now=True),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_form_sheet_rows")),
        sa.UniqueConstraint(
            "webhook_id", "row_key", name=op.f("uq_form_sheet_rows_webhook_id_row_key")
        ),
    )
    op.create_index(op.f("ix_form_sheet_rows_tenant_id"), "form_sheet_rows", ["tenant_id"])
    for table in _NEW_TABLES:
        op.execute(f"ALTER TABLE {table} ENABLE ROW LEVEL SECURITY")
        op.execute(f"ALTER TABLE {table} FORCE ROW LEVEL SECURITY")
        op.execute(
            f"CREATE POLICY tenant_isolation ON {table} "
            f"USING (tenant_id = {_GUC}) WITH CHECK (tenant_id = {_GUC})"
        )
    op.execute(_SCAN)


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute("DROP FUNCTION IF EXISTS linked_form_scan()")
    for table in reversed(_NEW_TABLES):
        op.execute(f"DROP POLICY IF EXISTS tenant_isolation ON {table}")
        op.drop_table(table)
    op.drop_index("ix_campaign_contacts_call_before", table_name="campaign_contacts")
    op.drop_index("ix_campaign_contacts_form", table_name="campaign_contacts")
    op.drop_constraint(op.f("ck_campaign_contacts_left_out_enum"), "campaign_contacts", type_="check")
    _every_tenants(
        "campaign_contacts",
        "UPDATE campaign_contacts SET left_out = NULL, included = true WHERE left_out = 'late'",
    )
    _check(
        "campaign_contacts",
        "left_out_enum",
        "left_out IS NULL OR (left_out IN ('listed', 'added') AND NOT included)",
    )
    op.drop_constraint(
        op.f("fk_campaign_contacts_form_id_inbound_webhooks"),
        "campaign_contacts",
        type_="foreignkey",
    )
    for name in ("call_before", "form_asked_at", "form_id"):
        op.drop_column("campaign_contacts", name)
    op.drop_constraint(
        "fk_inbound_webhooks_campaign_same_tenant", "inbound_webhooks", type_="foreignkey"
    )
    op.drop_index("ix_inbound_webhooks_campaign", table_name="inbound_webhooks")
    _every_tenants(
        "inbound_webhooks",
        "UPDATE inbound_webhooks SET source = 'custom', active = false "
        "WHERE source = 'google_form'",
    )
    _source_check(_SOURCES_BEFORE)
    op.drop_constraint(
        op.f("ck_inbound_webhooks_entry_kind_enum"), "inbound_webhooks", type_="check"
    )
    for name in (
        "calls_that_day",
        "calls_day",
        "last_entry_at",
        "entries_today",
        "entries_day",
        "entries",
        "seen_fields",
        "entry_kind",
        "campaign_id",
        "name",
    ):
        op.drop_column("inbound_webhooks", name)
    op.drop_column("campaigns", "ends_at")
    op.drop_constraint("uq_campaigns_tenant_id_id", "campaigns", type_="unique")
