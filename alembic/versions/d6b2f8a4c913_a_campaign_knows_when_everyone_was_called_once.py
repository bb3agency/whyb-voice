"""a campaign knows when everyone on it had been called once

Revision ID: d6b2f8a4c913
Revises: a7d3e9b1c5f2
Create Date: 2026-12-28

D-1315. `campaigns.first_round_at` is the moment nobody on the list was left uncalled, which is when
its owner is sent the first-round summary. A campaign started before this and already past that
moment is dated by its last change, so the release sends nobody a summary of an old campaign.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "d6b2f8a4c913"
down_revision: str | Sequence[str] | None = "a7d3e9b1c5f2"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(
        "campaigns", sa.Column("first_round_at", sa.DateTime(timezone=True), nullable=True)
    )
    # Both tables are FORCE-RLS'd, which binds a non-superuser owner (production) to the
    # fail-closed tenant policy, so FORCE is lifted for the one statement and put back.
    op.execute("ALTER TABLE campaigns NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE campaign_contacts NO FORCE ROW LEVEL SECURITY")
    try:
        op.execute(
            "UPDATE campaigns c SET first_round_at = c.updated_at "
            "WHERE c.launched_at IS NOT NULL AND EXISTS (SELECT 1 FROM campaign_contacts cc "
            "WHERE cc.campaign_id = c.id AND cc.last_call_id IS NOT NULL) "
            "AND NOT EXISTS (SELECT 1 FROM campaign_contacts cc WHERE cc.campaign_id = c.id "
            "AND ((cc.status = 'pending' AND cc.included AND cc.attempts = 0) "
            "OR (cc.status = 'dialing' AND cc.attempts <= 1)))"
        )
    finally:
        op.execute("ALTER TABLE campaigns FORCE ROW LEVEL SECURITY")
        op.execute("ALTER TABLE campaign_contacts FORCE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_column("campaigns", "first_round_at")
