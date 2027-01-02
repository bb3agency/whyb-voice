"""the sheets of free times agents book into, and how far ours are filled

Revision ID: f1b6d8c3a927
Revises: f1b7d3e9c5a2
Create Date: 2027-01-02

D-1427. `booking_sheets` is one tab of a client's own Google Sheet that holds free times. `made`
says that we made the file for them, and `filled_to` the last day we wrote times for: the days after
it are added as they come, and one the owner deleted before it is not written again. No name, number
or time is in it. Tenant-scoped under FORCEd RLS.

`booking_sheet_scan()` is the worklist of the tick that looks at these sheets, one statement,
`calendar_scan`'s shape. Nothing else changes, so the release before this one runs on it unchanged.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "f1b6d8c3a927"
down_revision: str | Sequence[str] | None = "f1b7d3e9c5a2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_GUC = "NULLIF(current_setting('app.tenant_id', true), '')::uuid"

_SCAN = """
CREATE OR REPLACE FUNCTION booking_sheet_scan()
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
            SELECT 1 FROM action_tools a
            WHERE a.kind = 'calendar' AND a.provider = 'sheet' AND a.enabled)
        OR EXISTS (
            SELECT 1 FROM job_actions j
            WHERE j.enabled AND j.settings ->> 'provider' = 'sheet');
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


def _at(name: str, *, nullable: bool = False) -> sa.Column:  # type: ignore[type-arg]
    return sa.Column(
        name,
        sa.DateTime(timezone=True),
        nullable=nullable,
        server_default=None if nullable else sa.text("now()"),
    )


def upgrade() -> None:
    op.create_table(
        "booking_sheets",
        sa.Column("id", sa.Uuid(), nullable=False),
        sa.Column("tenant_id", sa.Uuid(), nullable=False),
        sa.Column("spreadsheet_id", sa.Text(), nullable=False),
        sa.Column("worksheet", sa.Text(), nullable=False),
        sa.Column("made", sa.Boolean(), nullable=False, server_default=sa.false()),
        sa.Column("filled_to", sa.Date(), nullable=True),
        _at("next_look_at"),
        _at("created_at"),
        _at("updated_at"),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_booking_sheets_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("id", name=op.f("pk_booking_sheets")),
        sa.UniqueConstraint(
            "tenant_id",
            "spreadsheet_id",
            "worksheet",
            name=op.f("uq_booking_sheets_tenant_id_spreadsheet_id_worksheet"),
        ),
    )
    op.create_index(op.f("ix_booking_sheets_tenant_id"), "booking_sheets", ["tenant_id"])
    op.execute("ALTER TABLE booking_sheets ENABLE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE booking_sheets FORCE ROW LEVEL SECURITY")
    op.execute(
        "CREATE POLICY tenant_isolation ON booking_sheets "
        f"USING (tenant_id = {_GUC}) WITH CHECK (tenant_id = {_GUC})"
    )
    op.execute(_SCAN)


def downgrade() -> None:
    op.execute("DROP FUNCTION IF EXISTS booking_sheet_scan()")
    op.execute("DROP POLICY IF EXISTS tenant_isolation ON booking_sheets")
    op.drop_table("booking_sheets")
