"""Signing in again in one browser, and the email a changed password owes its owner.

- A sign-in ends the session the browser presented with it (ASVS 5.0 7.2.4: "generates a new
  session token on user authentication, including reauthentication, and terminates the current
  session token", github.com/OWASP/ASVS 5.0/en/0x16-V7-Session-Management.md, read 27 Dec 2026).
  Other devices keep theirs.
- A password that was reset or changed is told to the address it belongs to (OWASP Forgot
  Password Cheat Sheet, "Send the user an email informing them that their password has been
  reset", read the same day).
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from typing import Any

import pytest
import pytest_asyncio
from apps.api.authn import tokens
from apps.api.authn.cookies import cookie_name
from apps.api.authn.credentials import set_password
from apps.api.authn.sessions import issue_session, session_still_live
from apps.api.authn.throttle import KEY_PREFIX
from apps.api.core.redis import get_redis
from apps.api.db.session import credential_session, untenanted_session
from apps.api.main import app
from apps.workers import auth_email
from httpx import ASGITransport, AsyncClient
from sqlalchemy import text

REALMS = ("client", "admin")
PASSWORD = "vijayawada-front-desk-ledger"
NEW_PASSWORD = "guntur-chilli-yard-kettle"


def _client() -> AsyncClient:
    peer = f"2001:db8:{uuid.uuid4().hex[:4]}:{uuid.uuid4().hex[:4]}::1"
    return AsyncClient(
        transport=ASGITransport(app=app, client=(peer, 12345)),
        base_url="https://api.whybvoice.com",
    )


@pytest_asyncio.fixture
async def people() -> AsyncIterator[dict[str, tuple[uuid.UUID, str]]]:
    made = {
        realm: (uuid.uuid4(), f"again-{uuid.uuid4().hex[:10]}@whyb-test.example")
        for realm in REALMS
    }
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, email, name, role, created_at, updated_at) "
                "VALUES (:id, :email, 'Again Probe', 'operator', now(), now())"
            ),
            {"id": made["admin"][0], "email": made["admin"][1]},
        )
        await session.execute(
            text(
                "INSERT INTO users (id, email, name, email_verified_at, created_at, updated_at) "
                "VALUES (:id, :email, 'Again Probe', now(), now(), now())"
            ),
            {"id": made["client"][0], "email": made["client"][1]},
        )
    async with credential_session() as session:
        for realm, (subject_id, _email) in made.items():
            await set_password(session, realm=realm, subject_id=subject_id, password=PASSWORD)
    try:
        yield made
    finally:
        ids = [subject_id for subject_id, _ in made.values()]
        async with credential_session() as session:
            for table in (
                "auth_email_tokens",
                "auth_otp_challenges",
                "auth_sessions",
                "auth_credentials",
            ):
                await session.execute(
                    text(f"DELETE FROM {table} WHERE subject_id = ANY(:s)"), {"s": ids}
                )
        async with untenanted_session() as session:
            await session.execute(
                text("DELETE FROM outbox_messages WHERE payload->>'to' = ANY(:to)"),
                {"to": [email for _, email in made.values()]},
            )
            await session.execute(text("DELETE FROM admin_users WHERE id = ANY(:s)"), {"s": ids})
            await session.execute(text("DELETE FROM users WHERE id = ANY(:s)"), {"s": ids})
        redis = get_redis()
        for subject_id in ids:
            async for key in redis.scan_iter(f"{KEY_PREFIX}:*:{subject_id}*"):
                await redis.delete(key)


async def _session(realm: str, subject_id: uuid.UUID) -> str:
    async with credential_session() as session:
        return (await issue_session(session, realm=realm, subject_id=subject_id)).token


async def _live(realm: str, token: str) -> bool:
    return await session_still_live(token=token, realm=realm) is not None


async def _queued(email: str, kind: str) -> list[dict[str, Any]]:
    async with untenanted_session() as session:
        rows = await session.execute(
            text(
                "SELECT payload FROM outbox_messages "
                "WHERE payload->>'to' = :to AND payload->>'kind' = :kind"
            ),
            {"to": email, "kind": kind},
        )
        return [dict(row) for row in rows.scalars()]


@pytest.mark.parametrize("realm", REALMS)
async def test_signing_in_ends_the_session_this_browser_held_and_no_other(
    realm: str, people: dict[str, tuple[uuid.UUID, str]]
) -> None:
    subject_id, email = people[realm]
    here, elsewhere = await _session(realm, subject_id), await _session(realm, subject_id)
    name = cookie_name(realm, secure=True)
    async with _client() as http:
        answer = await http.post(
            f"/v1/auth/{realm}/login",
            json={"email": email, "password": PASSWORD},
            headers={"cookie": f"{name}={here}"},
        )
    assert answer.status_code == 200, answer.text
    assert await _live(realm, answer.cookies[name])
    assert not await _live(realm, here)
    assert await _live(realm, elsewhere)


async def test_a_sign_in_that_failed_ends_nothing(
    people: dict[str, tuple[uuid.UUID, str]],
) -> None:
    subject_id, email = people["client"]
    here = await _session("client", subject_id)
    async with _client() as http:
        answer = await http.post(
            "/v1/auth/client/login",
            json={"email": email, "password": "not-the-password-at-all"},
            headers={"cookie": f"{cookie_name('client', secure=True)}={here}"},
        )
    assert answer.status_code == 401
    assert await _live("client", here)


@pytest.mark.parametrize("realm", REALMS)
async def test_a_password_reset_is_told_to_the_address(
    realm: str, people: dict[str, tuple[uuid.UUID, str]]
) -> None:
    subject_id, email = people[realm]
    async with credential_session() as session:
        issued = await tokens.issue_token(
            session, purpose="password_reset", realm=realm, subject_id=subject_id
        )
    async with _client() as http:
        refused = await http.post(
            f"/v1/auth/{realm}/password/reset/confirm",
            json={"token": issued.token, "password": "password1"},
        )
        assert refused.status_code == 422, refused.text
        assert await _queued(email, "password_changed") == []
        done = await http.post(
            f"/v1/auth/{realm}/password/reset/confirm",
            json={"token": issued.token, "password": NEW_PASSWORD},
        )
    assert done.status_code == 204, done.text
    (mail,) = await _queued(email, "password_changed")
    assert mail["realm"] == realm


async def test_a_password_changed_while_signed_in_is_told_too(
    people: dict[str, tuple[uuid.UUID, str]], monkeypatch: pytest.MonkeyPatch
) -> None:
    subject_id, email = people["client"]
    here = await _session("client", subject_id)
    async with _client() as http:
        done = await http.post(
            "/v1/auth/client/password/change",
            json={"current_password": PASSWORD, "new_password": NEW_PASSWORD},
            headers={"cookie": f"{cookie_name('client', secure=True)}={here}"},
        )
    assert done.status_code == 200, done.text
    (mail,) = await _queued(email, "password_changed")

    sent: list[dict[str, Any]] = []

    class _Transport:
        def send(self, **mail: Any) -> bool:
            sent.append(mail)
            return True

    monkeypatch.setattr(auth_email, "get_transport", lambda _purpose: _Transport())
    assert await auth_email.deliver_auth_email({}, mail) == "sent"
    (said,) = sent
    assert said["to"] == email
    assert "https://app.whybvoice.com/auth/forgot-password" in said["body"]
    assert NEW_PASSWORD not in said["body"]


async def test_a_mail_that_should_carry_a_code_is_still_refused_without_one() -> None:
    with pytest.raises(ValueError, match="not deliverable"):
        await auth_email.deliver_auth_email(
            {}, {"kind": "otp_signup", "realm": "client", "to": "a@whyb-test.example"}
        )
