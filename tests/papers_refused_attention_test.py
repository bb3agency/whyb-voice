"""Business papers we turned down are on the owner's Needs attention, bell and Pip until new
ones are sent, and on nobody else's: only an owner may send them."""

from __future__ import annotations

from uuid import UUID

import httpx
from apps.api.compliance import kyc
from apps.api.copilot import console_reads
from apps.api.copilot.tools import ToolContext
from apps.api.db.session import tenant_session
from apps.api.main import app
from tests.api_security_test import _make_tenant

KIND = "papers_refused"


async def _record(tenant_id: UUID, status: str, reason: str | None = None) -> None:
    async with tenant_session(tenant_id) as session:
        await kyc.record_kyc(session, tenant_id=tenant_id, status=status, rejection_reason=reason)


async def _seen(token: str) -> tuple[int, list[str]]:
    """How many the menu counts, and the hrefs on the bell."""
    headers = {"Authorization": f"Bearer {token}"}
    transport = httpx.ASGITransport(app=app)
    async with httpx.AsyncClient(transport=transport, base_url="http://api") as http:
        queue = await http.get("/v1/attention", headers=headers)
        bell = await http.get("/v1/notifications", headers=headers)
    assert queue.status_code == 200 and bell.status_code == 200, (queue.text, bell.text)
    return (
        queue.json()["counts"].get(KIND, 0),
        [i["href"] for i in bell.json()["items"] if i["kind"] == KIND],
    )


async def _pip(tenant_id: UUID, role: str) -> str:
    async with tenant_session(tenant_id) as session:
        return await console_reads._needs_attention(
            session, ToolContext(tenant_id=tenant_id, role=role), {}
        )


async def test_an_owner_is_told_until_new_papers_are_sent() -> None:
    tenant_id, _slug, token = await _make_tenant()
    assert await _seen(token) == (0, [])
    await _record(tenant_id, "rejected", "The PAN photo is blurred.")
    assert await _seen(token) == (1, ["/verify-business"])
    assert "Your business papers were not accepted" in await _pip(tenant_id, "owner")

    async with tenant_session(tenant_id) as session:
        await kyc.submit_for_manual_review(
            session, tenant_id=tenant_id, owner_id_type="pan", owner_id_masked="XXXXX1234X"
        )
    assert await _seen(token) == (0, [])
    assert "business papers" not in await _pip(tenant_id, "owner")


async def test_staff_are_not_given_what_only_an_owner_can_do() -> None:
    tenant_id, _slug, token = await _make_tenant(role="staff")
    await _record(tenant_id, "rejected", "The PAN photo is blurred.")
    assert await _seen(token) == (0, [])
    assert "business papers" not in await _pip(tenant_id, "staff")


async def test_it_is_this_accounts_alone() -> None:
    refused, _slug, _token = await _make_tenant()
    _other, _other_slug, other_token = await _make_tenant()
    await _record(refused, "rejected", "The PAN photo is blurred.")
    assert await _seen(other_token) == (0, [])
