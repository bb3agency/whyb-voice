"""a lead may come from the business's own customer list

Revision ID: d5f8b2c6e741
Revises: c2e7a4f9d158
Create Date: 2026-12-28

`leads.source` may say `customer_list` (`crm/customer_list.py`, D-1306). The wider check is added
NOT VALID and validated after, so `leads` is not held against writers while its rows are read.
`downgrade()` writes those rows as `manual`, which is what they are without the new word.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "d5f8b2c6e741"
down_revision: str | Sequence[str] | None = "c2e7a4f9d158"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_BEFORE = "('inbound_call', 'webhook', 'campaign', 'manual', 'test_call', 'outbound_call')"
_AFTER = (
    "('inbound_call', 'webhook', 'campaign', 'manual', 'test_call', 'outbound_call', "
    "'customer_list')"
)


def _allow(sources: str) -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute("ALTER TABLE leads DROP CONSTRAINT ck_leads_source_enum")
    op.execute(
        f"ALTER TABLE leads ADD CONSTRAINT ck_leads_source_enum CHECK (source IN {sources}) "
        "NOT VALID"
    )
    op.execute("ALTER TABLE leads VALIDATE CONSTRAINT ck_leads_source_enum")


def upgrade() -> None:
    _allow(_AFTER)


def downgrade() -> None:
    # Row security is off for this one statement: it must reach every account's rows.
    op.execute("ALTER TABLE leads NO FORCE ROW LEVEL SECURITY")
    op.execute("UPDATE leads SET source = 'manual' WHERE source = 'customer_list'")
    op.execute("ALTER TABLE leads FORCE ROW LEVEL SECURITY")
    _allow(_BEFORE)
