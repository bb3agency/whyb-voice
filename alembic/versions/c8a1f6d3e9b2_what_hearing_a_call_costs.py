"""What a minute of hearing a call costs us, with Plivo's Mayna and with Sarvam

Revision ID: c8a1f6d3e9b2
Revises: a7e3d9b5c2f8
Create Date: 2026-12-22 12:00:00.000000

`platform_cost_attestations.subject` accepts `mayna_hearing_inr_min` and `sarvam_hearing_inr_min`,
an operator's effective-dated readings of rupees a minute, tax included. No table is added and RLS
is unchanged: the table is platform-wide.

DOWNGRADE refuses while an attested row uses either: the table is append-only.
"""

from __future__ import annotations

import re
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from apps.api.db.migration_offline import probe_skipped_offline

revision: str = "c8a1f6d3e9b2"
down_revision: str | None = "a7e3d9b5c2f8"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Frozen copies, not imports: a migration records what the schema became at this revision.
_COSTS = "platform_cost_attestations"
_SUBJECT_CK = "ck_platform_cost_attestations_subject_enum"
_ADDED = ("mayna_hearing_inr_min", "sarvam_hearing_inr_min")
#: The values in force at `a7e3d9b5c2f8`, for a script written without a database to ask.
_SUBJECTS = (
    "thinnest_topup_fee",
    "razorpay_topup_fee",
    "thinnest_number_month",
    "bolna_number_month",
    "carrier_number_month",
    "pipecat_cloud_session_usd_min",
    "pipecat_cloud_warm_usd_min",
    "sarvam_voice_inr_kchar",
    "gnani_voice_inr_kchar",
    "own_server_month",
    "koyal_voice_inr_kchar",
)


def _in_force(frozen: tuple[str, ...]) -> list[str]:
    """What the CHECK accepts now: another branch may have added a value of its own."""
    if probe_skipped_offline(f"offline `--sql`: the values `{_SUBJECT_CK}` accepts were not read."):
        return list(frozen)
    stated = (
        op.get_bind()
        .execute(
            sa.text("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = :name"),
            {"name": _SUBJECT_CK},
        )
        .scalar_one()
    )
    return re.findall(r"'([a-z0-9_]+)'", stated)


def _allow(values: Sequence[str]) -> None:
    listed = ", ".join(f"'{value}'" for value in values)
    op.drop_constraint(op.f(_SUBJECT_CK), _COSTS, type_="check")
    op.create_check_constraint(op.f(_SUBJECT_CK), _COSTS, f"subject IN ({listed})")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    _allow([*_in_force(_SUBJECTS), *_ADDED])


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    _refuse_stranded_rows()
    _allow([s for s in _in_force((*_SUBJECTS, *_ADDED)) if s not in _ADDED])


def _refuse_stranded_rows() -> None:
    """Refuse BEFORE anything changes: an attested figure cannot be deleted (append-only)."""
    listed = ", ".join(f"'{value}'" for value in _ADDED)
    counted = f"SELECT count(*) FROM {_COSTS} WHERE subject IN ({listed})"
    if probe_skipped_offline(
        "offline `--sql`: the pre-flight that refuses to narrow this CHECK while a row uses a\n"
        f"new value was NOT run. Check first with:\n{counted};"
    ):
        return
    held = op.get_bind().execute(sa.text(counted)).scalar_one()
    if held:
        raise RuntimeError(f"{held} attested row(s) use a value this downgrade would refuse.")
