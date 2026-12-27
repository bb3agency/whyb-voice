"""A person moves their own login to another email address (`authn/email_change.py`).

The walk is OWASP's "Changing A User's Registered Email Address" (Authentication Cheat Sheet,
github.com/OWASP/CheatSheetSeries, read 27 Dec 2026) with the one difference its module docstring
argues: the old address is told, and does not have to confirm.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
import pytest_asyncio
from apps.api.authn import service, tokens
from apps.api.authn.credentials import set_password
from apps.api.authn.google import _identity_subject, _link
from apps.api.authn.service import EMAIL_CHANGE_HOLD, EMAIL_CHANGED_AUDIT
from apps.api.authn.sessions import session_still_live, verify_session
from apps.api.authn.throttle import KEY_PREFIX
from apps.api.compliance.audit import write_audit
from apps.api.core.redis import get_redis
from apps.api.db.session import credential_session, untenanted_session
from apps.workers import auth_email
from httpx import AsyncClient, Response
from sqlalchemy import text
from tests.authn_sign_in_again_test import NEW_PASSWORD, PASSWORD, _client, _queued, _session

ASK = "/v1/auth/client/email/change"
CONFIRM = "/v1/auth/client/email/confirm"


@dataclass
class Person:
    user_id: uuid.UUID
    email: str
    new: str


async def _person(*, password: bool = True) -> Person:
    tag = uuid.uuid4().hex[:10]
    made = Person(uuid.uuid4(), f"old-{tag}@whyb-test.example", f"new-{tag}@whyb-test.example")
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO users (id, email, name, email_verified_at, created_at, updated_at) "
                "VALUES (:id, :email, 'Lakshmi', now(), now(), now())"
            ),
            {"id": made.user_id, "email": made.email},
        )
    if password:
        async with credential_session() as session:
            await set_password(session, realm="client", subject_id=made.user_id, password=PASSWORD)
    return made


@pytest_asyncio.fixture
async def me() -> AsyncIterator[Person]:
    made = await _person()
    yield made
    redis = get_redis()
    async for key in redis.scan_iter(f"{KEY_PREFIX}:*:{made.user_id}*"):
        await redis.delete(key)


def _cookie(token: str) -> dict[str, str]:
    from apps.api.authn.cookies import cookie_name

    return {"cookie": f"{cookie_name('client', secure=True)}={token}"}


async def _ask(http: AsyncClient, token: str, *, email: str, password: str = PASSWORD) -> Response:
    return await http.post(
        ASK, json={"email": email, "current_password": password}, headers=_cookie(token)
    )


async def _confirm(http: AsyncClient, token: str, *, email: str, code: str) -> Response:
    return await http.post(CONFIRM, json={"email": email, "code": code}, headers=_cookie(token))


async def _address(user_id: uuid.UUID) -> str:
    async with untenanted_session() as session:
        return str(
            await session.scalar(text("SELECT email FROM users WHERE id = :i"), {"i": user_id})
        )


def _code_of(answer: Response) -> str:
    return str(answer.json()["type"]).rsplit("/", 1)[-1]


async def test_a_login_moves_to_the_address_that_answered_with_its_code(me: Person) -> None:
    here, phone = await _session("client", me.user_id), await _session("client", me.user_id)
    google = f"google-{uuid.uuid4().hex}"
    await _link(me.user_id, google, datetime.now(UTC))
    async with credential_session() as session:
        mailed_before = await tokens.issue_token(
            session, purpose="password_reset", realm="client", subject_id=me.user_id
        )
    async with _client() as http:
        asked = await _ask(http, here, email=me.new)
        assert asked.status_code == 202, asked.text
        # Nothing has moved yet, and the old address already knows.
        assert await _address(me.user_id) == me.email
        assert len(await _queued(me.email, "email_change_asked")) == 1
        (mail,) = await _queued(me.new, "otp_email_change")

        wrong = "111111" if mail["secret"] != "111111" else "222222"
        assert _code_of(await _confirm(http, here, email=me.new, code=wrong)) == "invalid_code"
        # The code proves the one address it was sent to.
        other = await _confirm(http, here, email=f"x{me.new}", code=mail["secret"])
        assert _code_of(other) == "invalid_code"

        done = await _confirm(http, here, email=me.new, code=mail["secret"])
        assert done.status_code == 200, done.text
        assert done.json() == {"revoked": 1, "google_unlinked": True}
        fresh = next(iter(done.cookies.values()))
        assert await session_still_live(token=fresh, realm="client") is not None
        assert await session_still_live(token=phone, realm="client") is None
        assert await _address(me.user_id) == me.new
        assert len(await _queued(me.email, "email_changed")) == 1
        # What the holder of the old mailbox could still have used.
        assert await _identity_subject(google) is None
        reset = await http.post(
            "/v1/auth/client/password/reset/confirm",
            json={"token": mailed_before.token, "password": NEW_PASSWORD},
        )
        assert _code_of(reset) == "invalid_reset_token"

        before = await http.post(
            "/v1/auth/client/login", json={"email": me.email, "password": PASSWORD}
        )
        now = await http.post("/v1/auth/client/login", json={"email": me.new, "password": PASSWORD})
    assert (before.status_code, now.status_code) == (401, 200)


async def test_the_password_is_asked_first_and_the_same_address_refused(me: Person) -> None:
    here = await _session("client", me.user_id)
    async with _client() as http:
        wrong = await _ask(http, here, email=me.new, password="not-the-password-at-all")
        same = await _ask(http, here, email=me.email.upper())
        nobody = await http.post(ASK, json={"email": me.new, "current_password": PASSWORD})
    assert _code_of(wrong) == "invalid_current_password"
    assert _code_of(same) == "email_unchanged"
    assert nobody.status_code == 401
    assert await _queued(me.new, "otp_email_change") == []
    assert await _queued(me.email, "email_change_asked") == []


async def test_a_login_made_with_google_is_told_to_choose_a_password_first() -> None:
    me = await _person(password=False)
    here = await _session("client", me.user_id)
    async with _client() as http:
        moved = await _ask(http, here, email=me.new)
        changed = await http.post(
            "/v1/auth/client/password/change",
            json={"current_password": PASSWORD, "new_password": NEW_PASSWORD},
            headers=_cookie(here),
        )
    assert _code_of(moved) == _code_of(changed) == "password_not_set"


async def test_an_address_with_a_login_is_told_by_email_and_the_caller_is_not(me: Person) -> None:
    taken = await _person()
    here = await _session("client", me.user_id)
    async with _client() as http:
        asked = await _ask(http, here, email=taken.email)
        guess = await _confirm(http, here, email=taken.email, code="123456")
    assert (asked.status_code, asked.text) == (202, "")
    assert _code_of(guess) == "invalid_code"
    assert await _queued(taken.email, "otp_email_change") == []
    assert len(await _queued(taken.email, "email_change_taken")) == 1


async def test_a_login_made_while_the_code_was_on_its_way_keeps_its_address(me: Person) -> None:
    here = await _session("client", me.user_id)
    async with _client() as http:
        assert (await _ask(http, here, email=me.new)).status_code == 202
        (mail,) = await _queued(me.new, "otp_email_change")
        async with untenanted_session() as session:
            await session.execute(
                text(
                    "INSERT INTO users (id, email, created_at, updated_at) "
                    "VALUES (:id, :email, now(), now())"
                ),
                {"id": uuid.uuid4(), "email": me.new.upper()},
            )
        late = await _confirm(http, here, email=me.new, code=mail["secret"])
    assert (late.status_code, _code_of(late)) == (409, "email_taken")
    # All of it or none of it: the login, its session and its mail are as they were.
    assert await _address(me.user_id) == me.email
    assert await session_still_live(token=here, realm="client") is not None
    assert await _queued(me.email, "email_changed") == []


async def test_a_new_code_waits_a_minute_and_tells_the_old_address_once(me: Person) -> None:
    here = await _session("client", me.user_id)
    async with _client() as http:
        assert (await _ask(http, here, email=me.new)).status_code == 202
        soon = await _ask(http, here, email=me.new)
        assert _code_of(soon) == "resend_too_soon"
        async with credential_session() as session:
            await session.execute(
                text(
                    "UPDATE auth_otp_challenges SET created_at = created_at - interval '2 min' "
                    "WHERE consumed_at IS NULL AND created_at > now() - interval '1 min'"
                )
            )
        assert (await _ask(http, here, email=me.new)).status_code == 202
    assert len(await _queued(me.new, "otp_email_change")) == 2
    assert len(await _queued(me.email, "email_change_asked")) == 1


async def test_an_address_our_emails_do_not_reach_is_refused(me: Person) -> None:
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO email_suppressions (id, address, state, last_event, last_event_at, "
                "blocked_at, created_at, updated_at) VALUES (:id, :a, 'hard_bounce', "
                "'email.bounced', now(), now(), now(), now())"
            ),
            {"id": uuid.uuid4(), "a": me.new},
        )
    here = await _session("client", me.user_id)
    async with _client() as http:
        refused = await _ask(http, here, email=me.new)
    assert _code_of(refused) == "email_undeliverable"
    assert await _queued(me.email, "email_change_asked") == []


async def test_what_needs_a_code_waits_a_day_after_the_change(me: Person) -> None:
    """Else a password alone would move the login, and the code of every guarded act with it."""
    here = await _session("client", me.user_id)
    async with untenanted_session() as session:
        await write_audit(
            session,
            action=EMAIL_CHANGED_AUDIT,
            actor_type="user",
            object_type="auth_subject",
            object_id=str(me.user_id),
        )
    async with _client() as http:
        asked = await http.post("/v1/auth/client/step-up", headers=_cookie(here))
    assert _code_of(asked) == "email_changed_recently"
    assert "IST" in asked.json()["detail"]
    assert await _queued(me.email, "otp_step_up") == []

    verified = (await verify_session(token=here, realm="client")).require_live()
    later = datetime.now(UTC) + EMAIL_CHANGE_HOLD + timedelta(minutes=1)
    await service.request_step_up(verified=verified, ip=None, now=later)
    assert len(await _queued(me.email, "otp_step_up")) == 1


@pytest.mark.parametrize("kind", ["email_change_asked", "email_changed", "email_change_taken"])
async def test_each_word_to_an_address_goes_out(kind: str, monkeypatch: pytest.MonkeyPatch) -> None:
    sent: list[dict[str, Any]] = []

    class _Transport:
        def send(self, **mail: Any) -> bool:
            sent.append(mail)
            return True

    monkeypatch.setattr(auth_email, "get_transport", lambda _purpose: _Transport())
    payload = {"kind": kind, "realm": "client", "to": "somebody@whyb-test.example"}
    assert await auth_email.deliver_auth_email({}, payload) == "sent"
    assert "None" not in sent[0]["body"]
