"""clients are told of the holidays box before Sankranti

Revision ID: e1c9d4b7a385
Revises: d5f8b2c6e741
Create Date: 2026-12-28

One announcement for every client (`announcements/`, D-1307), from 4 to 17 January 2027: an agent
tells callers the business is closed only where the owner has listed the day and ticked the box
(D-1255). It is an ordinary row, so an operator may change or end it in the console.

Written only where somebody operates the platform: a new or test database, which has no operator,
starts with no announcements. `downgrade()` takes the one row away.
"""

from collections.abc import Sequence

from alembic import op

revision: str = "e1c9d4b7a385"
down_revision: str | Sequence[str] | None = "d5f8b2c6e741"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ID = "01941f29-7c00-7000-8000-0000000d1307"


def upgrade() -> None:
    op.execute(
        "INSERT INTO platform_announcements (id, headline, message, link_url, link_label, tone, "
        "audience, starts_at, ends_at, created_at, updated_at) "
        f"SELECT '{_ID}', 'Closed for Sankranti?', "
        "'Add the days you are closed, and your agents tell callers who ring on those days.', "
        "'/lead-sources#calling-hours', 'Add your holidays', 'info', 'all', "
        "'2027-01-04 09:00+05:30', '2027-01-17 00:00+05:30', now(), now() "
        "WHERE EXISTS (SELECT 1 FROM admin_users) ON CONFLICT DO NOTHING"
    )


def downgrade() -> None:
    op.execute(f"DELETE FROM platform_announcements WHERE id = '{_ID}'")
