"""Closing an account end to end: one act, whether an operator does it or its owner.

    POST /v1/admin/tenants/{tenant_id}/closure   `admin/closure_routes.py`
    POST /v1/account-closure                     `tenancy/closure_routes.py`

`closure.close_account` writes the rows; this is everything the closing owes around them, in the
caller's transaction: the client's email, the numbers taken off their agents, and the audit row
that says who did it. Both doors call this, so a client who closes gets exactly what one we close
gets: the same 30 days, the same email, the same way back.
"""

from __future__ import annotations

from dataclasses import dataclass
from decimal import Decimal
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.agents.lifecycle import release_account_numbers
from apps.api.billing.plans import IST
from apps.api.billing.service import get_balance, to_paise
from apps.api.compliance.audit import write_audit
from apps.api.core.context import Principal
from apps.api.tenancy import closure, signup_blocks
from apps.workers.account_closure import NOTICE_CLOSED, enqueue_closure_notice


@dataclass(frozen=True, slots=True)
class Closed:
    record: closure.ClosureRecord
    forfeited: Decimal
    #: False when the account was closed already: the first closure stands, and nothing was sent.
    changed: bool


async def forfeitable(session: AsyncSession, tenant_id: UUID) -> Decimal:
    """The unused credit a closing forfeits (D-699); zero for an empty or overdrawn wallet."""
    balance = (await get_balance(session, tenant_id=tenant_id)).amount_inr
    return to_paise(max(balance, Decimal("0")))


async def close_and_tell(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    actor: Principal,
    reason: str,
    grace_days: int = closure.GRACE_DAYS,
    for_abuse: bool = False,
    ip: str | None,
) -> Closed:
    """On the tenant's own session. Does not commit. `for_abuse` (an operator's tick) also keeps
    its owners from opening a new account (`signup_blocks.py`).

    ONE TRANSACTION, and that is not tidiness. A closure that commits with no notice is a client
    discovering from a caller that their account ended; a notice that commits with no closure is
    a client told their business was shut down when it was not.

    The audit row carries the reason verbatim and the deadline, because "who decided to destroy
    this business's records, when, and on what grounds" is the whole question that table answers
    for an act of this size. It carries no address and no phone number (hard rule 6).
    """
    # READ FIRST AND LOCKED, so the notice and the audit row describe a transition rather than
    # a click: `close_account` returns the first closure unchanged, and two concurrent closes
    # that both read "open" would each send the notice.
    before = await closure.read_closure(session, tenant_id=tenant_id, for_update=True)
    forfeited = await forfeitable(session, tenant_id)
    by_owner = actor.realm == "client"
    record = await closure.close_account(
        session,
        tenant_id=tenant_id,
        reason=reason,
        # An operator's id: the column points at `admin_users`. An owner is on the audit row.
        closed_by=None if by_owner else actor.user_id,
        grace_days=grace_days,
    )
    if before.is_closed:
        return Closed(record=record, forfeited=forfeited, changed=False)
    await enqueue_closure_notice(
        session,
        tenant_id=tenant_id,
        event=NOTICE_CLOSED,
        # The IST day (D-709): the client is told which day their records go.
        erase_on=(
            record.erase_after.astimezone(IST).date().isoformat() if record.erase_after else None
        ),
        reason=record.reason,
        erase_now=grace_days == 0,
        by_owner=by_owner,
        unused_credit_inr=forfeited,
    )
    # After the CAS, so only a real transition reaches the carrier. See
    # `agents/lifecycle.release_account_numbers` for why detach and not release.
    numbers = await release_account_numbers(session)
    if for_abuse:
        await signup_blocks.block_owners(session, tenant_id=tenant_id)
    await write_audit(
        session,
        action="tenant.closed",
        actor=actor,
        tenant_id=tenant_id,
        object_type="organization",
        object_id=str(tenant_id),
        ip=ip,
        summary={
            "closed_by": "owner" if by_owner else "operator",
            "for_abuse": for_abuse,
            "reason": record.reason,
            "erase_after": record.erase_after.isoformat() if record.erase_after else None,
            "grace_days": grace_days,
            "numbers_detached": numbers.moved,
            "numbers_not_detached": numbers.failed + numbers.unsupported,
            # Unused credit is not refunded on closure (D-699); recorded here so the amount the
            # client lost is on the audit chain.
            "forfeited_credit_inr": str(forfeited),
        },
    )
    return Closed(record=record, forfeited=forfeited, changed=True)


__all__ = ["Closed", "close_and_tell", "forfeitable"]
