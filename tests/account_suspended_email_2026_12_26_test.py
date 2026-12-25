"""A client we suspend hears it from us, with the operator's reason and how to answer, and hears
when it is lifted: once each, and nobody else does."""

from __future__ import annotations

from typing import Any
from uuid import UUID

import pytest
from apps.api.db.session import tenant_session
from apps.workers import account_closure
from sqlalchemy import text
from tests.account_ending_walk_2026_12_25_test import Mailbox, _close, _read_mail, mailbox
from tests.departed_alerts_test import _bill_to, _email_of, _removed_before_this_rule
from tests.lead_columns_test import _tenant as _lead_tenant
from tests.members_test import _colleague
from tests.tenant_closure_test import _admin, _audit_actions, _client, _tenant

__all__ = ["mailbox"]
pytestmark = [pytest.mark.rls]

WHY = "Three callers complained in one week"


async def _move(token: str, tenant_id: UUID, status: str, reason: str | None = None) -> Any:
    async with _client() as http:
        return await http.post(
            f"/v1/admin/tenants/{tenant_id}/status",
            json={"status": status, "reason": reason},
            headers={"Authorization": f"Bearer {token}"},
        )


async def _is(tenant_id: UUID, status: str) -> None:
    async with tenant_session(tenant_id) as session:
        await session.execute(text("UPDATE organizations SET status = :s"), {"s": status})


async def _nothing_else(*_args: object, **_kwargs: object) -> list[tuple[str, str]]:
    return []


async def _has_credit(*_args: object, **_kwargs: object) -> bool:
    return False


async def test_a_suspension_and_its_lifting_are_each_emailed_once(
    mailbox: Mailbox, monkeypatch: pytest.MonkeyPatch
) -> None:
    monkeypatch.setattr(account_closure, "account_dial_blockers", _nothing_else)
    monkeypatch.setattr(account_closure, "credits_exhausted", _has_credit)
    token, tenant_id = await _admin(), await _tenant()
    await _is(tenant_id, "active")
    owner, _ = await _colleague(tenant_id, role="owner")
    staff, _ = await _colleague(tenant_id)
    for _press in range(2):
        assert (await _move(token, tenant_id, "suspended", WHY)).status_code == 200
    told = await _read_mail(tenant_id, mailbox)
    assert {mail["to"] for mail in told} == {await _email_of(owner), "owner@clinic.example"}
    assert await _email_of(staff) not in {mail["to"] for mail in told}
    for mail in told:
        assert mail["subject"].startswith("Outgoing calls are stopped")
        assert WHY in mail["body"] and "reply to this email" in mail["body"]
        assert "still answer incoming calls" in mail["body"]

    for _press in range(2):
        assert (await _move(token, tenant_id, "active")).status_code == 200
    told = await _read_mail(tenant_id, mailbox)
    assert len(told) == 2 and all("can call out again" in mail["subject"] for mail in told)
    assert not any(WHY in mail["body"] for mail in told)
    actions = await _audit_actions(tenant_id)
    assert actions.count("tenant.notice_suspended") == 1
    assert actions.count("tenant.notice_suspension_lifted") == 1


async def test_the_two_emails_say_only_what_is_so_for_this_account(mailbox: Mailbox) -> None:
    """No credit and no identity check on file: nobody's call is answered while it is suspended,
    and lifting the suspension starts no outgoing call."""
    token, tenant_id = await _admin(), await _tenant()
    async with tenant_session(tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET status = 'active', plan_tier = 'prepaid'")
        )
    await _move(token, tenant_id, "suspended", WHY)
    (told, *_) = await _read_mail(tenant_id, mailbox)
    assert "still answer incoming calls" not in told["body"]
    assert "not answered until you add credit" in " ".join(told["body"].split())

    await _move(token, tenant_id, "active")
    (told, *_) = await _read_mail(tenant_id, mailbox)
    assert "can call out again" not in told["subject"]
    assert "Outgoing calls are still stopped, for another reason" in " ".join(told["body"].split())


async def test_an_account_going_live_for_the_first_time_was_never_suspended(
    mailbox: Mailbox,
) -> None:
    token, tenant_id = await _admin(), await _tenant()
    await _is(tenant_id, "onboarding")
    assert (await _move(token, tenant_id, "active")).json()["changed"] is True
    assert await _read_mail(tenant_id, mailbox) == []


async def test_a_suspension_undone_or_overtaken_before_the_email_is_not_announced(
    mailbox: Mailbox,
) -> None:
    token, tenant_id = await _admin(), await _tenant()
    await _is(tenant_id, "active")
    await _move(token, tenant_id, "suspended", WHY)
    await _close(token, tenant_id)
    told = await _read_mail(tenant_id, mailbox)
    assert told and all("account is closed" in mail["subject"] for mail in told)


async def test_somebody_taken_off_the_team_is_not_told(mailbox: Mailbox) -> None:
    t = await _lead_tenant()
    await _is(t.tenant_id, "active")
    founder, _ = await _colleague(t.tenant_id, role="owner")
    theirs = await _email_of(founder)
    await _bill_to(t, theirs)
    await _removed_before_this_rule(t, founder)
    await _colleague(t.tenant_id, role="owner")
    await _move(await _admin(), t.tenant_id, "suspended", WHY)
    told = await _read_mail(t.tenant_id, mailbox)
    assert told and theirs not in {mail["to"] for mail in told}


async def test_a_client_cannot_suspend_or_lift(mailbox: Mailbox) -> None:
    tenant_id = await _tenant()
    _owner, token = await _colleague(tenant_id, role="owner")
    assert (await _move(token, tenant_id, "active")).status_code in (401, 403)
    assert await _read_mail(tenant_id, mailbox) == []
