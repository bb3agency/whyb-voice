"""kb_chunks, calls: indexes for removing a knowledge source and a forwarded line

Revision ID: a6e3d9b1c258
Revises: e5a1f8c3b742
Create Date: 2026-12-25 23:30:00.000000

Postgres does not index the referencing side of a foreign key. Deleting a knowledge source read
every client's chunks (8.7 ms a source on 100,000 of them, 0.06 ms with the index), and removing
a forwarded line reads every call once per test it had.

CONCURRENTLY, outside the transaction: calls are written all day. A build that is stopped leaves
an INVALID index that `IF NOT EXISTS` would take for a finished one, so it is dropped first.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "a6e3d9b1c258"
down_revision: str | None = "e5a1f8c3b742"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_INDEXES: dict[str, str] = {
    "ix_kb_chunks_source_id": "kb_chunks (source_id)",
    "ix_calls_forwarding_test": (
        "calls (forwarding_test_id) WHERE forwarding_test_id IS NOT NULL"
    ),
}


def upgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("SET lock_timeout = '30s'")
        for name, on in _INDEXES.items():
            op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
            op.execute(f"CREATE INDEX CONCURRENTLY {name} ON {on}")


def downgrade() -> None:
    with op.get_context().autocommit_block():
        op.execute("SET lock_timeout = '30s'")
        for name in _INDEXES:
            op.execute(f"DROP INDEX CONCURRENTLY IF EXISTS {name}")
