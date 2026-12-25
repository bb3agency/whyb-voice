"""Whoever loses access to an account stops hearing about its callers.

A team address is a mailbox or a phone, not a team member, and an alert to it carries the
caller's name and full number. So taking a person off the team, or withdrawing the invitation
that would have let them in, also takes their own address and number off "Tell my team"
(`stop_alerts_to_person`, `stop_alerts_to_address`).

Changing somebody's role does not: every role an account can give reads callers and their
numbers on screen (`CALLER_ALERT_PERMISSIONS`, which `tests/departed_alerts_test.py` holds).

People removed before this rule are found from the audit log, the only record of who was a
member once, each time alerts are about to be queued (`stop_alerts_to_the_departed`). An address
added after the person left was put there on purpose and stays.
"""

from __future__ import annotations

from collections.abc import Sequence
from typing import Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.audit import write_audit
from apps.api.core.logging import get_logger

log = get_logger(__name__)

#: What a person must be allowed to read to be sent a caller's name and number.
CALLER_ALERT_PERMISSIONS: Final = frozenset({"calls:read", "leads:read"})

#: `team_alert_contacts` c is the mailbox or the phone of `users` u.
_IS_THEIRS: Final = (
    "((c.channel = 'email' AND lower(u.email) = c.address) "
    "OR (c.channel = 'whatsapp' AND u.phone = c.address))"
)
#: Nobody still on the account uses this mailbox or phone (two people can share a phone).
_NOBODY_HERE_USES_IT: Final = (
    "NOT EXISTS (SELECT 1 FROM memberships m JOIN users u ON u.id = m.user_id "
    f"WHERE m.tenant_id = c.tenant_id AND {_IS_THEIRS})"
)
#: The audit rows a removal writes: the Team screen and Pip, then the operator console.
_WAS_REMOVED: Final = (
    "a.object_type = 'membership' "
    "AND (a.action LIKE 'member.removed%' OR a.action LIKE 'admin.member_removed%')"
)

_OF_PERSON = text(
    "SELECT c.id FROM team_alert_contacts c JOIN users u ON u.id = :uid "
    f"WHERE c.removed_at IS NULL AND {_IS_THEIRS} AND {_NOBODY_HERE_USES_IT}"
)
_OF_ADDRESS = text(
    "SELECT c.id FROM team_alert_contacts c WHERE c.removed_at IS NULL "
    f"AND c.channel = 'email' AND c.address = lower(btrim(:address)) AND {_NOBODY_HERE_USES_IT}"
)
_OF_THE_DEPARTED = text(
    "SELECT DISTINCT c.id FROM team_alert_contacts c "
    f"JOIN users u ON {_IS_THEIRS} "
    f"JOIN audit_log a ON a.tenant_id = c.tenant_id AND a.object_id = u.id::text "
    f"AND a.at > c.created_at AND {_WAS_REMOVED} "
    f"WHERE c.removed_at IS NULL AND {_NOBODY_HERE_USES_IT}"
)
_REMOVE = text(
    "UPDATE team_alert_contacts SET removed_at = now(), is_default = false, code_hash = NULL, "
    "updated_at = now() WHERE id = ANY(:ids) AND removed_at IS NULL RETURNING id, tenant_id"
)

_BILLING_ADDRESS = text(
    "SELECT o.billing_email, EXISTS ("
    "SELECT 1 FROM users u JOIN audit_log a ON a.object_id = u.id::text "
    "WHERE lower(u.email) = lower(btrim(o.billing_email)) "
    f"AND a.tenant_id = o.id AND {_WAS_REMOVED} "
    "AND NOT EXISTS (SELECT 1 FROM memberships m WHERE m.tenant_id = o.id AND m.user_id = u.id) "
    # An operator who set the address again afterwards meant it.
    "AND NOT EXISTS (SELECT 1 FROM audit_log b WHERE b.tenant_id = o.id "
    "AND b.action = 'organization.billing_email_changed' AND b.at > a.at)) "
    "FROM organizations o WHERE o.id = :tid"
)
_FIRST_OWNER = text(
    "SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id "
    "WHERE m.tenant_id = :tid AND m.role = 'owner' AND u.deactivated_at IS NULL "
    "ORDER BY m.created_at, m.user_id LIMIT 1"
)


async def _stop(session: AsyncSession, *, contact_ids: Sequence[UUID], why: str) -> int:
    if not contact_ids:
        return 0
    gone = (await session.execute(_REMOVE, {"ids": list(contact_ids)})).all()
    for contact_id, tenant_id in gone:
        await write_audit(
            session,
            action="team_alert.contact_removed",
            actor_type="system",
            tenant_id=tenant_id,
            object_type="team_alert_contact",
            object_id=str(contact_id),
            summary={"why": why},
        )
    log.info("team_addresses_of_departed_removed", extra={"count": len(gone), "why": why})
    return len(gone)


async def _stop_and_resync(session: AsyncSession, *, contact_ids: Sequence[UUID], why: str) -> int:
    """Take the addresses off, and the in-call action off agents nobody can hear now."""
    from apps.api.team_alerts.service import agents_with_rules, resync_agents

    stopped = await _stop(session, contact_ids=contact_ids, why=why)
    if stopped:
        await resync_agents(session, await agents_with_rules(session))
    return stopped


async def stop_alerts_to_person(session: AsyncSession, *, user_id: UUID) -> int:
    """Called once their membership is gone. Returns how many addresses stopped."""
    ids = (await session.execute(_OF_PERSON, {"uid": user_id})).scalars().all()
    return await _stop_and_resync(session, contact_ids=ids, why="member_removed")


async def stop_alerts_to_address(session: AsyncSession, *, address: str) -> int:
    """For the address of an invitation that was withdrawn."""
    ids = (await session.execute(_OF_ADDRESS, {"address": address})).scalars().all()
    return await _stop_and_resync(session, contact_ids=ids, why="invitation_withdrawn")


async def stop_alerts_to_the_departed(session: AsyncSession) -> int:
    """The addresses of people removed earlier, taken off before anybody is told of a call.

    No agent is touched here: this runs while a call may be waiting, and an agent whose last
    address went says so when asked (`queue_in_call` answers `unavailable`)."""
    ids = (await session.execute(_OF_THE_DEPARTED)).scalars().all()
    return await _stop(session, contact_ids=ids, why="member_removed")


async def _billing_address(session: AsyncSession, tenant_id: UUID) -> tuple[str, bool]:
    row = (await session.execute(_BILLING_ADDRESS, {"tid": tenant_id})).first()
    return ("", False) if row is None else (str(row[0] or "").strip(), bool(row[1]))


async def departed_billing_address(session: AsyncSession, *, tenant_id: UUID) -> str | None:
    """The account's billing address while it belongs to somebody taken off the account."""
    address, departed = await _billing_address(session, tenant_id)
    return address if departed else None


async def account_alert_address(session: AsyncSession, *, tenant_id: UUID) -> str | None:
    """Where an email for one reader of the account goes: its billing address, or its first owner's
    while there is none (sign-ups once left it empty) or it belongs to somebody taken off the
    account. Callers' details must not reach them, and a warning that credit is running out or
    top-ups have ended would reach nobody who can act on it. The address printed on an invoice is
    `organizations.billing_email` itself."""
    address, departed = await _billing_address(session, tenant_id)
    if address and not departed:
        return address
    owner = (await session.execute(_FIRST_OWNER, {"tid": tenant_id})).scalar_one_or_none()
    return str(owner) if owner else None


__all__ = [
    "CALLER_ALERT_PERMISSIONS",
    "account_alert_address",
    "departed_billing_address",
    "stop_alerts_to_address",
    "stop_alerts_to_person",
    "stop_alerts_to_the_departed",
]
