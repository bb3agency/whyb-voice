"""`GET /v1/auth/client/session/status`: the public pages' signed-in question.

The marketing header asked `GET /session`, which answers a visitor with no session 401 —
correct for the console, and printed by every browser as a console error on every public
page load. This route answers the same question with 200 and a boolean, so being signed
out is not an error. These pin that every `auth` refusal folds into `signed_in: false`,
that a live session is `true`, that anything else still fails, and that the admin realm
has no such route.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from datetime import UTC, datetime
from pathlib import Path
from types import SimpleNamespace

import pytest
import pytest_asyncio
from apps.api.authn import service
from apps.api.authn.cookies import cookie_name
from apps.api.authn.sessions import issue_session, revoke_session
from apps.api.core.errors import ProblemError
from apps.api.core.ratelimit import resolve_rule
from apps.api.core.settings import get_settings
from apps.api.db.session import credential_session, tenant_session
from apps.api.main import app
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

PATH = "/v1/auth/client/session/status"
#: Plain HTTP, so the request carries the stripped cookie name (`cookies.read_token`).
API_ORIGIN = "http://api"
SIGNED_OUT = {"signed_in": False, "has_business": False}


@pytest_asyncio.fixture
async def subjects() -> AsyncIterator[list[uuid.UUID]]:
    """Subject ids this file owns, and their cleanup (`tests/authn_session_test.py`)."""
    owned: list[uuid.UUID] = []
    yield owned
    if owned:
        async with credential_session() as session:
            await session.execute(
                text("DELETE FROM auth_sessions WHERE subject_id = ANY(:ids)"), {"ids": owned}
            )


async def _issue(owned: list[uuid.UUID]) -> tuple[uuid.UUID, str]:
    subject_id = uuid.uuid4()
    owned.append(subject_id)
    async with credential_session() as session:
        issued = await issue_session(
            session, realm="client", subject_id=subject_id, mfa_verified_at=datetime.now(UTC)
        )
    return issued.session_id, issued.token


async def _status(token: str | None = None) -> tuple[int, object]:
    async with AsyncClient(transport=ASGITransport(app=app), base_url=API_ORIGIN) as http:
        if token is not None:
            http.cookies.set(cookie_name("client", secure=False), token)
        response = await http.get(PATH)
    return response.status_code, response.json()


@pytest.fixture
def subject_exists(monkeypatch: pytest.MonkeyPatch) -> None:
    """The person behind the session still exists; the account tables are not this file's."""

    async def found(realm: str, subject_id: uuid.UUID) -> object:
        return SimpleNamespace(subject_id=subject_id, email_verified_at=None)

    monkeypatch.setattr(service, "find_subject_for_session", found)


@pytest.mark.asyncio
async def test_a_visitor_with_no_cookie_is_signed_out_not_refused() -> None:
    assert await _status() == (200, SIGNED_OUT)


@pytest.mark.asyncio
async def test_an_unknown_token_is_signed_out_not_refused() -> None:
    assert await _status(uuid.uuid4().hex) == (200, SIGNED_OUT)


@pytest.mark.asyncio
async def test_a_live_session_is_signed_in(subjects: list[uuid.UUID], subject_exists: None) -> None:
    _, token = await _issue(subjects)
    assert await _status(token) == (200, {"signed_in": True, "has_business": False})


@pytest.mark.asyncio
async def test_a_person_with_a_business_is_told_apart_from_one_still_to_set_theirs_up(
    subjects: list[uuid.UUID], subject_exists: None
) -> None:
    from tests.api_security_test import _make_tenant

    tenant_id, _slug, bearer = await _make_tenant("owner")
    owner = uuid.UUID(bearer.rsplit(":", 1)[-1])
    subjects.append(owner)
    async with credential_session() as session:
        issued = await issue_session(
            session, realm="client", subject_id=owner, mfa_verified_at=datetime.now(UTC)
        )
    assert await _status(issued.token) == (200, {"signed_in": True, "has_business": True})
    # A closed business opens nothing, so its owner is sent to set one up.
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET status = 'churned' WHERE id = :t"), {"t": tenant_id}
        )
    assert await _status(issued.token) == (200, {"signed_in": True, "has_business": False})


@pytest.mark.asyncio
async def test_a_revoked_session_is_signed_out(
    subjects: list[uuid.UUID], subject_exists: None
) -> None:
    session_id, token = await _issue(subjects)
    async with credential_session() as session:
        await revoke_session(session, session_id=session_id, reason="signed_out")
    assert await _status(token) == (200, SIGNED_OUT)


@pytest.mark.asyncio
async def test_a_session_whose_account_went_away_is_signed_out(
    subjects: list[uuid.UUID],
) -> None:
    """No `subject_exists`: the session row is live and nobody is behind it."""
    _, token = await _issue(subjects)
    assert await _status(token) == (200, SIGNED_OUT)


@pytest.mark.asyncio
async def test_sign_in_switched_off_reads_as_signed_out(
    subjects: list[uuid.UUID], subject_exists: None, monkeypatch: pytest.MonkeyPatch
) -> None:
    _, token = await _issue(subjects)
    monkeypatch.setattr(get_settings(), "first_party_auth_enabled", False)
    assert await _status(token) == (200, SIGNED_OUT)


@pytest.mark.asyncio
async def test_a_failure_that_is_not_about_the_session_is_not_folded_in(
    subjects: list[uuid.UUID], monkeypatch: pytest.MonkeyPatch
) -> None:
    """A broken lookup is not evidence of being signed out; saying so would be false."""
    _, token = await _issue(subjects)

    async def unavailable(realm: str, subject_id: uuid.UUID) -> object:
        raise ProblemError(kind="dependency", code="dependency_down", title="Down", detail="Down")

    monkeypatch.setattr(service, "find_subject_for_session", unavailable)
    status, _ = await _status(token)
    assert status == 503


@pytest.mark.asyncio
async def test_the_admin_realm_has_no_status_route() -> None:
    async with AsyncClient(transport=ASGITransport(app=app), base_url=API_ORIGIN) as http:
        response = await http.get("/v1/auth/admin/session/status")
    assert response.status_code in {404, 405}


def test_opening_public_pages_does_not_spend_the_sign_in_allowance() -> None:
    status, sign_in = resolve_rule(PATH, "GET"), resolve_rule("/v1/auth/client/login", "POST")
    assert status is not None and status.profile == "public_read"
    assert sign_in is not None and sign_in.profile == "auth"
    assert "zone=client_api_by_net" in _edge_block(PATH)


def _edge_block(path: str) -> str:
    edge = (Path(__file__).parents[1] / "infra/nginx/whyb.conf.template").read_text("utf-8")
    return edge.split(f"location = {path} {{", 1)[1].split("}", 1)[0]


@pytest.mark.parametrize(
    ("path", "profile"),
    [
        ("/v1/auth/client/session", "client_api"),
        ("/v1/auth/client/accounts", "client_api"),
        ("/v1/auth/admin/session", "admin_api"),
        ("/v1/auth/client/sign-in-options", "public_read"),
    ],
)
def test_opening_console_pages_does_not_spend_the_sign_in_allowance(
    path: str, profile: str
) -> None:
    """Every console page asks these as it opens. At 20 a minute the tenth page opened was refused
    whole, and at the edge, which bursts to 5, the third tab opened in one breath."""
    rule = resolve_rule(path, "GET")
    assert rule is not None and rule.profile == profile
    zone = "admin_api" if profile == "admin_api" else "client_api"
    assert f"zone={zone}_by_net" in _edge_block(path)
