"""Nobody who lost access to an account goes on hearing about its callers: not at a confirmed
team address, a team WhatsApp number, a phone alert or the account's own alert address."""

from __future__ import annotations

import uuid
from typing import Any
from uuid import UUID

import pytest
from apps.api.actions import credentials
from apps.api.compliance.audit import write_audit
from apps.api.core.rbac import ROLE_PERMISSIONS
from apps.api.db.session import tenant_session, untenanted_session
from apps.api.team_alerts import departed, service
from apps.api.tenancy import members
from apps.api.tenancy.models import MEMBER_ROLES
from apps.workers import account_closure, notifications
from apps.workers import team_alerts as worker
from sqlalchemy import text
from tests.lead_columns_test import Tenant, _tenant
from tests.members_test import _colleague
from tests.team_alerts_test import (
    _alert_payloads,
    _call,
    _in_call_on,
    _mail,
    _verified_contact,
)


async def _email_of(user_id: UUID) -> str:
    async with untenanted_session() as session:
        found = await session.execute(text("SELECT email FROM users WHERE id = :u"), {"u": user_id})
    return str(found.scalar_one())


async def _live(t: Tenant) -> list[str]:
    async with tenant_session(t.tenant_id) as session:
        return [c.address for c in await service.list_contacts(session)]


async def _remove(t: Tenant, user_id: UUID) -> members.MemberRemoval:
    async with tenant_session(t.tenant_id) as session:
        return await members.remove_member(session, actor_user_id=None, target_user_id=user_id)


async def _tell(t: Tenant, call_id: UUID) -> str:
    async with tenant_session(t.tenant_id) as session:
        return await service.tell_everyone(
            session,
            tenant_id=t.tenant_id,
            agent_id=t.agent_id,
            call_id=call_id,
            lead_id=None,
            trigger="after_call",
            reasons=[{"kind": "in_call"}],
        )


async def test_a_removed_colleague_is_taken_off_the_team_alerts(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    mail = _mail(monkeypatch)
    t = await _tenant()
    leaving, _ = await _colleague(t.tenant_id)
    theirs = await _email_of(leaving)
    await _verified_contact(t, theirs)
    await _verified_contact(t, "desk@example.com")
    call_id = await _call(t)
    assert await _tell(t, call_id) == "queued"  # already waiting when they are removed

    assert (await _remove(t, leaving)).alerts_stopped == 1

    assert await _live(t) == ["desk@example.com"]
    for payload in await _alert_payloads(t.tenant_id):
        await worker.deliver_team_alert({"job_try": 1}, payload)
    assert {to for to, _body in mail.sent} == {"desk@example.com"}
    async with untenanted_session() as session:
        why = await session.execute(
            text(
                "SELECT count(*) FROM audit_log WHERE tenant_id = :t "
                "AND action = 'team_alert.contact_removed'"
            ),
            {"t": t.tenant_id},
        )
    assert why.scalar_one() == 1


async def test_the_agent_stops_offering_the_team_when_its_last_address_leaves() -> None:
    t = await _tenant()
    leaving, _ = await _colleague(t.tenant_id)
    await _verified_contact(t, await _email_of(leaving))
    await _in_call_on(t)
    await _remove(t, leaving)
    async with tenant_session(t.tenant_id) as session:
        assert not await service.in_call_live(session, t.agent_id)


async def _whatsapp_contact(t: Tenant, number: str) -> None:
    async with tenant_session(t.tenant_id) as session:
        credential = await credentials.create_credential(
            session, tenant_id=t.tenant_id, kind="meta_cloud", label="Ours", secret="tok-1"
        )
        await service.add_contact(
            session,
            tenant_id=t.tenant_id,
            address=number,
            channel="whatsapp",
            whatsapp=service.WhatsAppSetup(
                credential_id=credential.id,
                template="team_alert",
                values=("name", "phone", "why"),
                language="en",
            ),
        )


async def test_their_whatsapp_number_goes_too_unless_a_colleague_shares_it() -> None:
    for shared in (False, True):
        t = await _tenant()
        leaving, _ = await _colleague(t.tenant_id)
        staying, _ = await _colleague(t.tenant_id)
        number = f"+9198{uuid.uuid4().int % 10**8:08d}"
        async with untenanted_session() as session:
            for who in (leaving, staying) if shared else (leaving,):
                await session.execute(
                    text("UPDATE users SET phone = :p WHERE id = :u"), {"p": number, "u": who}
                )
        await _whatsapp_contact(t, number)
        await _remove(t, leaving)
        assert await _live(t) == ([number] if shared else [])


async def test_withdrawing_an_invitation_stops_alerts_to_its_address() -> None:
    t = await _tenant()
    await _verified_contact(t, "newhire@example.com")
    async with tenant_session(t.tenant_id) as session:
        invitation, _token = await members.create_team_invitation(
            session,
            tenant_id=t.tenant_id,
            actor_user_id=None,
            actor_role="owner",
            email="NewHire@Example.com",
            role="staff",
        )
    async with tenant_session(t.tenant_id) as session:
        await members.revoke_invitation(session, invitation)
    assert await _live(t) == []


async def test_removing_an_owner_also_silences_the_second_address_they_invited() -> None:
    t = await _tenant()
    leaving, _ = await _colleague(t.tenant_id, role="owner")
    await _verified_contact(t, "second@example.com")
    async with tenant_session(t.tenant_id) as session:
        await members.create_team_invitation(
            session,
            tenant_id=t.tenant_id,
            actor_user_id=leaving,
            actor_role="owner",
            email="second@example.com",
            role="owner",
        )
    await _remove(t, leaving)
    assert await _live(t) == []


async def _removed_before_this_rule(t: Tenant, user_id: UUID) -> None:
    """What the old removal left: no membership, an audit row, and the address still on."""
    async with tenant_session(t.tenant_id) as session:
        await session.execute(text("DELETE FROM memberships WHERE user_id = :u"), {"u": user_id})
    async with tenant_session(t.tenant_id) as session:
        await write_audit(
            session,
            action="member.removed:staff",
            actor_type="user",
            tenant_id=t.tenant_id,
            object_type="membership",
            object_id=str(user_id),
        )


@pytest.mark.parametrize("when", ["after_call", "in_call"])
async def test_somebody_removed_earlier_hears_of_no_further_call(when: str) -> None:
    t = await _tenant()
    left, _ = await _colleague(t.tenant_id)
    await _verified_contact(t, await _email_of(left))
    await _in_call_on(t)
    await _removed_before_this_rule(t, left)
    call_id = await _call(t)
    if when == "after_call":
        assert await _tell(t, call_id) == "nobody"
    else:
        assert (
            await service.queue_in_call(
                tenant_id=t.tenant_id, agent_id=t.agent_id, call_id=call_id, problem="help"
            )
            == "unavailable"
        )
    assert await _alert_payloads(t.tenant_id) == []
    assert await _live(t) == []


async def test_an_address_added_after_somebody_left_stays() -> None:
    t = await _tenant()
    left, _ = await _colleague(t.tenant_id)
    await _removed_before_this_rule(t, left)
    theirs = await _email_of(left)
    await _verified_contact(t, theirs)
    assert await _tell(t, await _call(t)) == "queued"
    assert await _live(t) == [theirs]


async def _bill_to(t: Tenant, address: str) -> None:
    async with tenant_session(t.tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET billing_email = :e WHERE id = :t"),
            {"e": address, "t": t.tenant_id},
        )


async def test_the_accounts_own_alerts_leave_a_removed_owners_address() -> None:
    """The billing address stays theirs until an operator changes it, and invoices follow it;
    what callers said does not."""
    t = await _tenant()
    founder, _ = await _colleague(t.tenant_id, role="owner")
    theirs = await _email_of(founder)
    await _bill_to(t, theirs)
    async with tenant_session(t.tenant_id) as session:
        assert await departed.account_alert_address(session, tenant_id=t.tenant_id) == theirs
        remaining = (
            await session.execute(
                text(
                    "SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id "
                    "WHERE m.user_id <> :u"
                ),
                {"u": founder},
            )
        ).scalar_one()
    await _removed_before_this_rule(t, founder)
    async with tenant_session(t.tenant_id) as session:
        assert await departed.account_alert_address(session, tenant_id=t.tenant_id) == remaining
        assert theirs not in await account_closure.account_recipients(
            session, tenant_id=t.tenant_id
        )
        assert theirs in await account_closure.account_recipients(
            session, tenant_id=t.tenant_id, with_departed=True
        ), "the owner somebody removed still hears that the account is closing"
        await write_audit(
            session,
            action="organization.billing_email_changed",
            actor_type="admin",
            tenant_id=t.tenant_id,
            object_type="organization",
            object_id=str(t.tenant_id),
        )
    async with tenant_session(t.tenant_id) as session:
        assert await departed.account_alert_address(session, tenant_id=t.tenant_id) == theirs


async def test_an_account_with_no_billing_address_warns_its_first_owner() -> None:
    """Sign-ups once left the address empty, and nothing then told those accounts that their
    credit was running out."""
    t = await _tenant()
    async with tenant_session(t.tenant_id) as session:
        owner = (
            await session.execute(
                text(
                    "SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id "
                    "WHERE m.role = 'owner' ORDER BY m.created_at LIMIT 1"
                )
            )
        ).scalar_one()
        for empty in (None, " "):
            await session.execute(
                text("UPDATE organizations SET billing_email = :e WHERE id = :t"),
                {"e": empty, "t": t.tenant_id},
            )
            assert await departed.account_alert_address(session, tenant_id=t.tenant_id) == owner


async def test_a_closed_account_sends_nobody_its_callers(monkeypatch: pytest.MonkeyPatch) -> None:
    mail = _mail(monkeypatch)
    t = await _tenant()
    await _verified_contact(t)
    call_id = await _call(t)
    await _tell(t, call_id)
    async with tenant_session(t.tenant_id) as session:
        await session.execute(
            text("UPDATE organizations SET status = 'churned' WHERE id = :t"), {"t": t.tenant_id}
        )
    payload = (await _alert_payloads(t.tenant_id))[0]
    assert await worker.deliver_team_alert({"job_try": 1}, payload) == "cancelled"
    assert mail.sent == []
    owner: dict[str, Any] = {
        "tenant_id": str(t.tenant_id),
        "lead_id": str(uuid.uuid4()),
        "call_id": str(call_id),
    }
    assert await notifications.notify_hot_lead({"job_try": 1}, owner) == "account_closed"


def test_every_role_an_account_can_give_reads_callers() -> None:
    """Why a change of role takes nobody off the list. A role that may not read callers would
    need `stop_alerts_to_person` in `members.assign_member_role`."""
    for role in MEMBER_ROLES:
        assert ROLE_PERMISSIONS[role] >= departed.CALLER_ALERT_PERMISSIONS
