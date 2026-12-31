"""one WhatsApp for bookings at one minute, a reply that was typed, and the accounts three tries missed

Revision ID: a9c3e7f5b148
Revises: e1b8d5a3c720
Create Date: 2026-12-31 22:00:00.000000

D-1402 (founder, 31 Dec 2026: "very, very accurate without any false positives").

* `appointment_messages.told_by`: the message that speaks for this booking too, sent once to a
  number that holds several at the same minute.
* `answer` may be `wrote`: they answered in words, which we never read, instead of a button.
* `appointments.no_whatsapp`: they said no to a WhatsApp on the call they booked on. A yes they gave
  the business before still stands, and nothing about this booking is written to them.
* "Call new leads" gets its two more tries (e1b8d5a3c720) also where the one thing its owner ever
  published was which agent calls, which setting up an agent does for them.

Down: a typed reply is no answer there; messages told by another stand on their own.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a9c3e7f5b148"
down_revision: str | None = "e1b8d5a3c720"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_TABLE = "appointment_messages"
_MORE = "jsonb_set(jsonb_set({steps}, '{{0,retries}}', '2'), '{{0,retry_minutes}}', '60')"

_ADD = f"""
INSERT INTO follow_up_versions
    (id, tenant_id, follow_up_id, number, steps, trigger, settings)
SELECT gen_random_uuid(), v.tenant_id, v.follow_up_id, v.number + 1,
       {_MORE.format(steps="v.steps")}, v.trigger, v.settings
FROM follow_ups f
JOIN follow_up_versions v ON v.id = f.live_version_id
WHERE f.starter = 'call_new_leads' AND f.draft IS NULL
  AND jsonb_array_length(v.steps) = 1 AND v.steps->0->>'kind' = 'call'
  AND coalesce((v.steps->0->>'retries')::int, 0) = 0
  AND EXISTS (SELECT 1 FROM follow_up_versions o WHERE o.follow_up_id = f.id AND o.number = 1)
  AND NOT EXISTS (
      SELECT 1 FROM follow_up_versions o
      WHERE o.follow_up_id = f.id
        AND ((o.steps #- '{{0,agent_id}}') IS DISTINCT FROM (v.steps #- '{{0,agent_id}}')
             OR o.trigger IS DISTINCT FROM v.trigger OR o.settings IS DISTINCT FROM v.settings))
"""

_IN_FORCE = f"""
UPDATE follow_ups f SET live_version_id = n.id, updated_at = now()
FROM follow_up_versions v JOIN follow_up_versions n
  ON n.follow_up_id = v.follow_up_id AND n.number = v.number + 1
WHERE v.id = f.live_version_id AND f.starter = 'call_new_leads' AND n.published_by IS NULL
  AND coalesce((v.steps->0->>'retries')::int, 0) = 0
  AND n.steps = {_MORE.format(steps="v.steps")}
"""


def _answers(allowed: str) -> None:
    name = op.f(f"ck_{_TABLE}_answer_enum")
    op.drop_constraint(name, _TABLE, type_="check")
    op.create_check_constraint(name, _TABLE, f"answer IS NULL OR answer IN {allowed}")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(_TABLE, sa.Column("told_by", sa.UUID(), nullable=True))
    op.create_foreign_key(
        op.f(f"fk_{_TABLE}_told_by_{_TABLE}"),
        _TABLE,
        _TABLE,
        ["told_by"],
        ["id"],
        ondelete="SET NULL",
    )
    op.create_index(
        f"ix_{_TABLE}_told_by",
        _TABLE,
        ["told_by"],
        postgresql_where=sa.text("told_by IS NOT NULL"),
    )
    op.add_column(
        "appointments",
        sa.Column("no_whatsapp", sa.Boolean(), nullable=False, server_default=sa.text("false")),
    )
    _answers("('coming', 'new_time', 'cancel', 'no', 'call_me', 'wrote')")
    # The tables' owner is held to their policies too, so they are lifted for these two alone.
    op.execute("ALTER TABLE follow_ups NO FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE follow_up_versions NO FORCE ROW LEVEL SECURITY")
    op.execute(_ADD)
    op.execute(_IN_FORCE)
    op.execute("ALTER TABLE follow_ups FORCE ROW LEVEL SECURITY")
    op.execute("ALTER TABLE follow_up_versions FORCE ROW LEVEL SECURITY")


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute("ALTER TABLE appointment_messages NO FORCE ROW LEVEL SECURITY")
    op.execute("UPDATE appointment_messages SET answer = NULL WHERE answer = 'wrote'")
    op.execute("ALTER TABLE appointment_messages FORCE ROW LEVEL SECURITY")
    _answers("('coming', 'new_time', 'cancel', 'no', 'call_me')")
    op.drop_column("appointments", "no_whatsapp")
    op.drop_index(f"ix_{_TABLE}_told_by", table_name=_TABLE)
    op.drop_constraint(op.f(f"fk_{_TABLE}_told_by_{_TABLE}"), _TABLE, type_="foreignkey")
    op.drop_column(_TABLE, "told_by")
