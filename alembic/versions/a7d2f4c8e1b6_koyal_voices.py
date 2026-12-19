"""Plivo's Koyal voices: listed in the voice catalogue, and what they cost us per thousand characters

Revision ID: a7d2f4c8e1b6
Revises: c5a9e3f7b218
Create Date: 2026-12-19 21:00:00.000000

`platform_voice_catalog.provider` accepts `plivo`, and `platform_cost_attestations.subject` accepts
`koyal_voice_inr_kchar`, an operator's effective-dated reading of rupees per thousand characters,
GST included. No table is added and RLS is unchanged: both tables are platform-wide.

DOWNGRADE refuses while an attested row uses the new subject. It deletes Koyal's catalogue rows,
which the next hourly read of Plivo's list writes again; what an operator had switched on is lost.
"""

from __future__ import annotations

import re
from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

from apps.api.db.migration_offline import probe_skipped_offline

revision: str = "a7d2f4c8e1b6"
down_revision: str | None = "c5a9e3f7b218"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

# Frozen copies, not imports: a migration records what the schema became at this revision.
_COSTS = "platform_cost_attestations"
_SUBJECT_CK = "ck_platform_cost_attestations_subject_enum"
_SUBJECT = "koyal_voice_inr_kchar"
_VOICES = "platform_voice_catalog"
_PROVIDER_CK = "ck_platform_voice_catalog_provider"
_PROVIDER = "plivo"
#: The values in force at `c5a9e3f7b218`, for a script written without a database to ask.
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
)
_PROVIDERS = ("cartesia", "gnani", "thinnest", "sarvam")


def _in_force(constraint: str, frozen: tuple[str, ...]) -> list[str]:
    """What the CHECK accepts now: another branch may have added a value of its own."""
    if probe_skipped_offline(f"offline `--sql`: the values `{constraint}` accepts were not read."):
        return list(frozen)
    stated = (
        op.get_bind()
        .execute(
            sa.text("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = :name"),
            {"name": constraint},
        )
        .scalar_one()
    )
    return re.findall(r"'([a-z0-9_]+)'", stated)


def _allow(table: str, constraint: str, column: str, values: Sequence[str]) -> None:
    listed = ", ".join(f"'{value}'" for value in values)
    op.drop_constraint(op.f(constraint), table, type_="check")
    op.create_check_constraint(op.f(constraint), table, f"{column} IN ({listed})")


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    subjects = _in_force(_SUBJECT_CK, _SUBJECTS)
    _allow(_COSTS, _SUBJECT_CK, "subject", [*subjects, _SUBJECT])
    providers = _in_force(_PROVIDER_CK, _PROVIDERS)
    _allow(_VOICES, _PROVIDER_CK, "provider", [*providers, _PROVIDER])


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    _refuse_stranded_rows()
    subjects = _in_force(_SUBJECT_CK, (*_SUBJECTS, _SUBJECT))
    _allow(_COSTS, _SUBJECT_CK, "subject", [s for s in subjects if s != _SUBJECT])
    op.execute(f"DELETE FROM {_VOICES} WHERE provider = '{_PROVIDER}'")
    providers = _in_force(_PROVIDER_CK, (*_PROVIDERS, _PROVIDER))
    _allow(_VOICES, _PROVIDER_CK, "provider", [p for p in providers if p != _PROVIDER])


def _refuse_stranded_rows() -> None:
    """Refuse BEFORE anything changes: an attested figure cannot be deleted (append-only)."""
    counted = f"SELECT count(*) FROM {_COSTS} WHERE subject = '{_SUBJECT}'"
    if probe_skipped_offline(
        "offline `--sql`: the pre-flight that refuses to narrow this CHECK while a row uses the\n"
        f"new value was NOT run. Check first with:\n{counted};"
    ):
        return
    held = op.get_bind().execute(sa.text(counted)).scalar_one()
    if held:
        raise RuntimeError(f"{held} attested row(s) use a value this downgrade would refuse.")
