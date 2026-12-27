"""An owner changes the address their account's billing goes to (D-1232).

`organizations.billing_email` is printed on every invoice from then on (one already issued never
changes) and is where the account is told about its credit, its payments and its closing. So it is
used only once the new mailbox has shown it is read: a six-digit code goes to it, and nothing about
the account changes until an owner enters that code.

THE CHANGE BEING PROVED LIVES IN REDIS, NOT IN A COLUMN. It lasts half an hour, belongs to nobody
once it is over, and losing it costs the owner one more code. The number of wrong codes is counted
there too, so a refused request does not take its count back with its transaction.

An operator's correction (`admin/routes.edit_tenant`) tells the same people through
`tell_about_change`.
"""

from __future__ import annotations

import hmac
import json
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from redis.exceptions import RedisError
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.authn import codes
from apps.api.compliance.audit import write_audit
from apps.api.core.context import Principal
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.redis import get_redis
from apps.api.notifications import email_events
from apps.api.reliability.service import enqueue_outbox
from apps.api.team_alerts.departed import departed_billing_address
from apps.workers.account_closure import NOTICE_JOB, enqueue_notice_address_changed

log = get_logger(__name__)

#: The worker job (`apps/workers/billing_address_code.py`).
CODE_JOB: Final = "send_billing_address_code"
CODE_TTL: Final = timedelta(minutes=30)
CODE_MAX_ATTEMPTS: Final = 5
RESEND_WAIT: Final = timedelta(seconds=60)
#: Each code is an email to an address somebody typed, sent from our domain.
MAX_CODES_PER_HOUR: Final = 5

CHANGED_AUDIT: Final = "organization.billing_email_changed"
#: Beside the change, at the same instant: the new mailbox was shown to be read. What an operator
#: types has no such row (`email_events.confirmed_addresses`).
PROVED_AUDIT: Final = email_events.BILLING_ADDRESS_PROVED

_PREFIX: Final = "whyb:billing-address"


@dataclass(frozen=True, slots=True)
class Pending:
    """An address waiting for the code that was sent to it."""

    address: str
    sent_at: datetime

    @property
    def expires_at(self) -> datetime:
        return self.sent_at + CODE_TTL


@dataclass(frozen=True, slots=True)
class BillingAddress:
    address: str | None
    #: Why our emails to it do not arrive, in the provider's word, or None when they do.
    blocked: str | None
    #: It belongs to somebody who was taken off the account.
    left_the_team: bool
    pending: Pending | None


def _key(tenant_id: UUID, what: str) -> str:
    return f"{_PREFIX}:{what}:{tenant_id}"


def _domain(tenant_id: UUID, address: str) -> str:
    """The address is inside the code's hash, so a code sent to one address proves no other."""
    return f"whyb/billing-address/v1/{tenant_id}/{address.lower()}"


def _unavailable(exc: Exception) -> ProblemError:
    log.warning("billing_address_store_unavailable", extra={"error": type(exc).__name__})
    return ProblemError(
        kind="transient",
        code="billing_address_unavailable",
        title="Try again in a moment",
        detail="We could not check that just now. Nothing was changed.",
    )


async def _held(tenant_id: UUID) -> tuple[Pending, bytes] | None:
    try:
        raw = await get_redis().get(_key(tenant_id, "pending"))
    except (RedisError, OSError) as exc:
        raise _unavailable(exc) from exc
    if not raw:
        return None
    body: dict[str, Any] = json.loads(raw)
    return (
        Pending(address=body["address"], sent_at=datetime.fromisoformat(body["sent_at"])),
        bytes.fromhex(body["code"]),
    )


async def pending_change(tenant_id: UUID) -> Pending | None:
    held = await _held(tenant_id)
    return held[0] if held else None


async def code_is_current(tenant_id: UUID, code: str) -> Pending | None:
    """The address this code was cut for, while it is still the latest one asked for."""
    held = await _held(tenant_id)
    if held is None:
        return None
    pending, stored = held
    candidates = codes.code_fingerprints(code.strip(), domain=_domain(tenant_id, pending.address))
    return pending if any(hmac.compare_digest(stored, c) for c in candidates) else None


async def _current(session: AsyncSession, tenant_id: UUID, *, lock: bool = False) -> str | None:
    row = (
        await session.execute(
            text(
                "SELECT billing_email FROM organizations WHERE id = :tid AND deleted_at IS NULL"
                + (" FOR NO KEY UPDATE" if lock else "")
            ),
            {"tid": tenant_id},
        )
    ).first()
    if row is None:
        raise ProblemError.not_found("Account")
    return str(row[0]).strip() or None if row[0] is not None else None


async def read(session: AsyncSession, *, tenant_id: UUID) -> BillingAddress:
    address = await _current(session, tenant_id)
    blocked = await email_events.blocked_among(session, [address] if address else [])
    return BillingAddress(
        address=address,
        blocked=blocked[0].state if blocked else None,
        left_the_team=address is not None
        and await departed_billing_address(session, tenant_id=tenant_id) is not None,
        pending=await pending_change(tenant_id),
    )


async def _send_code(session: AsyncSession, *, tenant_id: UUID, address: str) -> Pending:
    """Hold this address with a new code, and promise the email that carries it."""
    code = codes.new_otp_code()
    pending = Pending(address=address, sent_at=datetime.now(UTC))
    ttl = int(CODE_TTL.total_seconds())
    try:
        redis = get_redis()
        wait = int(RESEND_WAIT.total_seconds())
        if not await redis.set(_key(tenant_id, "just-sent"), "1", nx=True, ex=wait):
            raise ProblemError.conflict(
                "billing_code_just_sent",
                "A code was sent a moment ago.",
                remediation="Wait a minute, check spam, then ask for another.",
            )
        sent = int(await redis.incr(_key(tenant_id, "sent")))
        if sent == 1:
            await redis.expire(_key(tenant_id, "sent"), 3600)
        if sent > MAX_CODES_PER_HOUR:
            raise ProblemError.conflict(
                "billing_codes_too_many",
                "You have asked for many codes in the last hour.",
                remediation="Wait an hour, then try again.",
            )
        fingerprint = codes.code_fingerprint(code, domain=_domain(tenant_id, address))
        await redis.set(
            _key(tenant_id, "pending"),
            json.dumps(
                {
                    "address": address,
                    "sent_at": pending.sent_at.isoformat(),
                    "code": fingerprint.hex(),
                }
            ),
            ex=ttl,
        )
        await redis.delete(_key(tenant_id, "wrong"))
    except (RedisError, OSError) as exc:
        raise _unavailable(exc) from exc
    # The code rides in the outbox payload, forgotten when the job is queued
    # (`reliability.service.SCRUB_AT_PUBLISH_JOBS`).
    await enqueue_outbox(session, job=CODE_JOB, payload={"tenant_id": str(tenant_id), "code": code})
    return pending


async def ask(session: AsyncSession, *, tenant_id: UUID, address: str) -> Pending:
    """Send the new address its code. Nothing about the account changes yet."""
    address = address.strip()
    current = await _current(session, tenant_id)
    if current is not None and current.lower() == address.lower():
        raise ProblemError.business_rule(
            "billing_address_same", "Your billing emails already go to this address."
        )
    # A code to an address we have stopped sending to would never leave.
    await email_events.send_again(session, tenant_id=tenant_id, address=address)
    return await _send_code(session, tenant_id=tenant_id, address=address)


async def ask_again(session: AsyncSession, *, tenant_id: UUID) -> Pending:
    pending = await pending_change(tenant_id)
    if pending is None:
        raise _expired()
    return await _send_code(session, tenant_id=tenant_id, address=pending.address)


def _expired() -> ProblemError:
    return ProblemError.business_rule(
        "billing_code_expired",
        "That code is no longer valid.",
        remediation="Enter the new address again to get a new code.",
    )


async def _proved(tenant_id: UUID, code: str) -> Pending:
    """The pending address, once this code is right. A wrong one is counted, and the last wrong
    one ends the change."""
    held = await _held(tenant_id)
    if held is None:
        raise _expired()
    try:
        # Counted before it is compared: guesses sent at once cannot share one count.
        tries = int(await get_redis().incr(_key(tenant_id, "wrong")))
        if tries == 1:
            await get_redis().expire(_key(tenant_id, "wrong"), int(CODE_TTL.total_seconds()))
        if tries > CODE_MAX_ATTEMPTS:
            await get_redis().delete(_key(tenant_id, "pending"))
            raise ProblemError.business_rule(
                "billing_code_used_up",
                "Too many wrong codes were entered.",
                remediation="Enter the new address again to get a new code.",
            )
    except (RedisError, OSError) as exc:
        raise _unavailable(exc) from exc
    pending = await code_is_current(tenant_id, code)
    if pending is None:
        raise ProblemError(
            kind="validation",
            code="billing_code_wrong",
            title="That code is not right",
            detail="Check the latest email we sent to the new address and enter its six digits.",
        )
    return pending


async def confirm(
    session: AsyncSession, *, tenant_id: UUID, code: str, actor: Principal, ip: str | None
) -> None:
    """Use the new address, once its code is entered."""
    pending = await _proved(tenant_id, code)
    previous = await _current(session, tenant_id, lock=True)
    if previous is None or previous.lower() != pending.address.lower():
        await session.execute(
            text(
                "UPDATE organizations SET billing_email = :new, updated_at = now() WHERE id = :tid"
            ),
            {"new": pending.address, "tid": tenant_id},
        )
        for action in (CHANGED_AUDIT, PROVED_AUDIT):
            await write_audit(
                session,
                action=action,
                actor=actor,
                tenant_id=tenant_id,
                object_type="organization",
                object_id=str(tenant_id),
                ip=ip,
            )
        await tell_about_change(session, tenant_id=tenant_id, previous=previous, actor=actor, ip=ip)
    try:
        await get_redis().delete(_key(tenant_id, "pending"), _key(tenant_id, "wrong"))
    except (RedisError, OSError) as exc:
        # The address is used; the code runs out by itself and would change nothing.
        log.warning("billing_address_code_left", extra={"error": type(exc).__name__})


async def _pending_account_notices(session: AsyncSession, *, tenant_id: UUID) -> int:
    """How many of this account's notices are queued and will go to the new address.

    Exactly the rows that find their address when they are sent: one that carries `to` (the
    address-change notice itself) is moved by nothing. `outbox_messages` has no tenant policy
    (`db/registry.py` has the argument), so the tenant is matched inside the payload.
    """
    return int(
        await session.scalar(
            text(
                "SELECT count(*) FROM outbox_messages "
                "WHERE job = :job AND status = 'pending' "
                "  AND payload ->> 'tenant_id' = :tid "
                "  AND coalesce(payload ->> 'to', '') = ''"
            ),
            {"job": NOTICE_JOB, "tid": str(tenant_id)},
        )
        or 0
    )


async def tell_about_change(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    previous: str | None,
    actor: Principal,
    ip: str | None,
) -> int:
    """Tell the replaced address it was replaced. Returns how many notices already queued now go
    to the new one, recorded as a fact of its own beside the change."""
    retargeted = await _pending_account_notices(session, tenant_id=tenant_id)
    if retargeted:
        await write_audit(
            session,
            action="organization.queued_notices_retargeted",
            actor=actor,
            tenant_id=tenant_id,
            object_type="organization",
            object_id=str(tenant_id),
            ip=ip,
            summary={"pending": retargeted},
        )
    if previous:
        await enqueue_notice_address_changed(session, tenant_id=tenant_id, to=previous)
    return retargeted


__all__ = [
    "CHANGED_AUDIT",
    "CODE_JOB",
    "CODE_TTL",
    "PROVED_AUDIT",
    "BillingAddress",
    "Pending",
    "ask",
    "ask_again",
    "code_is_current",
    "confirm",
    "pending_change",
    "read",
    "tell_about_change",
]
