"""What proving who is asking costs a request, and that it still proves everything each time.

`verify_session_then` reads the session and the person in one transaction. Every change that
ends somebody's access is made here between two requests with the same cookie, and the second
one must already feel it: nothing about a person is remembered from request to request.
"""

from __future__ import annotations

import uuid
from collections.abc import AsyncIterator, Iterator
from contextlib import contextmanager
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta

import psycopg
import pytest
import pytest_asyncio
from apps.api.authn.cookies import cookie_name
from apps.api.authn.sessions import issue_session, revoke_session, token_fingerprint
from apps.api.core import auth as auth_module
from apps.api.core.errors import ProblemError
from apps.api.db import session as db_session
from apps.api.db.session import (
    credential_session,
    credentials_to_admin,
    credentials_to_user,
    get_engine,
    tenant_session,
    untenanted_session,
)
from apps.api.main import app
from httpx import ASGITransport, AsyncClient, Response
from sqlalchemy import event, text
from tests.conftest import create_org_with_receptionist

pytestmark = [pytest.mark.rls]

#: An owner may read it and a member of staff may not.
OWNERS_PAGE = "/v1/billing/spend/daily"
OPERATORS_PAGE = "/v1/admin/tenants"


@dataclass
class People:
    tenant_id: uuid.UUID
    user_id: uuid.UUID
    admin_id: uuid.UUID
    client_token: str
    admin_token: str


async def _issue(realm: str, subject_id: uuid.UUID) -> str:
    async with credential_session() as session:
        issued = await issue_session(
            session,
            realm=realm,
            subject_id=subject_id,
            mfa_verified_at=datetime.now(UTC) if realm == "admin" else None,
        )
    return issued.token


@pytest_asyncio.fixture
async def people() -> AsyncIterator[People]:
    admin_id, user_id = uuid.uuid4(), uuid.uuid4()
    org = await create_org_with_receptionist(
        name="Signed In Clinic",
        slug=f"signed-in-{uuid.uuid4().hex[:8]}",
        vertical_template="clinic",
        billing_email=None,
        language="te-IN",
        created_by=None,
    )
    tenant_id = uuid.UUID(str(org["id"]))
    async with untenanted_session() as session:
        await session.execute(
            text(
                "INSERT INTO admin_users (id, email, name, role, created_at, updated_at) "
                "VALUES (:id, :email, 'Signed In', 'superadmin', now(), now())"
            ),
            {"id": admin_id, "email": f"signed-{admin_id.hex[:10]}@whyb-test.example"},
        )
        await session.execute(
            text(
                "INSERT INTO users (id, email, created_at, updated_at) "
                "VALUES (:id, :email, now(), now())"
            ),
            {"id": user_id, "email": f"{user_id}@example.com"},
        )
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text(
                "INSERT INTO memberships (id, tenant_id, user_id, role, created_at, updated_at) "
                "VALUES (:id, :tid, :uid, 'owner', now(), now())"
            ),
            {"id": uuid.uuid4(), "tid": tenant_id, "uid": user_id},
        )
    yield People(
        tenant_id=tenant_id,
        user_id=user_id,
        admin_id=admin_id,
        client_token=await _issue("client", user_id),
        admin_token=await _issue("admin", admin_id),
    )
    async with credential_session() as session:
        await session.execute(
            text("DELETE FROM auth_sessions WHERE subject_id = ANY(:s)"),
            {"s": [admin_id, user_id]},
        )
    async with untenanted_session() as session:
        await session.execute(text("DELETE FROM admin_users WHERE id = :s"), {"s": admin_id})


async def _get(path: str, *, realm: str, token: str) -> Response:
    peer = f"2001:db8:{uuid.uuid4().hex[:4]}:{uuid.uuid4().hex[:4]}::1"
    async with AsyncClient(
        transport=ASGITransport(app=app, client=(peer, 12345)),
        base_url="https://api.whybvoice.com",
    ) as http:
        return await http.get(path, headers={"cookie": f"{cookie_name(realm)}={token}"})


async def _client_page(people: People) -> Response:
    return await _get(OWNERS_PAGE, realm="client", token=people.client_token)


async def _operator_page(people: People) -> Response:
    return await _get(OPERATORS_PAGE, realm="admin", token=people.admin_token)


async def _tenant_sql(people: People, sql: str) -> None:
    async with tenant_session(people.tenant_id) as session:
        await session.execute(text(sql), {"uid": people.user_id, "tid": people.tenant_id})


async def _global_sql(sql: str, subject_id: uuid.UUID) -> None:
    async with untenanted_session() as session:
        await session.execute(text(sql), {"id": subject_id})


async def _revoke(token: str, realm: str) -> None:
    async with credential_session() as session:
        session_id = await session.scalar(
            text("SELECT id FROM auth_sessions WHERE token_hash = :h"),
            {"h": token_fingerprint(token, realm)},
        )
        await revoke_session(session, session_id=session_id, reason="signed_out")


# ─────────────── what ends a person's access ends it on their very next request ───────────────


async def test_a_revoked_session_is_refused_on_the_next_request(people: People) -> None:
    assert (await _client_page(people)).status_code == 200
    assert (await _operator_page(people)).status_code == 200
    await _revoke(people.client_token, "client")
    await _revoke(people.admin_token, "admin")
    assert (await _client_page(people)).status_code == 401
    assert (await _operator_page(people)).status_code == 401


async def test_a_deactivated_person_is_refused_on_the_next_request(people: People) -> None:
    assert (await _client_page(people)).status_code == 200
    await _global_sql("UPDATE users SET deactivated_at = now() WHERE id = :id", people.user_id)
    assert (await _client_page(people)).status_code == 401


async def test_a_removed_member_is_refused_on_the_next_request(people: People) -> None:
    assert (await _client_page(people)).status_code == 200
    await _tenant_sql(people, "DELETE FROM memberships WHERE user_id = :uid AND tenant_id = :tid")
    refused = await _client_page(people)
    assert refused.status_code == 403
    assert not refused.json()["type"].endswith("/account_closed")


async def test_a_changed_role_is_felt_on_the_next_request(people: People) -> None:
    assert (await _client_page(people)).status_code == 200
    await _tenant_sql(
        people,
        "UPDATE memberships SET role = 'staff' WHERE user_id = :uid AND tenant_id = :tid",
    )
    assert (await _client_page(people)).status_code == 403


async def test_a_closed_account_is_named_and_a_suspended_one_still_opens(people: People) -> None:
    await _tenant_sql(people, "UPDATE organizations SET status = 'suspended' WHERE id = :tid")
    assert (await _client_page(people)).status_code == 200
    await _tenant_sql(people, "UPDATE organizations SET status = 'churned' WHERE id = :tid")
    refused = await _client_page(people)
    assert refused.status_code == 403
    assert refused.json()["type"].endswith("/account_closed")


async def test_an_operator_is_re_read_on_every_request(people: People) -> None:
    assert (await _operator_page(people)).status_code == 200
    await _global_sql(
        "UPDATE admin_users SET deactivated_at = now() WHERE id = :id", people.admin_id
    )
    assert (await _operator_page(people)).status_code == 403


async def test_an_operator_who_has_not_entered_the_code_is_refused(people: People) -> None:
    async with credential_session() as session:
        await session.execute(
            text("UPDATE auth_sessions SET mfa_verified_at = NULL WHERE subject_id = :s"),
            {"s": people.admin_id},
        )
    refused = await _operator_page(people)
    assert refused.status_code == 401
    assert refused.json()["type"].endswith("/second_factor_required")


# ──────────────────────── what verifying writes outlives the refusal ────────────────────────


async def test_a_replayed_cookie_ends_the_whole_family_although_the_request_is_refused(
    people: People,
) -> None:
    """The replay's refusal must not roll back the revocation it causes."""
    async with credential_session() as session:
        await session.execute(
            text("UPDATE auth_sessions SET superseded_at = now() WHERE subject_id = :s"),
            {"s": people.user_id},
        )
    assert (await _client_page(people)).status_code == 401
    async with credential_session() as session:
        reasons = (
            await session.execute(
                text("SELECT revoked_reason FROM auth_sessions WHERE subject_id = :s"),
                {"s": people.user_id},
            )
        ).scalars()
        assert set(reasons) == {"reuse_detected"}


async def test_a_refused_person_was_still_seen(people: People) -> None:
    """As before the two reads shared a transaction: the idle window slides whatever the
    request's answer is."""
    async with credential_session() as session:
        await session.execute(
            text("UPDATE auth_sessions SET last_seen_at = :at WHERE subject_id = :s"),
            {"at": datetime.now(UTC) - timedelta(minutes=5), "s": people.user_id},
        )
    await _tenant_sql(people, "DELETE FROM memberships WHERE user_id = :uid AND tenant_id = :tid")
    assert (await _client_page(people)).status_code == 403
    async with credential_session() as session:
        seen = await session.scalar(
            text("SELECT last_seen_at FROM auth_sessions WHERE subject_id = :s"),
            {"s": people.user_id},
        )
    assert datetime.now(UTC) - seen < timedelta(minutes=1)


# ─────────────────── the two authorities never stand open at the same time ───────────────────


async def _visible(session: db_session.AsyncSession, table: str) -> int:
    return int(await session.scalar(text(f"SELECT count(*) FROM {table}")) or 0)


async def test_the_credential_store_closes_as_the_memberships_open(people: People) -> None:
    async with credential_session() as session:
        assert await _visible(session, "auth_sessions") > 0
        assert await _visible(session, "memberships") == 0
        await credentials_to_user(session, people.user_id)
        assert await _visible(session, "auth_sessions") == 0
        assert await _visible(session, "memberships") == 1
        assert await _visible(session, "organizations") == 1
        assert await _visible(session, "calls") == 0
    async with credential_session() as session:
        await credentials_to_admin(session)
        assert await _visible(session, "auth_sessions") == 0
        assert await _visible(session, "organizations") > 0
        assert await _visible(session, "memberships") == 0
    # And nothing of it is left on the connection for whoever takes it next.
    async with untenanted_session() as session:
        for table in ("auth_sessions", "memberships", "organizations"):
            assert await _visible(session, table) == 0


# ──────────────────────────────────── what it costs ────────────────────────────────────


@contextmanager
def _counting() -> Iterator[dict[str, int]]:
    seen = {"transactions": 0, "statements": 0}
    engine = get_engine().sync_engine

    def begun(*_: object) -> None:
        seen["transactions"] += 1

    def said(*_: object) -> None:
        seen["statements"] += 1

    event.listen(engine, "begin", begun)
    event.listen(engine, "before_cursor_execute", said)
    try:
        yield seen
    finally:
        event.remove(engine, "begin", begun)
        event.remove(engine, "before_cursor_execute", said)


async def test_proving_who_is_asking_is_one_transaction_of_four_statements(
    people: People,
) -> None:
    """It was two transactions of five statements for a client and six for an operator, on
    every request. What it may read, the session, whose rows from here, the person."""
    with _counting() as client:
        principal = await auth_module._signed_in_client(people.client_token, None)
    assert principal.tenant_id == people.tenant_id
    assert client == {"transactions": 1, "statements": 4}

    with _counting() as admin:
        operator = await auth_module._signed_in_admin(
            people.admin_token, None, impersonation_grant=None, ip=None, route="/x"
        )
    assert operator.role == "superadmin"
    assert admin == {"transactions": 1, "statements": 4}


async def test_a_refusal_costs_no_second_look(people: People) -> None:
    with _counting() as seen, pytest.raises(ProblemError):
        await auth_module._signed_in_client("no-such-token", None)
    assert seen == {"transactions": 1, "statements": 2}


# ──────────────────────────────── a connection is asked only when it must be ─────────────


async def test_a_healthy_connection_is_not_asked_and_an_ended_one_is_replaced() -> None:
    """The pool's ping is a round trip before every unit of work. It is asked only when the
    connection's socket has something to say, which an ended one always has."""
    async with untenanted_session() as session:
        pid = await session.scalar(text("SELECT pg_backend_pid()"))
        driver = (await (await session.connection()).get_raw_connection()).driver_connection
    assert not db_session._speaks(driver)

    async with await psycopg.AsyncConnection.connect(
        get_engine().url.set(drivername="postgresql").render_as_string(hide_password=False)
    ) as outside:
        await outside.execute("SELECT pg_terminate_backend(%s, 5000)", (pid,))
    assert db_session._speaks(driver)

    # Every connection the pool can hand out works, the ended one's place included.
    for _ in range(get_engine().sync_engine.pool.size() + 2):  # type: ignore[attr-defined]
        async with untenanted_session() as session:
            assert await session.scalar(text("SELECT 1")) == 1
