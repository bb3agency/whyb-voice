"""small indexes for the wallet and the hourly sweeps

Revision ID: a9d3f7b2c5e4
Revises: f2b7d4c9a1e8
Create Date: 2026-12-27

* `ix_credit_ledger_not_usage`: what an account paid and was given. A call's debit is nearly every
  row of the ledger and never one of these, so it never writes here (40 kB for 505 rows). The
  wallet read every debit of the account to add up its payments.
* `ix_call_extractions_unread`: readings that failed for the provider's sake
  (`workers/extraction_reread`, every 30 minutes): 811,364 pages read before for a client of
  100,000 calls, 30 after.
* `ix_calls_translation_open`: calls whose English is pending or failed (`workers/call_translation`,
  every hour).

THE STATISTICS ARE PART OF THE SECOND. Without them the planner takes `errors ->> '_model'` to be
set on 99.5% of the readings and starts from the calls, whatever index is there.

CONCURRENTLY, outside the transaction: all three tables are written all day. A build that is stopped
leaves an INVALID index that `IF NOT EXISTS` would take for a finished one, so it is dropped first.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "a9d3f7b2c5e4"
down_revision: str | None = "f2b7d4c9a1e8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_INDEXES: dict[str, str] = {
    "ix_credit_ledger_not_usage": "credit_ledger (tenant_id, occurred_at) WHERE reason <> 'usage'",
    "ix_call_extractions_unread": (
        "call_extractions (tenant_id, call_id) WHERE (errors ->> '_model') IS NOT NULL"
    ),
    "ix_calls_translation_open": (
        "calls (tenant_id, (COALESCE(started_at, created_at)) DESC, id DESC) "
        "WHERE status = 'completed' "
        "AND translation_state IN ('pending', 'unavailable', 'failed')"
    ),
}
_STATISTICS = "st_call_extractions_unread"


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("SET lock_timeout = '30s'")
        for name, on in _INDEXES.items():
            op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
            op.execute(f"CREATE INDEX CONCURRENTLY {name} ON {on}")
        op.execute(f"DROP STATISTICS IF EXISTS {_STATISTICS}")
        op.execute(f"CREATE STATISTICS {_STATISTICS} ON (errors ->> '_model') FROM call_extractions")
        op.execute("ANALYZE call_extractions")


def downgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("SET lock_timeout = '30s'")
        op.execute(f"DROP STATISTICS IF EXISTS {_STATISTICS}")
        for name in _INDEXES:
            op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
