"""What our own admins did to the platform can be read, by name, without a database client."""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator

import pytest
from apps.api.authn.service import _audit as authn_audit
from apps.api.compliance.audit import write_audit
from apps.api.core.context import Principal
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text
from tests.dispatch_budget_test import _tenant


async def _admin(name: str, role: str = "superadmin") -> uuid.UUID:
    admin_id = uuid.uuid4()
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, name, role, created_at, updated_at) "
                "VALUES (:id, :name, :role, now(), now())"
            ),
            {"id": admin_id, "name": name, "role": role},
        )
    return admin_id


def _as(admin_id: uuid.UUID) -> dict[str, str]:
    return {"Authorization": f"Bearer dev:admin:{admin_id}"}


@pytest.fixture
async def http() -> AsyncIterator[AsyncClient]:
    async with AsyncClient(transport=ASGITransport(app=app), base_url="http://api") as client:
        yield client


async def test_what_an_admin_changed_is_listed_with_who_and_on_what(http: AsyncClient) -> None:
    asha, ravi = await _admin("Asha"), await _admin("Ravi", "operator")
    principal = Principal(realm="admin", user_id=asha, tenant_id=None, role="superadmin")
    tenant_id, _ = await _tenant()
    async with untenanted_session() as session:
        for action, kind, held in (
            ("platform.config_set", "platform_settings", "call_nudge_count"),
            ("admin.operator_created", "admin_user", str(ravi)),
        ):
            await write_audit(
                session, action=action, actor=principal, object_type=kind, object_id=held
            )
        await write_audit(session, action="auth.login_failed", object_type="auth_subject")
    async with tenant_session(tenant_id) as session:
        await write_audit(
            session, action="credit.grant", actor=principal, tenant_id=tenant_id, object_id="x"
        )

    answer = await http.get("/v1/ops/activity", params={"limit": 2}, headers=_as(asha))
    assert answer.status_code == 200, answer.text
    page = answer.json()
    assert [(e["action"], e["actor_label"], e["object_label"]) for e in page["entries"]] == [
        ("admin.operator_created", "Asha", "Ravi"),
        (
            "platform.config_set",
            "Asha",
            "Times to ask a quiet caller if they are still there",
        ),
    ], "neither a stranger's sign-in nor one client's entry is among them"
    assert page["total"] >= 2

    older = await http.get("/v1/ops/activity", params={"limit": 1, "offset": 1}, headers=_as(asha))
    assert older.json()["entries"][0]["action"] == "platform.config_set"
    assert (await http.get("/v1/ops/activity", headers=_as(ravi))).status_code == 403


async def test_the_reason_an_admin_typed_is_read_beside_what_they_did(http: AsyncClient) -> None:
    """It went to the server's log files only, which are overwritten within weeks."""
    asha = await _admin("Asha")
    principal = Principal(realm="admin", user_id=asha, tenant_id=None, role="superadmin")
    mine, _ = await _tenant()
    other, _ = await _tenant()
    typed = "Left the team; call 98765 43210 to hand over"
    async with untenanted_session() as session:
        await write_audit(
            session, action="admin.operator_revoked", actor=principal, summary={"reason": typed}
        )
    async with tenant_session(mine) as session:
        for actor, reason in (
            (principal, "They asked on the phone"),
            (principal, "platform_maintenance"),
            (None, "Not a person's words"),
        ):
            await write_audit(
                session,
                action="tenant.paused",
                actor=actor,
                tenant_id=mine,
                summary={"reason": reason},
            )

    ours = await http.get("/v1/ops/activity", params={"limit": 1}, headers=_as(asha))
    said = ours.json()["entries"][0]["reason"]
    assert said.startswith("Left the team") and "43210" not in said, "a caller's number is masked"
    page = await http.get(f"/v1/admin/tenants/{mine}/activity", headers=_as(asha))
    assert [
        entry["reason"] for entry in page.json()["entries"] if entry["action"] == "tenant.paused"
    ] == [None, None, "They asked on the phone"]

    count = text("SELECT count(*) FROM audit_reasons WHERE tenant_id IS NULL OR tenant_id = :t")
    async with tenant_session(other) as session:
        assert await session.scalar(count, {"t": mine}) == 0, "not a client's to read"
        held = await session.scalar(text("SELECT count(*) FROM audit_reasons"))
    assert held == 0
    async with untenanted_session() as session:
        assert await session.scalar(count, {"t": mine}) >= 2


async def test_a_clients_activity_shows_what_their_api_key_did(http: AsyncClient) -> None:
    """One such entry and the whole page answered "something went wrong at our end"."""
    admin_id = await _admin("Asha")
    tenant_id, _ = await _tenant()
    async with tenant_session(tenant_id) as session:
        await write_audit(
            session, action="contact.added", actor_type="api_key", tenant_id=tenant_id
        )
    path = f"/v1/admin/tenants/{tenant_id}/activity"
    whole = await http.get(path, headers=_as(admin_id))
    assert whole.status_code == 200, whole.text
    assert "api_key" in {e["actor_type"] for e in whole.json()["entries"]}
    theirs = await http.get(path, params={"actor_type": "user"}, headers=_as(admin_id))
    assert "contact.added" in {e["action"] for e in theirs.json()["entries"]}
    ours = await http.get(path, params={"actor_type": "admin"}, headers=_as(admin_id))
    assert "contact.added" not in {e["action"] for e in ours.json()["entries"]}


async def test_a_sign_in_names_who_signed_in_and_a_failed_one_names_nobody(
    http: AsyncClient,
) -> None:
    """The operator reads this list to see whether somebody else is using an account."""
    asha = await _admin("Asha")
    session_id = str(uuid7())
    for action, held in (("auth.login_succeeded", session_id), ("auth.login_failed", None)):
        await authn_audit(action=action, realm="admin", subject_id=asha, ip=None, object_id=held)

    answer = await http.get("/v1/ops/activity", params={"limit": 2}, headers=_as(asha))
    failed, signed_in = answer.json()["entries"]
    assert (signed_in["action"], signed_in["actor_label"]) == ("auth.login_succeeded", "Asha")
    assert (failed["action"], failed["actor_label"]) == ("auth.login_failed", None)
    assert failed["object_label"] == "Asha", "whose account it was tried on"
