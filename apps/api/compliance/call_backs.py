"""Can this account ring anybody back? One answer for every place that promises it.

A call-back is a promise to a person, so an account whose calls are refused by a rule that no
waiting lifts must not make one: a free trial places test calls only (D-697), and a finance
business may start no call without a 1600 number (D-1181). What the agent is told it may offer,
the booking tool it is given, the tool itself, the after-call reading and a hand-over that
reached nobody all ask here, so none of them promises what the dial gate will refuse.

A shortage of credit, an unverified business or a halt is not here: each can be put right before
the promised time, and the gate asks about them then.
"""

from __future__ import annotations

from dataclasses import dataclass
from typing import Final
from uuid import UUID

from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.compliance.account_facts import AccountFacts
from apps.api.compliance.regulated_caller import REGULATED_NUMBER_RULE, account_regulated_blocker
from apps.api.compliance.trial_access import (
    TRIAL_CALLBACK_RULE,
    TRIAL_CALLBACK_SAY,
    restricting_trial,
)

#: What the agent of a business that may not call out is told when it tries to book one.
NO_CALLS_OUT_SAY: Final = (
    "You could NOT book a call-back: this business cannot place calls. Do NOT promise a "
    "call-back or a time. Tell the caller the business will get back to them, then carry on "
    "helping."
)


@dataclass(frozen=True, slots=True)
class CallBacksOff:
    rule: str
    #: What the agent is told, mid-call.
    say: str


async def call_backs_off(
    session: AsyncSession, *, tenant_id: UUID, facts: AccountFacts | None = None
) -> CallBacksOff | None:
    """Why this account can ring nobody back, or None when it can."""
    if await restricting_trial(session, tenant_id=tenant_id, facts=facts) is not None:
        return CallBacksOff(TRIAL_CALLBACK_RULE, TRIAL_CALLBACK_SAY)
    if await account_regulated_blocker(session, tenant_id=tenant_id, facts=facts) is not None:
        return CallBacksOff(REGULATED_NUMBER_RULE, NO_CALLS_OUT_SAY)
    return None


async def republish_if_changed(
    session: AsyncSession, *, tenant_id: UUID, before: CallBacksOff | None
) -> None:
    """After a write that can move the answer: what an agent may offer is in its published
    instructions and tools, so its live agents are brought to it, in the caller's transaction."""
    after = await call_backs_off(session, tenant_id=tenant_id)
    if (before is None) == (after is None):
        return
    # Imported here: the agents package imports this module.
    from apps.api.agents.live_apply import queue_live_apply

    await queue_live_apply(session, scope="tenant", tenant_id=tenant_id, reason="call_backs")


__all__ = ["NO_CALLS_OUT_SAY", "CallBacksOff", "call_backs_off", "republish_if_changed"]
