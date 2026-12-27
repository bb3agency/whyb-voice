"""What one dial's gate reads of the account, read once.

The gate asks several questions of the same two rows: is the account stopped, which plan tier pays
its calls, is it held to the 1600 series, is it on a free trial. Each used to read them for itself,
and the dial that followed read them again, up to four times a call.

FOR ONE DIAL, IN ONE TRANSACTION. Whoever opens the dial's transaction reads this and hands it to
the gate and to the dial; it is never kept for the next contact, whose own read is the one that
stops it. What must be fresh at the dial is not in here: the do-not-call list, the consent, the
balance, the spend cap, the switches and the calls going on are each read where they are asked.
"""

from __future__ import annotations

from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.trials import TrialState, read_trial
from apps.api.compliance.regulated_caller import RegulatedCaller, regulated_caller_of
from apps.api.tenancy.models import DEFAULT_PLAN_TIER


@dataclass(frozen=True, slots=True)
class AccountFacts:
    tenant_id: UUID
    #: None when the session sees no such account: every reader refuses or falls back as it does
    #: for a row it cannot see.
    status: str | None
    deleted_at: datetime | None
    plan_tier: str
    regulated: RegulatedCaller | None
    #: The account's newest trial, whatever became of it.
    trial: TrialState | None

    def of(self, tenant_id: UUID) -> AccountFacts:
        """These facts, refused for any other account."""
        if tenant_id != self.tenant_id:
            raise ValueError("the facts of one account were handed to another account's dial")
        return self


async def read_account_facts(session: AsyncSession, *, tenant_id: UUID) -> AccountFacts:
    row = (
        await session.execute(
            text(
                "SELECT status, deleted_at, plan_tier, vertical_template, calls_from_1600_only, "
                "calls_from_1600_reason, calls_from_1600_set_at FROM organizations WHERE id = :tid"
            ),
            {"tid": tenant_id},
        )
    ).first()
    trial = await read_trial(session, tenant_id=tenant_id)
    if row is None:
        return AccountFacts(tenant_id, None, None, DEFAULT_PLAN_TIER, None, trial)
    return AccountFacts(
        tenant_id=tenant_id,
        status=str(row[0]),
        deleted_at=row[1],
        plan_tier=str(row[2] or DEFAULT_PLAN_TIER),
        regulated=regulated_caller_of(row[3:7]) if row[1] is None else None,
        trial=trial,
    )


__all__ = ["AccountFacts", "read_account_facts"]
