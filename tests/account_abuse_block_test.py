"""An account closed for abuse: its owners cannot open another, whichever door they try, also
after the erasure, until an operator says so; and nobody else is told or stopped."""

from __future__ import annotations

import uuid
from typing import Any
from uuid import UUID

import pytest
from apps.api.admin.closure_routes import close_account_confirmation
from apps.api.admin.routes import CREATE_TENANT_CONFIRMATION, invite_member_confirmation
from apps.api.authn import registration
from apps.api.authn.invitations import accept_with_password
from apps.api.core import envelope
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.db.session import credential_session, tenant_session, untenanted_session
from apps.api.tenancy import signup_blocks
from apps.api.tenancy.members import assign_member_role
from apps.workers import account_closure
from apps.workers.retention import execute_tenant_erasure
from sqlalchemy import text
from tests import self_serve_account_test as accounts
from tests.departed_alerts_test import _email_of
from tests.members_test import _colleague
from tests.number_holds_test import _outbox
from tests.signup_support import signup_terms_body
from tests.tenant_closure_test import BASE, _admin, _audit_actions, _client, _code, _tenant

pytestmark = [pytest.mark.rls]
_google_app = accounts._google_app
PASSWORD = accounts.GOOD_PASSWORD


@pytest.fixture(autouse=True)
def _open(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "self_serve_signup_enabled", True)


async def _closed(token: str, tenant_id: UUID, *, for_abuse: bool = True, days: int = 30) -> Any:
    async with _client() as http:
        done = await http.post(
            BASE.format(tenant_id=tenant_id),
            json={"reason": "Fraud calls", "grace_days": days, "for_abuse": for_abuse},
            headers={
                "Authorization": f"Bearer {token}",
                "X-Confirm-Action": close_account_confirmation(tenant_id),
            },
        )
    assert done.status_code == 200, done.text
    return done.json()


async def _owned() -> tuple[UUID, UUID, str]:
    """An account, and an owner of it with a proved address: (tenant, user, address)."""
    tenant_id = await _tenant()
    user_id, _ = await _colleague(tenant_id, role="owner")
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE users SET email_verified_at = now() WHERE id = :u"), {"u": user_id}
        )
    return tenant_id, user_id, await _email_of(user_id)


async def _forget_login(user_id: UUID) -> None:
    """The login is gone, so their address is a new one to every sign-up."""
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE users SET deactivated_at = now() WHERE id = :u"), {"u": user_id}
        )


async def _open_business(user_id: UUID) -> Any:
    async with _client() as http:
        return await http.post(
            "/v1/auth/signup",
            headers={"Authorization": f"Bearer dev:client:{user_id}"},
            json={
                "business_name": "Another Shop",
                "slug": f"another-{uuid.uuid4().hex[:8]}",
                "vertical_template": "clinic",
                **signup_terms_body(),
            },
        )


async def _with_code(monkeypatch: pytest.MonkeyPatch, email: str) -> registration.CreatedAccount:
    box = await accounts._start(monkeypatch, email)
    # Asking for the code says nothing about anybody: a code is mailed as to any new address.
    assert [mail["kind"] for mail in box.sent] == ["otp_signup"]
    return await registration.complete_signup(
        email=email, code=box.sent[0]["secret"], password=PASSWORD, name=None, ip=None
    )


async def _block_route(token: str, tenant_id: UUID, method: str) -> Any:
    async with _client() as http:
        return await http.request(
            method,
            f"{BASE.format(tenant_id=tenant_id)}/signup-block",
            headers={"Authorization": f"Bearer {token}"},
        )


async def test_every_way_to_a_new_account_is_refused_plainly(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    token = await _admin()
    tenant_id, user_id, address = await _owned()
    assert (await _open_business(user_id)).status_code == 201  # nothing stops them yet
    assert (await _closed(token, tenant_id))["signups_blocked"] is True

    # The login they still have.
    refused = await _open_business(user_id)
    assert refused.status_code == 422 and _code(refused) == "signup_blocked"
    assert "contact us" in refused.text and "rules were broken" in refused.text

    # A new login with the same address, by code and by Google.
    await _forget_login(user_id)
    with pytest.raises(ProblemError) as by_code:
        await _with_code(monkeypatch, address)
    assert by_code.value.code == "signup_blocked"
    with pytest.raises(ProblemError) as by_google:
        await accounts._sign_in(monkeypatch, email=address.upper())
    assert by_google.value.code == "signup_blocked"
    async with untenanted_session() as session:
        made = await session.execute(
            text("SELECT count(*) FROM users WHERE lower(email) = :e AND deactivated_at IS NULL"),
            {"e": address.lower()},
        )
        assert made.scalar_one() == 0

    # An operator who would make them one, or invite them as an owner, is told whose it was.
    async with _client() as http:
        created = await http.post(
            "/v1/admin/tenants",
            json={
                "name": "Third Shop",
                "slug": f"third-{uuid.uuid4().hex[:8]}",
                "vertical_template": "clinic",
                "owner": {"email": address, "name": "Same person"},
            },
            headers={
                "Authorization": f"Bearer {token}",
                "X-Confirm-Action": CREATE_TENANT_CONFIRMATION,
            },
        )
        elsewhere = await _tenant()
        invited = await http.post(
            f"/v1/admin/tenants/{elsewhere}/invitations",
            json={"email": address, "role": "owner"},
            headers={
                "Authorization": f"Bearer {token}",
                "X-Confirm-Action": invite_member_confirmation(elsewhere),
            },
        )
    for answer in (created, invited):
        assert answer.status_code == 409, answer.text
        assert _code(answer) == "owner_closed_for_abuse" and "Closing Clinic" in answer.text


async def _invite(tenant_id: UUID, address: str, role: str) -> str:
    from apps.api.admin.service import create_invitation

    async with tenant_session(tenant_id) as session:
        _id, raw = await create_invitation(
            session, tenant_id=tenant_id, email=address, role=role, created_by=None
        )
    return raw


async def test_they_can_be_staff_of_somebody_else_but_not_its_owner() -> None:
    tenant_id, user_id, address = await _owned()
    await _closed(await _admin(), tenant_id)
    await _forget_login(user_id)
    owners_of, staff_of = await _tenant(), await _tenant()
    as_owner = await _invite(owners_of, address, "owner")
    with pytest.raises(ProblemError) as refused:
        await accept_with_password(token=as_owner, password=PASSWORD, name=None, ip=None)
    assert refused.value.code == "signup_blocked"
    joined = await accept_with_password(
        token=await _invite(staff_of, address, "staff"), password=PASSWORD, name=None, ip=None
    )
    assert (joined.tenant_id, joined.role) == (staff_of, "staff")
    async with tenant_session(staff_of) as session:
        member = await session.scalar(text("SELECT user_id FROM memberships"))
        with pytest.raises(ProblemError) as kept_staff:
            await assign_member_role(
                session,
                target_user_id=UUID(str(member)),
                actor_user_id=None,
                expected_role="staff",
                new_role="owner",
            )
    assert kept_staff.value.code == "owner_not_allowed"


async def test_nobody_else_is_stopped_and_an_ordinary_closing_stops_nobody(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    token = await _admin()
    tenant_id, user_id, _address = await _owned()
    staff, _ = await _colleague(tenant_id)
    async with untenanted_session() as session:
        await session.execute(
            text("UPDATE users SET email_verified_at = now() WHERE id = :u"), {"u": staff}
        )
    assert (await _closed(token, tenant_id, for_abuse=False))["signups_blocked"] is False
    assert (await _open_business(user_id)).status_code == 201

    # Ticked afterwards: they had closed it themselves, or it was found out later.
    blocked = await _block_route(token, tenant_id, "POST")
    assert blocked.status_code == 200 and blocked.json()["signups_blocked"] is True
    assert (await _block_route(token, tenant_id, "POST")).json()["signups_blocked"] is True
    assert (await _open_business(user_id)).status_code == 422
    # Its staff did not own it.
    assert (await _open_business(staff)).status_code == 201
    created = await _with_code(monkeypatch, accounts._address("stranger"))
    assert created.session.token
    assert (await _audit_actions(tenant_id)).count("tenant.signup_blocked") == 1


async def test_it_outlives_the_erasure_without_the_address_and_an_operator_lifts_it() -> None:
    token = await _admin()
    tenant_id, user_id, address = await _owned()
    await _closed(token, tenant_id, days=0)
    await account_closure.sweep_due_erasures({})
    [filed] = await _outbox("execute_tenant_erasure", tenant_id)
    assert (await execute_tenant_erasure({}, filed)).startswith("tenant erased")
    assert (await _open_business(user_id)).status_code == 422

    async with tenant_session(tenant_id) as session:
        rows = (await session.execute(text("SELECT * FROM signup_blocks"))).mappings().all()
    # The clinic's own owner and nobody's address, name or id.
    assert {row["kind"] for row in rows} == {"login", "email"}
    kept = " ".join(str(value) for row in rows for value in row.values()).lower()
    assert address.lower() not in kept and address.split("@")[0].lower() not in kept
    assert str(user_id) not in kept and user_id.hex not in kept

    lifted = await _block_route(token, tenant_id, "DELETE")
    assert lifted.status_code == 200 and lifted.json()["signups_blocked"] is False
    assert (await _block_route(token, tenant_id, "DELETE")).status_code == 200
    assert (await _open_business(user_id)).status_code == 201
    assert (await _audit_actions(tenant_id)).count("tenant.signup_block_lifted") == 1


async def test_reopening_the_account_lifts_it_and_an_open_account_blocks_nobody() -> None:
    token = await _admin()
    tenant_id, user_id, _address = await _owned()
    await _closed(token, tenant_id)
    async with _client() as http:
        back = await http.delete(
            BASE.format(tenant_id=tenant_id), headers={"Authorization": f"Bearer {token}"}
        )
    assert back.json()["signups_blocked"] is False
    assert (await _open_business(user_id)).status_code == 201
    refused = await _block_route(token, tenant_id, "POST")
    assert refused.status_code == 409 and _code(refused) == "tenant_not_closed"


async def test_no_client_and_no_neighbour_can_read_or_change_it() -> None:
    tenant_id, _user, _address = await _owned()
    await _closed(await _admin(), tenant_id)
    neighbour = await _tenant()
    _owner, owner_token = await _colleague(neighbour, role="owner")
    for method in ("POST", "DELETE"):
        assert (await _block_route(owner_token, tenant_id, method)).status_code in (401, 403)
    count = "SELECT count(*) FROM signup_blocks WHERE tenant_id = :t"
    async with tenant_session(neighbour) as session:
        assert (await session.execute(text(count), {"t": tenant_id})).scalar_one() == 0
        gone = await session.execute(text("DELETE FROM signup_blocks"))
        assert gone.rowcount == 0  # type: ignore[attr-defined]
    async with untenanted_session() as session:
        assert (await session.execute(text(count), {"t": tenant_id})).scalar_one() == 0
    async with credential_session() as session:
        assert (await session.execute(text(count), {"t": tenant_id})).scalar_one() == 2
        gone = await session.execute(text("DELETE FROM signup_blocks"))
        assert gone.rowcount == 0  # type: ignore[attr-defined]


async def test_a_new_key_keeps_the_block_and_a_dropped_one_says_so(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    def ring(*ids: int) -> envelope.KekRing:
        keys = tuple(envelope.Kek(kek_id=i, material=bytes([i]) * 32) for i in ids)
        return envelope.KekRing(active=keys[0], retired=keys[1:])

    from apps.api.compliance import caller_ref

    def use(held: envelope.KekRing) -> None:
        monkeypatch.setattr(signup_blocks, "kek_ring", lambda: held)
        monkeypatch.setattr(caller_ref, "kek_ring", lambda: held)

    tenant_id, user_id, address = await _owned()
    use(ring(1))
    async with tenant_session(tenant_id) as session:
        assert await signup_blocks.block_owners(session, tenant_id=tenant_id) == 2
    use(ring(2, 1))
    with pytest.raises(ProblemError):
        await signup_blocks.assert_may_open_account(email=address, user_id=user_id)
    use(ring(2))
    async with tenant_session(tenant_id) as session:
        assert await signup_blocks.in_force(session) is False
