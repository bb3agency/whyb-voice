"""the reason an admin typed is kept, and no file name keeps an identity number (D-1251)

Revision ID: b7e2c9a4d6f3
Revises: e8b3d5f1c7a4
Create Date: 2026-12-27

1. `audit_reasons`: why an admin did what an `audit_log` entry says they did. The words went only
   to the server's log files, which are overwritten within weeks. A table of its own and not a
   column, because the log's hash chain covers the columns of its rows. Written once: DELETE and
   TRUNCATE are refused, and so is every UPDATE but one, the erased mark over the words of an
   account whose `organizations.deleted_at` is set.
   `entry_id` is not a foreign key: one would answer a TRUNCATE of `audit_log` before that table's
   own trigger does, and both rows are written in one transaction and never deleted.
   Read by an untenanted (admin) session, or by the session of the row's own account. Any session
   may add one, as it may add the `audit_log` entry it belongs to.
2. `kyc_documents.filename`: a file called "PAN_ABCDE1234F.pdf" kept the whole number after the
   file was gone. New uploads have a PAN and a 12-digit Aadhaar masked
   (`compliance/kyc_documents.accept_upload`); this masks the old names the same way.

3. `campaigns`: one that is `scheduled` has a schedule, or nothing ever moves it on. The revision
   before this one ended those that had lost theirs; now none can come to be. The
   table is small, so its rows are checked in the same transaction.

The table is new and nothing is dropped, so the release before this one runs beside it, with one
exception: a release from before `campaigns/scheduling._rewrite_schedule` ended a finished repeat
is refused when it clears one, and the campaign stays as it was until a newer release ends it.
The downgrade drops the table and the check; a masked file name stays masked.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from apps.api.db.migration_offline import execute_data_statement

revision: str = "b7e2c9a4d6f3"
down_revision: str | Sequence[str] | None = "e8b3d5f1c7a4"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "audit_reasons"
_GUARD = "whyb_audit_reasons_append_only"
_TENANT = "NULLIF(current_setting('app.tenant_id', true), '')::uuid"

_GUARD_FUNCTION = f"""
CREATE OR REPLACE FUNCTION {_GUARD}()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'UPDATE'
       AND NEW.reason = '[erased]'
       AND (NEW.entry_id, NEW.tenant_id, NEW.created_at)
           IS NOT DISTINCT FROM (OLD.entry_id, OLD.tenant_id, OLD.created_at)
       AND EXISTS (
           SELECT 1 FROM organizations o
            WHERE o.id = OLD.tenant_id AND o.deleted_at IS NOT NULL
       )
    THEN
        RETURN NEW;
    END IF;
    RAISE EXCEPTION '% is append-only (hard rule 4): use a compensating entry',
        TG_TABLE_NAME USING ERRCODE = 'raise_exception';
END;
$function$
"""

_HAS_A_START = "ck_campaigns_scheduled_has_a_start"

_PAN = "([^0-9]|^)[A-Za-z]{5}([0-9]{4})[A-Za-z](?![A-Za-z])"
_AADHAAR = "([^0-9]|^)(?:[0-9]{4}[ _-]?){2}([0-9]{4})(?![0-9])"

_MASK_FILE_NAMES = rf"""
UPDATE kyc_documents
SET filename = regexp_replace(
    regexp_replace(filename, '{_PAN}', '\1XXXXX\2X', 'g'), '{_AADHAAR}', '\1XXXXXXXX\2', 'g')
WHERE filename ~ '{_PAN}' OR filename ~ '{_AADHAAR}'
"""


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.create_table(
        _TABLE,
        sa.Column("entry_id", sa.UUID(), nullable=False),
        sa.Column("tenant_id", sa.UUID(), nullable=True),
        sa.Column("reason", sa.Text(), nullable=False),
        sa.Column(
            "created_at", sa.DateTime(timezone=True), server_default=sa.text("now()"), nullable=False
        ),
        sa.ForeignKeyConstraint(
            ["tenant_id"],
            ["organizations.id"],
            name=op.f("fk_audit_reasons_tenant_id_organizations"),
            ondelete="RESTRICT",
        ),
        sa.PrimaryKeyConstraint("entry_id", name=op.f("pk_audit_reasons")),
    )
    op.create_index(op.f("ix_audit_reasons_tenant_id"), _TABLE, ["tenant_id"])

    op.execute(f"ALTER TABLE {_TABLE} ENABLE ROW LEVEL SECURITY")
    op.execute(f"ALTER TABLE {_TABLE} FORCE ROW LEVEL SECURITY")
    # One policy per verb, so that INSERT alone is open. An untenanted session reads across accounts
    # and changes none of their rows; the account's own session reaches them for a change, and the
    # trigger below refuses it aloud.
    op.execute(
        f"CREATE POLICY own_or_untenanted_select ON {_TABLE} FOR SELECT "
        f"USING (tenant_id = {_TENANT} OR {_TENANT} IS NULL)"
    )
    for verb in ("UPDATE", "DELETE"):
        op.execute(
            f"CREATE POLICY own_{verb.lower()} ON {_TABLE} FOR {verb} USING (tenant_id = {_TENANT})"
        )
    op.execute(f"CREATE POLICY any_insert ON {_TABLE} FOR INSERT WITH CHECK (true)")

    op.execute(_GUARD_FUNCTION)
    op.execute(
        f"CREATE TRIGGER {_TABLE}_append_only BEFORE UPDATE OR DELETE ON {_TABLE} "
        f"FOR EACH ROW EXECUTE FUNCTION {_GUARD}()"
    )
    op.execute(
        f"CREATE TRIGGER {_TABLE}_forbid_truncate BEFORE TRUNCATE ON {_TABLE} "
        "FOR EACH STATEMENT EXECUTE FUNCTION whyb_forbid_truncate()"
    )
    # Not the default, which `SET session_replication_role = replica` switches off.
    for trigger in ("append_only", "forbid_truncate"):
        op.execute(f"ALTER TABLE {_TABLE} ENABLE ALWAYS TRIGGER {_TABLE}_{trigger}")

    # The migration role is not exempt from a FORCE'd policy.
    op.execute("ALTER TABLE kyc_documents NO FORCE ROW LEVEL SECURITY")
    execute_data_statement(
        sa.text(_MASK_FILE_NAMES), note="Masked the identity numbers in the names of KYC files already sent."
    )
    op.execute("ALTER TABLE kyc_documents FORCE ROW LEVEL SECURITY")

    op.execute(
        f"ALTER TABLE campaigns ADD CONSTRAINT {_HAS_A_START} "
        "CHECK (status <> 'scheduled' OR schedule IS NOT NULL) NOT VALID"
    )
    op.execute(f"ALTER TABLE campaigns VALIDATE CONSTRAINT {_HAS_A_START}")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute(f"ALTER TABLE campaigns DROP CONSTRAINT {_HAS_A_START}")
    op.drop_table(_TABLE)
    op.execute(f"DROP FUNCTION {_GUARD}()")
