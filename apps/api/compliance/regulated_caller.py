"""Outgoing calls of a finance business ring only from a 1600 number (D-1181).

TRAI's directions of 19 Nov 2025 (RBI, SEBI and PFRDA-regulated entities) and 16 Dec 2025
(IRDAI-regulated entities) order each to move its service and transactional voice calls to
the 1600 series. Every date in them has passed, the last on 15 Mar 2026. After its date an
entity may start no such call from another number, "even with the explicit or inferred
consent of customers", and one that does is treated on complaint as an unregistered
telemarketer. Both are read at source in `docs/evidence/trai-1600-series-2026-12-23.md`.
Neither says anything about calls a business answers.

WHO IT COVERS is a person's judgement: the directions name regulated entities, not trades,
and define neither an insurance agent nor a loan agent. So the business type gives the
starting answer (`regulated_finance` in `whyb_shared/verticals.json`), which is the strict
one because the penalty falls on the client, and an operator who has checked records the
real one with a reason (`organizations.calls_from_1600_only`), either way.

WHAT IS REFUSED is an outgoing call whose number is outside the series. We supply no 1600
number today, so in practice a covered client answers calls and places none; a number in the
series, once one exists, passes with no change here.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import TYPE_CHECKING, Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared import verticals

from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger

if TYPE_CHECKING:
    # Type only: `agents.service` imports this module at import time.
    from apps.api.agents.service import LineDial
    from apps.api.compliance.account_facts import AccountFacts

log = get_logger(__name__)

REGULATED_NUMBER_RULE: Final = "regulated_number_required"
REGULATED_NUMBER_REASON: Final = (
    "Insurance, bank and finance businesses may call out only from a number starting 1600, "
    "and WHYB Voice cannot supply one yet. Incoming calls still work."
)
REGULATED_NUMBER_REMEDIATION: Final = (
    "If no finance or insurance regulator licenses this business, contact us and we will check."
)

#: The series as it is dialled. Not `agents.models.series_for_e164`, whose "160" also holds
#: 1601, the prefix for listed sectors outside finance.
_SERIES_E164: Final = "+911600"

REASON_MAX: Final = 500


@dataclass(frozen=True, slots=True)
class RegulatedCaller:
    """Whether this account's outgoing calls are held to the series, and who said so."""

    #: What the account's business type says on its own.
    by_business_type: bool
    #: An operator's answer, which wins; None while nobody has checked.
    decision: bool | None
    reason: str | None
    decided_at: datetime | None

    @property
    def covered(self) -> bool:
        return self.by_business_type if self.decision is None else self.decision


def regulated_caller_of(row: Sequence[Any]) -> RegulatedCaller:
    """`(vertical_template, calls_from_1600_only, _reason, _set_at)` of a live account."""
    return RegulatedCaller(
        by_business_type=verticals.of(row[0]).regulated_finance,
        decision=row[1],
        reason=row[2],
        decided_at=row[3],
    )


async def _read(session: AsyncSession, *, tenant_id: UUID) -> RegulatedCaller | None:
    row = (
        await session.execute(
            text(
                "SELECT vertical_template, calls_from_1600_only, calls_from_1600_reason, "
                "calls_from_1600_set_at FROM organizations "
                "WHERE id = :tid AND deleted_at IS NULL"
            ),
            {"tid": tenant_id},
        )
    ).first()
    return None if row is None else regulated_caller_of(row)


async def read_regulated_caller(session: AsyncSession, *, tenant_id: UUID) -> RegulatedCaller:
    state = await _read(session, tenant_id=tenant_id)
    if state is None:
        raise ProblemError.not_found("Client")
    return state


async def is_covered(
    session: AsyncSession, *, tenant_id: UUID, facts: AccountFacts | None = None
) -> bool:
    """Whether the account is held to the series. False for an account that is gone: the dial
    gate refuses that by its own name (`account_missing`), so nothing here raises."""
    state = facts.regulated if facts is not None else await _read(session, tenant_id=tenant_id)
    return state is not None and state.covered


async def set_regulated_caller(
    session: AsyncSession, *, tenant_id: UUID, decision: bool | None, reason: str | None
) -> None:
    """Record an operator's answer, or None to follow the business type again. The caller
    writes the audit row, which keeps who decided and every earlier answer."""
    why = " ".join((reason or "").split())
    if decision is not None and not why:
        raise ProblemError(
            kind="validation",
            code="regulated_caller_reason_required",
            title="Say what you checked",
            detail="The reason is kept with the answer.",
            remediation="Add a short reason and save again.",
        )
    await session.execute(
        text(
            "UPDATE organizations SET calls_from_1600_only = :decision, "
            "calls_from_1600_reason = :reason, calls_from_1600_set_at = "
            "CASE WHEN CAST(:decision AS boolean) IS NULL THEN NULL ELSE now() END, "
            "updated_at = now() WHERE id = :tid AND deleted_at IS NULL"
        ),
        {"decision": decision, "reason": why if decision is not None else None, "tid": tenant_id},
    )


def _all_in_series(numbers: Sequence[str]) -> bool:
    return bool(numbers) and all(number.startswith(_SERIES_E164) for number in numbers)


async def account_regulated_blocker(
    session: AsyncSession, *, tenant_id: UUID, facts: AccountFacts | None = None
) -> tuple[str, str] | None:
    """The account's half: covered, and holding no 1600 number at all. A number's `direction`
    is not asked, because an agent may present its own line whatever that says; which number a
    call shows is `regulated_dial_blocker`'s question."""
    if not await is_covered(session, tenant_id=tenant_id, facts=facts):
        return None
    held = (
        await session.execute(
            text(
                "SELECT 1 FROM phone_numbers WHERE released_at IS NULL "
                "AND starts_with(e164, :series) LIMIT 1"
            ),
            {"series": _SERIES_E164},
        )
    ).first()
    return None if held is not None else (REGULATED_NUMBER_RULE, REGULATED_NUMBER_REASON)


async def regulated_dial_blocker(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    agent_id: UUID,
    trial_call: bool = False,
    own_number_attested: bool = False,
    number_id: UUID | None = None,
    campaign_ref: str | None = None,
    line: LineDial | None = None,
    facts: AccountFacts | None = None,
) -> tuple[str, str] | None:
    """The dial gate's question, of the number the call would show, chosen as
    `autodialer.a2p_dial_blocker` chooses it.

    A test call to a phone the owner attested as their own is exempt for that function's
    reason: the business ringing itself is not a call to a customer. Any other test call is
    refused, since it may ring from our shared number, which is in no series.
    """
    if trial_call and own_number_attested:
        return None
    if not await is_covered(session, tenant_id=tenant_id, facts=facts):
        return None
    if not trial_call:
        # Imported here: `agents.service` imports this module at import time.
        from apps.api.agents.service import presented_caller_ids

        presented = await presented_caller_ids(
            session,
            agent_id=agent_id,
            number_id=number_id,
            campaign_ref=campaign_ref,
            through_line=line,
        )
        if _all_in_series(presented):
            return None
    return (REGULATED_NUMBER_RULE, REGULATED_NUMBER_REASON)


async def refuse_number_outside_series(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    presented: Sequence[str],
    facts: AccountFacts | None = None,
) -> None:
    """The same question of the number `dispatch_call` really presents, which the gate may not
    have known. Raised before the intent row, so nothing was seized."""
    if _all_in_series(presented):
        return
    if await is_covered(session, tenant_id=tenant_id, facts=facts):
        log.info("dial_refused_outside_1600", extra={"tenant_id": str(tenant_id)})
        raise ProblemError.business_rule(
            REGULATED_NUMBER_RULE,
            REGULATED_NUMBER_REASON,
            remediation=REGULATED_NUMBER_REMEDIATION,
        )


__all__ = [
    "REASON_MAX",
    "REGULATED_NUMBER_REASON",
    "REGULATED_NUMBER_REMEDIATION",
    "REGULATED_NUMBER_RULE",
    "RegulatedCaller",
    "account_regulated_blocker",
    "is_covered",
    "read_regulated_caller",
    "refuse_number_outside_series",
    "regulated_dial_blocker",
    "set_regulated_caller",
]
