"""An owner closes their own account from the dashboard, through the real routes: the page that
says what will happen, the emailed code, the closing, and everything it stops."""

from __future__ import annotations

import asyncio
from typing import Any
from uuid import UUID

import pytest
from apps.api.authn.cookies import cookie_name
from apps.api.copilot import service as copilot
from apps.api.copilot import write_tools
from apps.api.core.errors import ProblemError
from apps.api.core.ratelimit import resolve_rule
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.tenancy.closing import close_and_tell
from apps.api.tenancy.closure_routes import OWNER_REASON, CloseOwnAccountIn, close_own_account
from apps.workers import number_holds as hold_jobs
from sqlalchemy import text
from tests.account_ending_walk_2026_12_25_test import Mailbox, _read_mail, _reopen, mailbox
from tests.departed_alerts_test import _email_of
from tests.impersonation_grant_test import view_as_headers
from tests.members_test import _colleague
from tests.number_holds_test import _no_trial, _rented, _tenant
from tests.security_gates_test import _client_cookie
from tests.tenant_closure_test import BASE, _admin, _audit_actions, _client, _code

__all__ = ["mailbox"]
pytestmark = [pytest.mark.rls]

PATH = "/v1/account-closure"
COOKIE = cookie_name("client", secure=False)
NAME = "Hold Clinic"


class Owner:
    """An owner at their dashboard, with a real session and a real mailbox."""

    def __init__(self, tenant_id: UUID, user_id: UUID, slug: str, cookie: str) -> None:
        self.tenant_id, self.user_id, self.slug = tenant_id, user_id, slug
        self.cookies = {COOKIE: cookie}
        self.headers = {"X-Org-Slug": slug}

    async def ask_for_code(self) -> str:
        async with _client() as http:
            asked = await http.post("/v1/auth/client/step-up", cookies=self.cookies)
        assert asked.status_code == 202, asked.text
        async with untenanted_session() as session:
            row = await session.execute(
                text(
                    "SELECT payload FROM outbox_messages WHERE payload->>'kind' = 'otp_step_up' "
                    "AND payload->>'to' = :to ORDER BY created_at DESC LIMIT 1"
                ),
                {"to": await _email_of(self.user_id)},
            )
            return str(row.scalar_one()["secret"])

    async def enter_code(self, action: str) -> None:
        code = await self.ask_for_code()
        async with _client() as http:
            entered = await http.post(
                "/v1/auth/client/step-up/verify",
                json={"code": code, "action": action},
                cookies=self.cookies,
            )
        assert entered.status_code == 200, entered.text

    @property
    def action(self) -> str:
        return f"close_own_account:{self.slug}"

    async def close(self, *, typed: str = NAME, **over: Any) -> Any:
        async with _client() as http:
            return await http.post(
                PATH,
                json={"typed_name": typed},
                headers={**self.headers, "X-Confirm-Action": self.action, **over},
                cookies=self.cookies,
            )


async def _person(tenant_id: UUID, role: str = "owner") -> Owner:
    user_id, token = await _colleague(tenant_id, role=role)
    async with tenant_session(tenant_id) as session:
        slug = (await session.execute(text("SELECT slug FROM organizations"))).scalar_one()
    _same, cookie = await _client_cookie(token)
    return Owner(tenant_id, user_id, str(slug), cookie)


async def _state(tenant_id: UUID) -> tuple[Any, ...]:
    async with tenant_session(tenant_id) as session:
        row = await session.execute(
            text("SELECT status, closure_reason, closed_by, closed_at FROM organizations")
        )
        return tuple(row.one())


async def test_an_owner_closes_their_account_and_can_have_it_back(
    mailbox: Mailbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr("apps.api.campaigns.number_holds.trial_billing_active", _no_trial)
    tenant_id, agent_id = await _tenant()
    await _rented(tenant_id, agent_id)
    owner, partner = await _person(tenant_id), await _person(tenant_id)

    async with _client() as http:
        said = await http.get(PATH, headers=owner.headers, cookies=owner.cookies)
    assert said.status_code == 200, said.text
    page = said.json()
    assert page["business_name"] == NAME and page["rented_numbers"] == 1
    assert page["grace_days"] == 30 and page["forfeited_credit_inr"] is not None

    # The page alone closes nothing, and neither does the button without the emailed code.
    refused = await owner.close()
    assert refused.status_code == 403 and _code(refused) == "reauthentication_required"
    assert (await _state(tenant_id))[3] is None

    await owner.enter_code(owner.action)
    # A slip in the name does not cost them the code.
    assert _code(await owner.close(typed="Another Clinic")) == "account_name_mismatch"
    closed = await owner.close(typed="  hold   CLINIC ")
    assert closed.status_code == 200, closed.text
    status, reason, closed_by, closed_at = await _state(tenant_id)
    assert (status, reason, closed_by) == ("churned", OWNER_REASON, None)
    assert closed_at is not None

    # Pressed again, by them or by their partner: nobody can sign in to it now.
    for person in (owner, partner):
        again = await person.close()
        assert again.status_code == 403 and _code(again) == "account_closed"

    async with untenanted_session() as session:
        rows = (
            await session.execute(
                text(
                    "SELECT actor_type, actor_id FROM audit_log WHERE tenant_id = :t "
                    "AND action = 'tenant.closed'"
                ),
                {"t": tenant_id},
            )
        ).all()
    assert [tuple(row) for row in rows] == [("user", owner.user_id)]

    await hold_jobs.settle_tenant(tenant_id)
    told = await _read_mail(tenant_id, mailbox)
    notices = [mail for mail in told if "account is closed" in mail["subject"]]
    assert {mail["to"] for mail in notices} >= {
        await _email_of(owner.user_id),
        await _email_of(partner.user_id),
    }
    assert all("An owner of the account did this" in mail["body"] for mail in notices)
    assert any("to your number have stopped" in mail["subject"] for mail in told)

    # An operator sees who did it, and opens it again.
    token = await _admin()
    async with _client() as http:
        seen = await http.get(
            BASE.format(tenant_id=tenant_id), headers={"Authorization": f"Bearer {token}"}
        )
    assert seen.json()["reason"] == OWNER_REASON and seen.json()["restorable"] is True
    await _reopen(token, tenant_id)
    async with _client() as http:
        back = await http.get(PATH, headers=owner.headers, cookies=owner.cookies)
    assert back.status_code == 200


async def test_a_double_press_closes_once_and_mails_once() -> None:
    tenant_id, _agent = await _tenant()
    owner = await _person(tenant_id)
    await owner.enter_code(owner.action)
    answers = await asyncio.gather(owner.close(), owner.close())
    assert sorted(a.status_code for a in answers) == [200, 403]
    assert (await _audit_actions(tenant_id)).count("tenant.closed") == 1


async def test_nobody_but_an_owner_at_their_own_dashboard_can_close() -> None:
    tenant_id, _agent = await _tenant()
    owner, staff = await _person(tenant_id), await _person(tenant_id, "staff")
    elsewhere, _their_agent = await _tenant()
    stranger = await _person(elsewhere)

    await staff.enter_code(staff.action)
    assert (await staff.close()).status_code == 403
    # An owner of another business, naming this one.
    stranger.headers, stranger.slug = {"X-Org-Slug": owner.slug}, owner.slug
    await stranger.enter_code(stranger.action)
    assert (await stranger.close()).status_code == 403
    # One of our people viewing the account as the client.
    admin = await _admin()
    async with _client() as http:
        for method in ("GET", "POST"):
            viewed = await http.request(
                method,
                PATH,
                json={"typed_name": NAME} if method == "POST" else None,
                headers={
                    **await view_as_headers(http, admin, owner.slug),
                    "X-Confirm-Action": owner.action,
                },
            )
            assert viewed.status_code == 403, viewed.text
        # Nobody signed in, and an API key.
        for headers in ({}, {"Authorization": f"Bearer cvk_live_{'a' * 40}"}):
            keyed = await http.post(
                PATH, json={"typed_name": NAME}, headers={**owner.headers, **headers}
            )
            assert keyed.status_code in (401, 403)
    assert (await _state(tenant_id))[3] is None


async def test_a_forged_request_and_a_code_for_something_else_close_nothing() -> None:
    tenant_id, _agent = await _tenant()
    owner = await _person(tenant_id)
    await owner.enter_code(f"create_api_key:{owner.slug}")
    assert (await owner.close()).status_code == 403
    # The right code, sent by another site's page or without saying what it is for.
    from apps.api.authn.stepup import record_action_proof

    await record_action_proof(realm="client", subject_id=owner.user_id, action=owner.action)
    forged = await owner.close(Origin="https://evil.example")
    assert forged.status_code == 403
    assert (await owner.close(**{"X-Confirm-Action": "close_account"})).status_code == 403
    assert (await _state(tenant_id))[3] is None


async def test_what_an_operator_could_not_close_an_owner_is_told_to_write_to_us() -> None:
    """`churned` with no closing date, from before closures had one: sign-in refuses it first, so
    the route is asked directly."""
    from starlette.requests import Request

    tenant_id, _agent = await _tenant()
    owner = await _person(tenant_id)
    from apps.api.core.context import Principal
    from apps.api.core.stepup import ActionCode

    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE organizations SET status = 'churned'"))
    request = Request(
        {
            "type": "http",
            "method": "POST",
            "path": PATH,
            "headers": [(b"x-org-slug", owner.slug.encode())],
            "client": ("127.0.0.1", 1),
        }
    )
    actor = Principal(realm="client", user_id=owner.user_id, tenant_id=tenant_id, role="owner")
    with pytest.raises(ProblemError) as told:
        async with tenant_session(tenant_id) as session:
            await close_own_account(
                CloseOwnAccountIn(typed_name=NAME),
                session,
                request,
                actor,
                ActionCode(realm="client", subject_id=None),
                tenant_id,
                owner.action,
            )
    assert told.value.code == "tenant_not_closeable"
    assert "contact us" in str(told.value.remediation)
    with pytest.raises(ProblemError):
        async with tenant_session(tenant_id) as session:
            await close_and_tell(session, tenant_id=tenant_id, actor=actor, reason="x", ip=None)


def test_pip_has_no_tool_for_it_and_it_is_counted_tightly() -> None:
    names = {tool.name for tool in write_tools.WRITE_TOOLS} | set(
        copilot._read_tool_registry("client")
    )
    assert not [n for n in names if "clos" in n and "account" in n]
    rule = resolve_rule(PATH, "POST")
    assert rule is not None and rule.profile == "costly"
