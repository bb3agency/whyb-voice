"""DigiLocker straight from the government: its name, and the consent behind each run (D-1213)

Revision ID: c8d4f1a73e26
Revises: a4c7e2d9f815
Create Date: 2026-12-26

`digilocker` joins the providers a run and a verification may name. It is the government's own
platform asked directly, not Setu the company.

`kyc_verification_requests` gains the consent a run was started on: which version of the words
(`compliance/kyc_consent.py`), the purpose given, when, and who agreed. DigiLocker's Terms of
Use for requesters (2 June 2025, s.4(c), 4(d), 6(b)) ask for explicit, informed consent before
anything is read, so a `digilocker` run without one is refused by the database as well. Runs
of other providers opened before this have none and stay as they are.

Nothing DigiLocker sends has a column here: no date of birth, address, photo, document, full
number or token.

LOCKING: the columns are nullable, so catalogue-only; every CHECK is added NOT VALID and
validated on its own, which does not block writes.

DOWNGRADE REFUSES while any `digilocker` run or verification is on file: the older CHECK does
not allow the name, and deleting an identity record to go back a version is not this
migration's to decide.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "c8d4f1a73e26"
down_revision: str | Sequence[str] | None = "a4c7e2d9f815"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

RUNS = "kyc_verification_requests"
_BEFORE = "('setu', 'digio', 'cashfree', 'sandbox', 'fake')"
_AFTER = "('setu', 'digio', 'cashfree', 'sandbox', 'fake', 'digilocker')"
_PROVIDER_CHECKS = (
    (RUNS, "ck_kyc_verification_requests_provider_enum", "provider IN {names}"),
    (
        "kyc_records",
        "ck_kyc_records_verification_provider_enum",
        "verification_provider IS NULL OR verification_provider IN {names}",
    ),
)
_CONSENT_CHECKS = {
    "ck_kyc_verification_requests_consent_is_whole": (
        "(consent_version IS NULL) = (consented_at IS NULL) "
        "AND (consent_version IS NULL) = (consent_purpose IS NULL) "
        "AND (consent_version IS NULL) = (started_by_user_id IS NULL)"
    ),
    "ck_kyc_verification_requests_digilocker_run_has_consent": (
        "provider <> 'digilocker' OR (consent_version IS NOT NULL AND id_document IS NOT NULL)"
    ),
}
_FOREIGN_KEY = "fk_kyc_verification_requests_started_by_user_id_users"


def _check(table: str, name: str, predicate: str) -> None:
    op.execute(f"ALTER TABLE {table} ADD CONSTRAINT {name} CHECK ({predicate}) NOT VALID")
    op.execute(f"ALTER TABLE {table} VALIDATE CONSTRAINT {name}")


def _name_providers(names: str) -> None:
    for table, name, predicate in _PROVIDER_CHECKS:
        op.execute(f"ALTER TABLE {table} DROP CONSTRAINT {name}")
        _check(table, name, predicate.format(names=names))


def upgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.add_column(RUNS, sa.Column("consent_version", sa.Integer(), nullable=True))
    op.add_column(RUNS, sa.Column("consent_purpose", sa.Text(), nullable=True))
    op.add_column(RUNS, sa.Column("consented_at", sa.DateTime(timezone=True), nullable=True))
    op.add_column(RUNS, sa.Column("started_by_user_id", sa.UUID(), nullable=True))
    op.create_foreign_key(
        _FOREIGN_KEY, RUNS, "users", ["started_by_user_id"], ["id"], ondelete="RESTRICT"
    )
    _name_providers(_AFTER)
    for name, predicate in _CONSENT_CHECKS.items():
        _check(RUNS, name, predicate)


def downgrade() -> None:
    op.execute("SET LOCAL lock_timeout = '3s'")
    # First, so a refusal leaves everything as it was.
    _name_providers(_BEFORE)
    for name in _CONSENT_CHECKS:
        op.execute(f"ALTER TABLE {RUNS} DROP CONSTRAINT {name}")
    op.drop_constraint(_FOREIGN_KEY, RUNS, type_="foreignkey")
    for column in ("started_by_user_id", "consented_at", "consent_purpose", "consent_version"):
        op.drop_column(RUNS, column)
