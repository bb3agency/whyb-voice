"""a sheet of free times that is running out

Revision ID: b4e9a7d2c615
Revises: f1b6d8c3a927
Create Date: 2027-01-02

D-1427. What the last look at a sheet found, for the owner's warning that few times are left: how
many are free, how many there are in all, and since when it has been told. `free` is NULL where no
running campaign or live line books into the sheet. `name` is the file's own name, as its owner chose
it in Google's picker. Every column is nullable, so no row is rewritten. `booking_sheet_scan()` also
finds the accounts holding such a count, so that it goes when their agents stop using the sheet.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "b4e9a7d2c615"
down_revision: str | Sequence[str] | None = "f1b6d8c3a927"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_SCAN_BEFORE = """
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
            WHERE j.enabled AND j.settings ->> 'provider' = 'sheet')
        -- One counted before nobody booked into it any more has that count taken away.
        OR EXISTS (SELECT 1 FROM booking_sheets b WHERE b.free IS NOT NULL);
    END LOOP;
    PERFORM set_config('app.tenant_id', coalesce(entry_tenant, ''), true);
END;
$$
"""


def upgrade() -> None:
    op.add_column("booking_sheets", sa.Column("name", sa.Text(), nullable=True))
    op.add_column("booking_sheets", sa.Column("free", sa.Integer(), nullable=True))
    op.add_column("booking_sheets", sa.Column("low_since", sa.DateTime(timezone=True)))
    op.add_column("booking_sheets", sa.Column("low_times", sa.Integer(), nullable=True))
    op.execute(_SCAN)


def downgrade() -> None:
    op.execute(_SCAN_BEFORE)
    for name in ("low_times", "low_since", "free", "name"):
        op.drop_column("booking_sheets", name)
