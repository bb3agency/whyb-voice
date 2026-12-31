"""an alarm email could not carry says so, and a complaint's number can be deleted

Revision ID: c4dab6c8f135
Revises: b7e2c5f8d1a3
Create Date: 2026-12-31 15:00:00.000000

D-1376 (founder, 31 Dec 2026): while our email service is away, urgent alarms go to the admins'
WhatsApp. `mail_failed_at` is when an alarm's email was last refused; `whatsapp_tried_at` is the
claim that keeps it to one message each, `whatsapp_sent_at` that WhatsApp took it.

D-1377 (founder, 31 Dec 2026): a complaint the phone company forwarded no longer keeps the person's
number for ever. `erase_asked_at` is when their erasure met a complaint still being answered, whose
number then goes as soon as it is over (`workers/retention`).
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c4dab6c8f135"
down_revision: str | None = "b7e2c5f8d1a3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_INSTANT = sa.DateTime(timezone=True)
_ALARM_COLUMNS = ("mail_failed_at", "whatsapp_tried_at", "whatsapp_sent_at")


def upgrade() -> None:
    for name in _ALARM_COLUMNS:
        op.add_column("platform_alerts", sa.Column(name, _INSTANT, nullable=True))
    op.add_column("carrier_complaints", sa.Column("erase_asked_at", _INSTANT, nullable=True))
    op.alter_column("carrier_complaints", "to_e164", existing_type=sa.Text(), nullable=True)


def downgrade() -> None:
    # The column cannot be required again while a deleted number is an empty one. The stand-in is
    # the one other emptied records carry (`retention.ANONYMIZED_PHONE`). The table's owner is held
    # to its policies too, so they are lifted for this one statement.
    op.execute("ALTER TABLE carrier_complaints NO FORCE ROW LEVEL SECURITY")
    op.execute("UPDATE carrier_complaints SET to_e164 = '+910000000000' WHERE to_e164 IS NULL")
    op.execute("ALTER TABLE carrier_complaints FORCE ROW LEVEL SECURITY")
    op.alter_column("carrier_complaints", "to_e164", existing_type=sa.Text(), nullable=False)
    op.drop_column("carrier_complaints", "erase_asked_at")
    for name in reversed(_ALARM_COLUMNS):
        op.drop_column("platform_alerts", name)
