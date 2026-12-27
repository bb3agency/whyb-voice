"""The revision that keeps admins' reasons, masks old file names and refuses a campaign that would
wait for good (D-1251)."""

from __future__ import annotations

import uuid

import pytest
from alembic.migration import MigrationContext
from alembic.operations import Operations
from apps.api.compliance.kyc_documents import accept_upload
from apps.api.db.session import tenant_session
from sqlalchemy import text
from sqlalchemy.exc import IntegrityError
from tests.call_notices_holders_test import _campaign
from tests.call_notices_repair_migration_test import load_revision, rls_bound_owner
from tests.dispatch_budget_test import _tenant

REVISION = "b7e2c9a4d6f3_the_reasons_admins_type"

NAMES = (
    "PAN_ABCDE1234F.pdf",
    "abcde1234f and GHIJK5678L.pdf",
    "Aadhaar 1234 5678 9012.pdf",
    "GST 37ABCDE1234F1Z5.pdf",
    "Scan 2026-12-27.pdf",
)


@pytest.mark.parametrize("name", NAMES)
def test_an_old_file_name_is_masked_as_a_new_upload_is(name: str) -> None:
    masks = load_revision(REVISION)
    with rls_bound_owner() as (connection, bind):
        tenant, document = uuid.uuid4(), uuid.uuid4()
        connection.execute(
            text(
                "INSERT INTO organizations (id, name, slug, status, plan_tier, created_at, "
                "updated_at) VALUES (:t, 'Clinic', :s, 'active', 'prepaid', now(), now())"
            ),
            {"t": tenant, "s": f"mask-{tenant.hex[:10]}"},
        )
        user = uuid.uuid4()
        connection.execute(
            text("INSERT INTO users (id, email) VALUES (:u, :e)"),
            {"u": user, "e": f"{user.hex}@example.in"},
        )
        connection.execute(
            text(
                "INSERT INTO kyc_documents (id, tenant_id, slot, kind, object_key, filename, "
                "content_type, size_bytes, sha256, uploaded_by_user_id, payload_nonce, "
                "dek_wrapped, dek_nonce, kek_version, created_at, updated_at) VALUES (:i, :t, "
                "'business', 'gst', :k, :f, 'application/pdf', 10, repeat('0', 64), :u, "
                "'\\x00'::bytea, '\\x00'::bytea, '\\x00'::bytea, 1, now(), now())"
            ),
            {"i": document, "t": tenant, "k": f"kyc/{document}", "f": name, "u": user},
        )
        connection.execute(text("ALTER TABLE kyc_documents NO FORCE ROW LEVEL SECURITY"))
        bind()
        connection.execute(text(masks._MASK_FILE_NAMES))
        kept = connection.scalar(
            text("SELECT filename FROM kyc_documents WHERE id = :i"), {"i": document}
        )
    assert kept == accept_upload(filename=name, data=b"%PDF-1.7\n").filename


async def test_a_scheduled_campaign_without_a_start_is_refused() -> None:
    """The sweep finds a scheduled campaign by its schedule, so such a one would wait for good."""
    tenant, agent = await _tenant()
    campaign = await _campaign(tenant, agent)
    stuck = text("UPDATE campaigns SET status = 'scheduled', schedule = NULL WHERE id = :c")
    with pytest.raises(IntegrityError, match="scheduled_has_a_start"):
        async with tenant_session(tenant) as session:
            await session.execute(stuck, {"c": campaign})


def test_the_migration_goes_back_and_up_again() -> None:
    """Under an owner that row-level security binds, as production's is."""
    revision = load_revision(REVISION)
    state = text(
        "SELECT to_regclass('audit_reasons') IS NOT NULL, "
        "(SELECT convalidated FROM pg_constraint "
        " WHERE conname = 'ck_campaigns_scheduled_has_a_start'), "
        "to_regproc('whyb_audit_reasons_append_only') IS NOT NULL"
    )
    with rls_bound_owner() as (connection, become):
        become()
        with Operations.context(MigrationContext.configure(connection)):
            revision.downgrade()
            assert tuple(connection.execute(state).one()) == (False, None, False)
            revision.upgrade()
        assert tuple(connection.execute(state).one()) == (True, True, True)
        forced = connection.execute(
            text(
                "SELECT relname FROM pg_class WHERE relrowsecurity AND relforcerowsecurity "
                "AND relname IN ('audit_reasons', 'kyc_documents') ORDER BY 1"
            )
        ).scalars()
        assert list(forced) == ["audit_reasons", "kyc_documents"]
