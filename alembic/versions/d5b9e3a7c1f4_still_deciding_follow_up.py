"""a ready-made Follow-up for people who are still deciding (D-1418)

Revision ID: d5b9e3a7c1f4
Revises: c8f2a6d4e1b7
Create Date: 2027-01-01

Widens the CHECK on `follow_ups.starter` by `still_deciding`. No row changes, so nothing is switched
on or off and nobody is called or messaged. The table keeps its FORCEd `tenant_isolation`.

`downgrade()` clears the starter of those made meanwhile, which then keep running as ordinary ones.
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "d5b9e3a7c1f4"
down_revision: str | Sequence[str] | None = "c8f2a6d4e1b7"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_CHECK = "ck_follow_ups_starter_enum"
_BEFORE = (
    "call_new_leads",
    "qualify_new_leads",
    "missed_call_callback",
    "appointment_reminder",
    "payment_reminder",
    "win_back",
    "campaign_whatsapp",
)


def _starters(allowed: tuple[str, ...]) -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.drop_constraint(op.f(_CHECK), "follow_ups", type_="check")
    op.create_check_constraint(
        op.f(_CHECK), "follow_ups", f"starter IS NULL OR starter IN {allowed!r}"
    )


def upgrade() -> None:
    _starters((*_BEFORE, "still_deciding"))


def downgrade() -> None:
    # Under FORCEd RLS the table's owner matches no row without a tenant (as `e7c3a9f15b42`).
    op.execute("ALTER TABLE follow_ups NO FORCE ROW LEVEL SECURITY")
    op.execute("UPDATE follow_ups SET starter = NULL WHERE starter = 'still_deciding'")
    op.execute("ALTER TABLE follow_ups FORCE ROW LEVEL SECURITY")
    _starters(_BEFORE)
