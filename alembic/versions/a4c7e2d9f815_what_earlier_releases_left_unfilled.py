"""what earlier releases left unfilled or unchecked

Revision ID: a4c7e2d9f815
Revises: d9f4b1c7e263
Create Date: 2026-12-26 13:00:00.000000

No table, column or constraint is added. Four things are finished:

* `leads.first_call_id`, the call a lead's campaign, line and direction are read from. It is
  written when a call is filed (`workers/pipeline._LEAD_FIRST_CALL`), and a lead that was on file
  before its first call stayed empty until that was put right.
* `retention_worklist`'s `planned_campaign`, which lets the dispatch tick and the retention walk
  find an account with nothing live. The api registers one when it books a call or stores somebody
  to call (`compliance/worklist.register_planned_work`); an account that did either before is
  registered here.
* `organizations.billing_email`, on an open account that has none: its earliest active owner's
  address, which is what a sign-up now stores. Nothing else tells that account its credit is out.
* Six constraints added NOT VALID. Each is validated only if no row breaks it; otherwise it is
  left as it is and a NOTICE names the table and how many rows do, so a deploy never fails here.

EACH STEP IS A TRANSACTION OF ITS OWN, AND EACH ACCOUNT TOO. Lifting FORCE from `leads` and
`calls` for one large UPDATE would lock both against every reader until it ended. So only
`organizations` is lifted, for as long as its ids are read, and each account's rows are written
under its own policy; the statements name the account as well, for an owner role that no policy
binds. Every one finds nothing on a second run, so a run that stops half-way is simply run again.
VALIDATE lets others read and write the table while it looks.

Downgrade changes nothing: a filled value is indistinguishable from one the app wrote, the release
before this one reads all of them, and a validated constraint refuses nothing a NOT VALID one let in.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Any

from alembic import op
from apps.api.db.migration_offline import is_offline

revision: str = "a4c7e2d9f815"
down_revision: str | None = "d9f4b1c7e263"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

#: Every account's id, read before any tenant is set, with `organizations` locked only until the
#: COMMIT.
_READ_ACCOUNTS = """
    ALTER TABLE organizations NO FORCE ROW LEVEL SECURITY;
    SELECT coalesce(array_agg(o.id ORDER BY o.id), '{}') INTO accounts FROM organizations o;
    ALTER TABLE organizations FORCE ROW LEVEL SECURITY;
    COMMIT;
"""

_FILL = f"""
DO $$
DECLARE
    accounts uuid[];
    t uuid;
BEGIN
    {_READ_ACCOUNTS}
    FOREACH t IN ARRAY accounts LOOP
        PERFORM set_config('app.tenant_id', t::text, true);

        UPDATE leads l SET first_call_id = f.id
          FROM (SELECT DISTINCT ON (c.lead_id) c.lead_id, c.id FROM calls c
                 WHERE c.tenant_id = t AND c.lead_id IS NOT NULL AND c.not_placed_reason IS NULL
                 ORDER BY c.lead_id, coalesce(c.started_at, c.created_at), c.id) f
         WHERE l.tenant_id = t AND f.lead_id = l.id AND l.first_call_id IS NULL AND l.deleted_at IS NULL;

        INSERT INTO retention_worklist (tenant_id, reason)
        SELECT t, 'planned_campaign'
         WHERE EXISTS (SELECT 1 FROM scheduled_callbacks r WHERE r.tenant_id = t)
            OR EXISTS (SELECT 1 FROM campaign_contacts r WHERE r.tenant_id = t)
            OR EXISTS (SELECT 1 FROM leads r WHERE r.tenant_id = t)
        ON CONFLICT (tenant_id, reason) DO NOTHING;

        UPDATE organizations o SET billing_email = w.email
          FROM (SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id
                 WHERE m.tenant_id = t AND m.role = 'owner' AND u.deactivated_at IS NULL
                   AND btrim(coalesce(u.email, '')) <> ''
                 ORDER BY m.created_at, m.user_id LIMIT 1) w
         WHERE o.id = t AND btrim(coalesce(o.billing_email, '')) = ''
           AND o.deleted_at IS NULL AND o.status <> 'churned';
        COMMIT;
    END LOOP;
END;
$$
"""

#: (table, constraint, what a row that breaks it looks like, the column that names the account, for a
#: table whose rows are read one account at a time).
_UNCHECKED: tuple[tuple[str, str, str, str | None], ...] = (
    (
        "agent_config_versions",
        "ck_agent_config_versions_composed_prompt_present",
        "length(r.composed_prompt) = 0",
        "tenant_id",
    ),
    (
        "agents",
        "ck_agents_knowledge_pack_sha256_hex",
        "r.knowledge_pack_sha256 !~ '^[0-9a-f]{64}$'",
        "tenant_id",
    ),
    (
        "calls",
        "ck_calls_ending_is_an_object",
        "jsonb_typeof(r.ending) <> 'object'",
        "tenant_id",
    ),
    (
        "organizations",
        "ck_organizations_first_paid_via_enum",
        "r.first_paid_via NOT IN ('wallet_topup', 'manual_topup', 'before_d697', "
        "'operator_conversion', 'complimentary')",
        "id",
    ),
    (
        "idempotency_records",
        "ck_idempotency_records_status_enum",
        "r.status NOT IN ('processing', 'in_doubt', 'completed', 'failed')",
        None,
    ),
    (
        "number_price_attestations",
        "fk_number_price_attestations_attested_by_admin_users",
        "r.attested_by IS NOT NULL "
        "AND NOT EXISTS (SELECT 1 FROM admin_users a WHERE a.id = r.attested_by)",
        None,
    ),
)


def _validate(table: str, constraint: str, broken: str, account: str | None) -> str:
    mine = f"r.{account} = t AND " if account else ""
    count = f"SELECT count(*) INTO here FROM {table} r WHERE {mine}{broken};"
    counted = (
        f"""{_READ_ACCOUNTS}
    FOREACH t IN ARRAY accounts LOOP
        PERFORM set_config('app.tenant_id', t::text, true);
        {count}
        total := total + here;
    END LOOP;"""
        if account
        else f"{count}\n    total := here;"
    )
    return f"""
DO $$
DECLARE
    accounts uuid[];
    t uuid;
    here bigint;
    total bigint := 0;
BEGIN
    BEGIN
        ALTER TABLE {table} VALIDATE CONSTRAINT {constraint};
        RETURN;
    EXCEPTION
        WHEN check_violation OR foreign_key_violation THEN
            NULL;
        WHEN lock_not_available OR query_canceled THEN
            RAISE NOTICE '% stays unchecked: % was busy', '{constraint}', '{table}';
            RETURN;
    END;
    {counted}
    RAISE NOTICE '% stays unchecked: % row(s) of % break it', '{constraint}', total, '{table}';
END;
$$
"""


def _say(notice: Any) -> None:
    print(f"a4c7e2d9f815: {notice.message_primary}")


def upgrade() -> None:
    with op.get_context().autocommit_block():
        # A NOTICE is otherwise dropped by the driver, and the deploy log is where it is read.
        driver = None if is_offline() else op.get_bind().connection.driver_connection
        if driver is not None:
            driver.add_notice_handler(_say)
        try:
            op.execute(_FILL)
            for unchecked in _UNCHECKED:
                op.execute(_validate(*unchecked))
        finally:
            if driver is not None:
                driver.remove_notice_handler(_say)


def downgrade() -> None:
    """Nothing to undo; the docstring above says why."""
