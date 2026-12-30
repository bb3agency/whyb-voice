"""a campaign's list is confirmed as no cold calling, by whom and in which words

Revision ID: a4e7c2d9b6f1
Revises: c3d8f1a6e4b9
Create Date: 2026-12-30 18:40:00.000000

D-1379 (founder, 30 Dec 2026). `campaigns.consent_source` takes `client_confirmed`, the one tick that
replaced the source and date of the list; `consent_confirmed_by` and `consent_statement_version` say
who ticked it and which words they read. Older answers stay as they were given.
"""

from collections.abc import Sequence

import sqlalchemy as sa
from alembic import op

revision: str = "a4e7c2d9b6f1"
down_revision: str | None = "c3d8f1a6e4b9"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ENUM = "ck_campaigns_consent_source_enum"
_BEFORE = (
    "'existing_customer', 'inbound_enquiry', 'web_form_optin', 'offline_form_optin', "
    "'purchased_list'"
)
_SIGNED = "ck_campaigns_client_confirmed_says_which_words"


def upgrade() -> None:
    op.add_column("campaigns", sa.Column("consent_confirmed_by", sa.UUID(), nullable=True))
    op.add_column("campaigns", sa.Column("consent_statement_version", sa.Integer(), nullable=True))
    op.create_foreign_key(
        op.f("fk_campaigns_consent_confirmed_by_users"),
        "campaigns",
        "users",
        ["consent_confirmed_by"],
        ["id"],
        ondelete="SET NULL",
    )
    op.drop_constraint(op.f(_ENUM), "campaigns", type_="check")
    op.create_check_constraint(
        op.f(_ENUM),
        "campaigns",
        f"consent_source IS NULL OR consent_source IN ({_BEFORE}, 'client_confirmed')",
    )
    op.create_check_constraint(
        op.f(_SIGNED),
        "campaigns",
        "consent_source IS DISTINCT FROM 'client_confirmed' "
        "OR consent_statement_version IS NOT NULL",
    )


def downgrade() -> None:
    op.drop_constraint(op.f(_SIGNED), "campaigns", type_="check")
    op.drop_constraint(op.f(_ENUM), "campaigns", type_="check")
    # The older code has no such answer, and asks again: a tick is never turned into a source
    # nobody named. The migration's role owns the table and FORCE holds it to the tenant policy.
    op.execute("ALTER TABLE campaigns NO FORCE ROW LEVEL SECURITY")
    op.execute(
        "UPDATE campaigns SET consent_source = NULL, consent_collected_at = NULL "
        "WHERE consent_source = 'client_confirmed'"
    )
    op.execute("ALTER TABLE campaigns FORCE ROW LEVEL SECURITY")
    op.create_check_constraint(
        op.f(_ENUM), "campaigns", f"consent_source IS NULL OR consent_source IN ({_BEFORE})"
    )
    op.drop_constraint(
        op.f("fk_campaigns_consent_confirmed_by_users"), "campaigns", type_="foreignkey"
    )
    op.drop_column("campaigns", "consent_statement_version")
    op.drop_column("campaigns", "consent_confirmed_by")
