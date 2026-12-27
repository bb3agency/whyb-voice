"""a signed-in person sees the invitations sent to their own proved address (D-1254)

Revision ID: c4f1a8d2e6b9
Revises: b7e2c9a4d6f3
Create Date: 2026-12-27
"""

from __future__ import annotations

from collections.abc import Sequence

from alembic import op

revision: str = "c4f1a8d2e6b9"
down_revision: str | Sequence[str] | None = "b7e2c9a4d6f3"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None


def upgrade() -> None:
    # A second PERMISSIVE read policy, as `invitations_token_read` is: rows addressed to the one
    # address `db/session.invited_address_session` names. Reads only; every write stays under
    # `tenant_isolation`.
    op.execute(
        """
        CREATE POLICY invitations_own_address_read ON invitations FOR SELECT
        USING (
            tenant_id = NULLIF(current_setting('app.tenant_id', true), '')::uuid
            OR lower(btrim(email)) = NULLIF(current_setting('app.invited_address', true), '')
        )
        """
    )


def downgrade() -> None:
    op.execute("DROP POLICY IF EXISTS invitations_own_address_read ON invitations")
