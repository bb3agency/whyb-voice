"""An erased account's owner has nobody left to press Disconnect: the erasure asks Google, the
CRMs and Meta to end our access, once the deletion is committed."""

from __future__ import annotations

import uuid
from urllib.parse import parse_qs
from uuid import UUID

import httpx
import pytest
from apps.api.actions import grants
from apps.api.actions import routes as action_routes
from apps.api.actions.credentials import create_credential
from apps.api.compliance import tenant_erasure
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session
from apps.api.whatsapp import graph
from apps.workers import account_closure
from apps.workers.account_closure import sweep_due_erasures
from apps.workers.fleet_walk import WalkCursor
from apps.workers.retention import execute_tenant_erasure
from sqlalchemy import text
from tests.caller_message_support import connect_whatsapp
from tests.conftest import create_org_with_receptionist


class Vendors:
    """Google and Meta, and whether the account's sign-ins were already gone when asked."""

    def __init__(self, tenant_id: UUID, *, status: int = 200) -> None:
        self.tenant_id, self.status = tenant_id, status
        self.asked: list[tuple[str, str, str]] = []
        self.sign_ins_left: set[int] = set()

    async def __call__(self, request: httpx.Request) -> httpx.Response:
        async with tenant_session(self.tenant_id) as session:
            left = await session.scalar(text("SELECT count(*) FROM integration_credentials"))
        self.sign_ins_left.add(int(left or 0))
        token = parse_qs(request.content.decode()).get("token", [""])[0]
        self.asked.append(
            (
                request.method,
                f"{request.url.host}{request.url.path}",
                token or request.headers.get("Authorization", ""),
            )
        )
        return httpx.Response(self.status, json={"success": True})


async def _connected(*, erased: bool = False) -> UUID:
    created = await create_org_with_receptionist(
        name="Access back",
        slug=f"access-back-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email="owner@example.com",
        created_by=None,
    )
    tenant_id = UUID(str(created["id"]))
    async with tenant_session(tenant_id) as session:
        for kind, secret in (("google_calendar", "goog-refresh"), ("razorpay", "rzp-secret")):
            await create_credential(
                session, tenant_id=tenant_id, kind=kind, label=kind, secret=secret
            )
        await session.execute(
            text(
                "UPDATE organizations SET status = 'churned', closed_at = now(), "
                "deleted_at = CASE WHEN :erased THEN now() END WHERE id = :t"
            ),
            {"t": tenant_id, "erased": erased},
        )
    return tenant_id


def _wire(monkeypatch: pytest.MonkeyPatch, vendors: Vendors) -> None:
    settings = get_settings()
    monkeypatch.setattr(settings, "google_oauth_client_id", "google-id")
    monkeypatch.setattr(settings, "google_oauth_client_secret", "google-secret")
    monkeypatch.setattr(
        settings,
        "google_oauth_redirect_uri",
        "https://app.whybvoice.com/oauth/callback/google",
    )

    def client(**_: object) -> httpx.AsyncClient:
        return httpx.AsyncClient(transport=httpx.MockTransport(vendors))

    monkeypatch.setattr(action_routes, "egress_client", client)
    monkeypatch.setattr(graph, "egress_client", client)


async def _erase(tenant_id: UUID) -> str:
    async with tenant_session(tenant_id) as session:
        record = await tenant_erasure.request_tenant_erasure(
            session, tenant_id=tenant_id, reason="Client asked us to stop"
        )
    return await execute_tenant_erasure(
        {}, {"tenant_id": str(tenant_id), "request_id": str(record.id)}
    )


@pytest.mark.parametrize("status", [200, 500])
async def test_erasing_an_account_ends_our_access_at_each_vendor(
    monkeypatch: pytest.MonkeyPatch, status: int
) -> None:
    tenant_id = await _connected()
    await connect_whatsapp(tenant_id)
    vendors = Vendors(tenant_id, status=status)
    _wire(monkeypatch, vendors)

    assert (await _erase(tenant_id)).startswith("tenant erased")

    google, meta = sorted(vendors.asked, key=lambda asked: asked[1], reverse=True)
    assert google == ("POST", "oauth2.googleapis.com/revoke", "goog-refresh")
    assert meta[0] == "DELETE" and meta[1].endswith("/subscribed_apps")
    assert meta[2] == f"Bearer EAA-{tenant_id}"
    assert vendors.sign_ins_left == {0}, "asked only once the deletion was committed"


async def test_a_sign_in_nothing_can_open_does_not_stop_the_erasure(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _connected()
    await connect_whatsapp(tenant_id)
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE integration_credentials SET ciphertext = :junk"), {"junk": b"x" * 32}
        )
    vendors = Vendors(tenant_id)
    _wire(monkeypatch, vendors)

    assert (await _erase(tenant_id)).startswith("tenant erased")
    assert vendors.asked == []


async def test_the_sweep_ends_the_access_an_older_erasure_left(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _connected(erased=True)
    vendors = Vendors(tenant_id)
    _wire(monkeypatch, vendors)
    await WalkCursor(account_closure.ERASED_WALK).reached_key(str(UUID(int=tenant_id.int - 1)))

    await sweep_due_erasures({})

    assert ("POST", "oauth2.googleapis.com/revoke", "goog-refresh") in vendors.asked


async def test_a_sign_in_deleted_while_it_is_read_is_left_out(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    tenant_id = await _connected()

    async def gone(*_: object, **__: object) -> None:
        return None

    monkeypatch.setattr(grants.creds, "resolve_credential", gone)
    async with tenant_session(tenant_id) as session:
        held = await grants.held_grants(session, tenant_id=tenant_id)
    assert held == grants.Grants()


def test_the_tokens_are_never_shown() -> None:
    shown = repr(grants.Grants(whatsapp=((str(uuid.uuid4()), "EAA-secret"),)))
    assert "EAA" not in shown
