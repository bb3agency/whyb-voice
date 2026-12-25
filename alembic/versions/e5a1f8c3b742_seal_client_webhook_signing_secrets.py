"""outbound_webhooks: seal the secrets clients' webhooks are signed with

Revision ID: e5a1f8c3b742
Revises: d2c7a9e4f135
Create Date: 2026-12-25 23:25:00.000000

Seals `secret_ref` and `previous_secret_ref` of every `webhook` row written before the api sealed
them itself (`apps/api/integrations/sealed_signing.py`), as `c4f7a2e9d1b6` did for lead sources.
The other kinds keep the id of a connection there, joined on in SQL, and are left as they are.

`PLATFORM_KEK` must be present: sealing is done in Python, where the api runs. The reader takes
both forms, so the release may run before or after this, and a value already sealed is skipped,
so a partial run can be repeated. Offline (`--sql`) nothing can be sealed and a note is written.

A release from before the sealing signs with the sealed text itself, which the client's system
refuses. Going back past that release needs this downgrade first: it opens every value again. A
value no key we hold opens is left and counted: it signs nothing on any release, and stopping
would keep every other client's webhook from working after a rollback.

THE RLS BRACKET: FORCE ROW LEVEL SECURITY subjects the owner to `tenant_isolation`; without
lifting it these UPDATEs would match nothing (`tests/migration_rls_bracket_test.py`).
"""

from __future__ import annotations

from collections.abc import Callable, Sequence

import sqlalchemy as sa
from alembic import op
from apps.api.db.migration_offline import emit_note, is_offline

revision: str = "e5a1f8c3b742"
down_revision: str | None = "d2c7a9e4f135"
branch_labels: str | Sequence[str] | None = None
depends_on: str | Sequence[str] | None = None

_ROWS = (
    "SELECT id, tenant_id, secret_ref, previous_secret_ref FROM outbound_webhooks "
    "WHERE kind = 'webhook' FOR UPDATE"
)
_WRITE = (
    "UPDATE outbound_webhooks SET secret_ref = :current, previous_secret_ref = :previous "
    "WHERE id = :id"
)


def _rewrite(transform: Callable[[str, str, str], str | None]) -> int:
    if is_offline():
        raise RuntimeError("e5a1f8c3b742 seals rows in Python and must run online")
    bind = op.get_bind()
    op.execute("SET LOCAL lock_timeout = '3s'")
    op.execute("ALTER TABLE outbound_webhooks NO FORCE ROW LEVEL SECURITY")
    try:
        changed = 0
        for row_id, tenant_id, current, previous in bind.execute(sa.text(_ROWS)).all():
            new = [
                None if value is None else transform(value, str(tenant_id), str(row_id))
                for value in (current, previous)
            ]
            if new == [current, previous]:
                continue
            bind.execute(sa.text(_WRITE), {"id": row_id, "current": new[0], "previous": new[1]})
            changed += 1
        return changed
    finally:
        op.execute("ALTER TABLE outbound_webhooks FORCE ROW LEVEL SECURITY")


def upgrade() -> None:
    if is_offline():
        emit_note("e5a1f8c3b742: run online; webhook signing secrets are sealed in Python.")
        return
    from apps.api.core.sealed_text import is_sealed
    from apps.api.integrations.sealed_signing import seal_signing_secret

    def seal(value: str, tenant_id: str, endpoint_id: str) -> str:
        if is_sealed(value):
            return value
        return seal_signing_secret(value, tenant_id=tenant_id, endpoint_id=endpoint_id)

    sealed = _rewrite(seal)
    print(f"e5a1f8c3b742: sealed the secrets of {sealed} webhook(s).")  # noqa: T201 - deploy log


def downgrade() -> None:
    if is_offline():
        emit_note("e5a1f8c3b742: run the downgrade online; sealed values need the key.")
        return
    from apps.api.core.errors import ProblemError
    from apps.api.integrations.sealed_signing import open_signing_secret

    unopened = 0

    def open_(value: str, tenant_id: str, endpoint_id: str) -> str | None:
        nonlocal unopened
        try:
            return open_signing_secret(value, tenant_id=tenant_id, endpoint_id=endpoint_id)
        except ProblemError:
            unopened += 1
            return value

    opened = _rewrite(open_)
    print(  # noqa: T201 - deploy log
        f"e5a1f8c3b742: opened the secrets of {opened} webhook(s); {unopened} value(s) could "
        "not be opened and were left."
    )
