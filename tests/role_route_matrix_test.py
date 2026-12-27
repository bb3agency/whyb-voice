"""Every route of the api, asked by somebody whose role may not.

`rbac.assert_policy_registry_complete` reads what each route declares; this sends the request. The
routes come from the live table and the answer is worked out from `ROLE_PERMISSIONS`, so a route
mounted tomorrow is in here, and one whose handler, body or path answers before its permission does
shows as a status that is no refusal.
"""

from __future__ import annotations

import re
import uuid
from collections.abc import Iterator

import pytest
from apps.api.core import ratelimit
from apps.api.core.rbac import (
    PUBLIC_PREFIXES,
    ROLE_PERMISSIONS,
    iter_api_routes,
    route_enforcement,
    route_realms,
)
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.main import app
from httpx import AsyncClient
from sqlalchemy import text
from tests.api_keys_test import make_key
from tests.lead_dial_routes_test import _dialable_tenant
from tests.realm_boundary_test import _client, _make_admin, _make_member, _make_org

_PARAM = re.compile(r"\{[^}]+\}")
_NO_PERMISSION = "You do not have permission to do this."
_OWNER_KEEPS_KNOWLEDGE = "Only the account owner can change what the agent knows."


def _asked() -> Iterator[tuple[str, str, str, frozenset[str]]]:
    """(method, template, realm, permissions) of every route that needs a sign-in."""
    for route in iter_api_routes(app):
        if route.path.startswith(PUBLIC_PREFIXES):
            continue
        permissions, _ = route_enforcement(route)
        (realm,) = route_realms(route)
        for method in sorted(route.methods):
            yield method, route.path, realm, permissions


async def _answer(
    http: AsyncClient, headers: dict[str, str], method: str, template: str
) -> tuple[int, str, str]:
    path = _PARAM.sub(lambda _: str(uuid.uuid4()), template)
    body = None if method == "GET" else {}
    response = await http.request(method, path, headers=headers, json=body)
    try:
        said = response.json()
    except ValueError:
        said = None
    said = said if isinstance(said, dict) else {}
    code = str(said.get("type", "")).rsplit("/", 1)[-1]
    return response.status_code, code, str(said.get("detail", ""))


@pytest.fixture(autouse=True)
def _no_limit(monkeypatch: pytest.MonkeyPatch) -> None:
    """More requests than one person may send in a minute; the limits have their own tests."""

    async def allowed(*_: object, **__: object) -> ratelimit.Decision:
        return ratelimit.Decision(allowed=True, retry_after_s=0)

    monkeypatch.setattr("apps.api.core.auth.consume", allowed)
    monkeypatch.setattr("apps.api.core.middleware.consume", allowed)


@pytest.mark.parametrize("role", ["staff", "operator"])
async def test_a_role_without_the_permission_is_refused_on_every_route(role: str) -> None:
    if role == "staff":
        org = await _make_org()
        _, token = await _make_member(uuid.UUID(str(org["id"])), role)
    else:
        _, token = await _make_admin(role)
    held = ROLE_PERMISSIONS[role]
    theirs = {"admin"} if role == "operator" else {"any", "client"}
    routes = [r for r in _asked() if r[2] in theirs and not r[3] <= held]
    assert len(routes) >= 100, "route discovery is broken"

    opened = []
    async with _client() as http:
        for method, template, _realm, _permissions in routes:
            status, code, detail = await _answer(
                http, {"Authorization": f"Bearer {token}"}, method, template
            )
            refused = detail == _NO_PERMISSION or detail.startswith(_OWNER_KEEPS_KNOWLEDGE)
            if (status, code) != (403, "forbidden") or not refused:
                opened.append(f"{method} {template} -> {status} {code}")
    assert not opened, "\n".join(opened)


async def test_somebody_taken_off_is_refused_on_every_route() -> None:
    """A removed member of a business and a revoked operator, both still holding their sign-in."""
    org = await _make_org()
    tenant_id = uuid.UUID(str(org["id"]))
    member_id, member = await _make_member(tenant_id, "owner")
    async with tenant_session(tenant_id) as session:
        await session.execute(text("DELETE FROM memberships WHERE user_id = :u"), {"u": member_id})
    operator_id, operator = await _make_admin("superadmin")
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE admin_users SET deactivated_at = now() WHERE id = :u"),
            {"u": operator_id},
        )

    opened = []
    async with _client() as http:
        for method, template, realm, _permissions in _asked():
            headers = {"Authorization": f"Bearer {operator if realm == 'admin' else member}"}
            if realm != "admin":
                headers["X-Org-Slug"] = str(org["slug"])
            status, code, _detail = await _answer(http, headers, method, template)
            if status != (401 if realm == "api_key" else 403):
                opened.append(f"{method} {template} -> {status} {code}")
    assert not opened, "\n".join(opened)


async def test_an_api_key_opens_what_it_carries_and_nothing_of_the_console() -> None:
    _tenant, _agent, slug, headers = await _dialable_tenant()
    key = {"Authorization": f"Bearer {await make_key(headers, slug, scopes=['org:read'])}"}

    opened = []
    async with _client() as http:
        for method, template, realm, permissions in _asked():
            status, code, _detail = await _answer(http, key, method, template)
            if realm != "api_key":
                expected = (401, "unauthorized")
            elif permissions <= {"org:read"}:
                continue
            else:
                expected = (403, "scope_missing")
            if (status, code) != expected:
                opened.append(f"{method} {template} -> {status} {code}")
    assert not opened, "\n".join(opened)
