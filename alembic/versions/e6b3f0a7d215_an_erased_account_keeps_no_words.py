"""an erased account's words leave the two records that are written once (D-1236)

Revision ID: e6b3f0a7d215
Revises: c8d4f1a73e26
Create Date: 2026-12-26 11:30:00.000000

`agent_config_versions` (the exact instructions an agent ran with, written by nothing since
13 October 2026) and `follow_up_versions` (the published steps of a Follow-up) are append-only, so
erasing a whole account left its own words in both for good.

THE ONE THING NOW ALLOWED, and only on a row of an account whose `organizations.deleted_at` is set:
an UPDATE that writes the erased mark over the words and changes nothing else. The database checks
both halves, so no code path can edit a version, erase one of an open account, or write other words
in their place. DELETE and TRUNCATE stay refused.

THE ROW STAYS, without the words, because other append-only records point at it: which version a
worker attested to, and which version each run of a Follow-up was on. Deleting it would mean
opening those as well.

LOCKING: `CREATE OR REPLACE TRIGGER` leaves no moment without a trigger. Each table is locked
briefly, with a limit.

DOWNGRADE puts the blanket trigger back. Words already erased stay erased.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "e6b3f0a7d215"
down_revision: str | Sequence[str] | None = "c8d4f1a73e26"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_FUNCTION = """
CREATE OR REPLACE FUNCTION {function}()
RETURNS trigger
LANGUAGE plpgsql
AS $function$
BEGIN
    IF TG_OP = 'UPDATE'
       AND {emptied}
       AND ({new_kept}) IS NOT DISTINCT FROM ({old_kept})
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

#: (table, what its words must become, the columns that must not change).
_TABLES: tuple[tuple[str, str, tuple[str, ...]], ...] = (
    (
        "agent_config_versions",
        "NEW.composed_prompt = '[erased]' AND NEW.opening_line = '[erased]' "
        "AND NEW.model_config = '{}'::jsonb",
        ("id", "tenant_id", "agent_id", "prompt_sha256", "model_config_sha256", "created_at"),
    ),
    (
        "follow_up_versions",
        "NEW.steps = '[]'::jsonb AND NEW.trigger = '{}'::jsonb AND NEW.settings = '{}'::jsonb",
        ("id", "tenant_id", "follow_up_id", "number", "published_by", "published_at"),
    ),
)


def _guard(table: str, function: str) -> None:
    op.execute(
        f"CREATE OR REPLACE TRIGGER {table}_append_only BEFORE UPDATE OR DELETE ON {table} "
        f"FOR EACH ROW EXECUTE FUNCTION {function}()"
    )
    # Not the default, which `SET session_replication_role = replica` switches off.
    op.execute(f"ALTER TABLE {table} ENABLE ALWAYS TRIGGER {table}_append_only")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for table, emptied, kept in _TABLES:
        function = f"whyb_{table}_append_only"
        op.execute(
            _FUNCTION.format(
                function=function,
                emptied=emptied,
                new_kept=", ".join(f"NEW.{column}" for column in kept),
                old_kept=", ".join(f"OLD.{column}" for column in kept),
            )
        )
        _guard(table, function)


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    for table, _emptied, _kept in _TABLES:
        _guard(table, "whyb_forbid_mutation")
        op.execute(f"DROP FUNCTION whyb_{table}_append_only()")
