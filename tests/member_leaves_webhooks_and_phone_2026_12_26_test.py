"""Somebody leaves the team: what we send to programs they set up stops until an owner says
otherwise, and whoever removes them is told their phone still takes the business's calls."""

from __future__ import annotations

import uuid
from typing import Any
from uuid import UUID

import pytest
from apps.api.api_keys.service import revoke_key
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.integrations import breaker, service
from apps.workers.outbound_webhooks import deliver_outbound_webhook
from sqlalchemy import text
from tests.api_security_test import _make_tenant
from tests.members_test import _colleague
from tests.tenant_closure_test import _admin, _audit_actions, _client
from tests.webhook_breaker_test import _delivery, _endpoint, _pause

pytestmark = [pytest.mark.rls]


async def _headers(tenant_id: UUID, token: str) -> dict[str, str]:
    async with tenant_session(tenant_id) as session:
        slug = (await session.execute(text("SELECT slug FROM organizations"))).scalar_one()
    return {"Authorization": f"Bearer {token}", "X-Org-Slug": str(slug)}


async def _made_by_program_of(tenant_id: UUID, user_id: UUID) -> tuple[UUID, UUID]:
    """A key of theirs, and the endpoint their program added with it: (key, endpoint)."""
    key_id, endpoint_id = uuid7(), await _endpoint(tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO api_keys (id, tenant_id, created_by, name, display_prefix, "
                "secret_sha256, scopes, api_version, expires_at) VALUES (:id, :t, :u, 'CRM', "
                "'cvk_test_x', :digest, ARRAY['org:manage'], '2026-12-01', "
                "now() + interval '90 days')"
            ),
            {"id": key_id, "t": tenant_id, "u": user_id, "digest": uuid.uuid4().hex * 2},
        )
        await session.execute(
            text("UPDATE outbound_webhooks SET managed_by_key_id = :k WHERE id = :e"),
            {"k": key_id, "e": endpoint_id},
        )
    return key_id, endpoint_id


async def _send(tenant_id: UUID, endpoint_id: UUID) -> str:
    return await deliver_outbound_webhook(
        {"job_try": 1, "job_id": f"{service.OUTBOUND_WEBHOOK_JOB}:{uuid7()}"},
        {
            "tenant_id": str(tenant_id),
            "endpoint_id": str(endpoint_id),
            "event": "lead.created",
            "data": {"lead_id": str(uuid7())},
            "delivery_id": str(uuid7()),
        },
    )


async def test_a_departed_persons_program_is_sent_nothing_until_an_owner_resumes_it(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    posted: list[str] = []

    async def fake_deliver(**kwargs: Any) -> service.DeliveryResult:
        posted.append(kwargs["envelope"]["id"])
        return service.DeliveryResult(delivered=True, status_code=200)

    monkeypatch.setattr(service, "deliver", fake_deliver)
    tenant_id, _, _ = await _make_tenant()
    _owner, token = await _colleague(tenant_id, role="owner")
    owner = await _headers(tenant_id, token)
    leaver, leavers_token = await _colleague(tenant_id, role="owner")
    stayer, _ = await _colleague(tenant_id, role="owner")
    _key, theirs = await _made_by_program_of(tenant_id, leaver)
    # Its key was revoked by hand before the person was removed: the usual order.
    old_key, theirs_too = await _made_by_program_of(tenant_id, leaver)
    async with tenant_session(tenant_id) as session:
        await revoke_key(session, key_id=old_key, revoked_by=None)
    _other, colleagues = await _made_by_program_of(tenant_id, stayer)
    waiting = await _delivery(tenant_id, theirs, status="retrying", hours_ago=1)

    async with _client() as http:
        removed = await http.delete(f"/v1/members/{leaver}", headers=owner)
        assert removed.status_code == 200, removed.text
        assert removed.json()["webhooks_stopped"] == 2
        again = await http.delete(f"/v1/members/{leaver}", headers=owner)
        assert again.status_code == 404

        shown = {
            one["id"]: one
            for one in (await http.get("/v1/integrations/endpoints", headers=owner)).json()
        }
        assert shown[str(theirs)]["pause_reason"] == "key_maker_left"
        assert shown[str(theirs)]["paused_at"] is not None
        assert shown[str(theirs_too)]["pause_reason"] == "key_maker_left"
        assert shown[str(colleagues)]["pause_reason"] is None
        assert shown[str(colleagues)]["paused_at"] is None

        assert await _send(tenant_id, theirs) == "held"
        assert await _send(tenant_id, colleagues) == "delivered 200"
        assert len(posted) == 1
        log = (await http.get("/v1/integrations/deliveries", headers=owner)).json()
        [kept] = [row for row in log if row["status"] == breaker.HELD]
        assert "left your team" in kept["why"]
        assert "three days" not in kept["why"]

        # Only an owner of the account can start it again: not the person who left.
        resume = f"/v1/integrations/endpoints/{theirs}/resume"
        gone = {**owner, "Authorization": f"Bearer {leavers_token}"}
        assert (await http.post(resume, headers=gone)).status_code == 403
        _staff, staff_token = await _colleague(tenant_id)
        staff = {**owner, "Authorization": f"Bearer {staff_token}"}
        assert (await http.post(resume, headers=staff)).status_code == 403
        assert (await http.post(resume, headers=owner)).json()["resumed"] is True
        assert (await http.post(resume, headers=owner)).json()["resumed"] is False
        [resumed] = [
            one
            for one in (await http.get("/v1/integrations/endpoints", headers=owner)).json()
            if one["id"] == str(theirs)
        ]
    assert (resumed["paused_at"], resumed["pause_reason"]) == (None, None)
    assert await _send(tenant_id, theirs) == "delivered 200"
    assert str(waiting) not in posted
    assert (await _audit_actions(tenant_id)).count(breaker.ENDPOINT_PAUSED) == 2


async def test_one_the_breaker_had_paused_already_keeps_what_failed() -> None:
    tenant_id, _, _ = await _make_tenant()
    _owner, token = await _colleague(tenant_id, role="owner")
    owner = await _headers(tenant_id, token)
    leaver, _ = await _colleague(tenant_id, role="owner")
    _key, theirs = await _made_by_program_of(tenant_id, leaver)
    await _delivery(tenant_id, theirs, status="failed", hours_ago=80)
    await _delivery(tenant_id, theirs, status="failed", hours_ago=20, last_hours_ago=1)
    assert len(await _pause(tenant_id)) == 1
    async with _client() as http:
        await http.delete(f"/v1/members/{leaver}", headers=owner)
        [shown] = [
            one
            for one in (await http.get("/v1/integrations/endpoints", headers=owner)).json()
            if one["id"] == str(theirs)
        ]
        assert shown["pause_reason"] == "key_maker_left" and shown["failing_since"] is not None
        resumed = await http.post(f"/v1/integrations/endpoints/{theirs}/resume", headers=owner)
    assert resumed.json()["replayed"] == 2


async def test_removing_somebody_who_takes_calls_says_so_and_leaves_their_phone_on() -> None:
    tenant_id, _, _ = await _make_tenant()
    _owner, token = await _colleague(tenant_id, role="owner")
    owner = await _headers(tenant_id, token)
    leaver, _ = await _colleague(tenant_id, name="Ravi")
    other, _ = await _colleague(tenant_id, name="Priya")
    phone = f"+9198{uuid.uuid4().int % 10**8:08d}"
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE users SET phone = :p WHERE id = :u"), {"p": phone, "u": leaver}
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO business_contacts (id, tenant_id, position, label, phone_e164) "
                "VALUES (:id, :t, 0, 'Front desk', :p)"
            ),
            {"id": uuid7(), "t": tenant_id, "p": phone},
        )
    async with _client() as http:
        listed = await http.get("/v1/team/members", headers=owner)
        team = {one["id"]: one["takes_calls_as"] for one in listed.json()}
        assert team[str(leaver)] == "Front desk" and team[str(other)] is None
        assert phone not in listed.text
        removed = await http.delete(f"/v1/members/{leaver}", headers=owner)
        assert removed.json()["takes_calls_as"] == "Front desk"
        # The operator's removal answers the same, and says nothing of somebody not on the list.
        done = await http.delete(
            f"/v1/admin/tenants/{tenant_id}/members/{other}",
            headers={
                "Authorization": f"Bearer {await _admin()}",
                "X-Confirm-Action": f"remove_member_access:{tenant_id}:{other}",
            },
        )
    assert done.json()["takes_calls_as"] is None and done.json()["webhooks_stopped"] == 0
    async with tenant_session(tenant_id) as session:
        still = await session.execute(text("SELECT count(*) FROM business_contacts"))
        assert still.scalar_one() == 1
