"""The emails about a commitment to a monthly amount, and the month that fell short (D-1326).

`tell_about_commitment` is promised by `billing/commitments` through the outbox in the transaction
that made the step. An offer and an end go to the client's owner; a yes and a no go to every
operator. An offer taken back or answered before the job ran is not announced.

`check_commitment_months` looks each morning at the last month each commitment ended, not only one
that ended yesterday, so a morning the worker was down is made up. Falling short changes no price: a
person of ours calls the client first, so it raises an alarm that is mailed, once for each month.
The audit log remembers which were told: the outbox forgets what it has sent.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any, Final, NoReturn
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing import commitments
from apps.api.billing.commitments import COMMITMENT_NOTICE_JOB, Commitment
from apps.api.billing.display import display_inr, exact_inr
from apps.api.billing.plans import IST
from apps.api.billing.rates import voice_tier_label
from apps.api.billing.service import lock_tenant_credits
from apps.api.compliance.audit import write_audit
from apps.api.core.alerting import alert
from apps.api.core.brand import PRODUCT
from apps.api.core.console_links import CONSOLE_BASE, admin_client_link
from apps.api.core.logging import get_logger
from apps.api.core.owner_text import ist_day
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.transport import EmailPurpose, get_transport
from apps.api.db.session import admin_session, tenant_session
from apps.api.team_alerts.departed import account_alert_address
from apps.workers.call_line_requests import mail_operators
from apps.workers.email_render import OPERATOR_REASON, Email, billing_reason, product_email
from apps.workers.fleet_walk import WalkBudget, resumed_walk

log = get_logger(__name__)

JOB_NAME: Final = COMMITMENT_NOTICE_JOB
CHECK_HOUR: Final = 9
#: A minute no other walk over every client fires in (`tests/job_registration_test.py`).
CHECK_MINUTE: Final = 4
RETRY_BACKOFF_S: Final[tuple[float, ...]] = (60.0, 300.0)

#: The audit row that says a month was told; its `object_id` names the commitment and the month.
MONTH_SHORT_ACTION: Final = "commitment.month_short"

_DIRECTORY: Final = (
    "SELECT id FROM organizations WHERE deleted_at IS NULL AND status <> 'churned' ORDER BY id"
)


def _figures(found: Commitment) -> list[tuple[str, str]]:
    return [
        ("Every month", display_inr(found.monthly_inr)),
        *(
            (voice_tier_label(voice), f"{exact_inr(price)} a minute")
            for voice, price in found.prices.items()
        ),
    ]


def client_email(*, event: str, found: Commitment, business: str, slug: str) -> Email:
    offered = event == "offered"
    lines = (
        ["Add a set amount of credit every month and pay less for each minute."]
        if offered
        else [
            "Credit you buy from now on is at our standard price.",
            "Credit you already bought keeps its price.",
        ]
    )
    return product_email(
        look="agreement",
        subject=f"Your offer from {PRODUCT} is ready" if offered else "Your commitment has ended",
        preheader=lines[0],
        heading="Your offer is ready" if offered else "Your commitment has ended",
        lines=lines,
        facts=[*_figures(found), ("Open until", ist_day(found.open_until))] if offered else [],
        cta="See your offer" if offered else "Open Billing",
        url=f"{CONSOLE_BASE}/c/{slug}/billing" + ("?tab=commitment" if offered else ""),
        reason=billing_reason(business),
    )


def operator_email(*, event: str, found: Commitment, business: str, tenant_id: UUID) -> Email:
    said = "accepted" if event == "accepted" else "said no to"
    line = (
        "Credit they buy from now on is at these prices."
        if event == "accepted"
        else "Their price has not changed. Call them if you want to offer something else."
    )
    return product_email(
        look="team_paid" if event == "accepted" else "team_ask",
        subject=f"{PRODUCT}: {business} {said} your offer",
        preheader=line,
        heading=f"{business} {said} your offer",
        lines=[line],
        facts=_figures(found),
        cta="Open the client",
        url=f"{admin_client_link(tenant_id)}/credits",
        reason=OPERATOR_REASON,
    )


async def _send(address: str, message: Email) -> bool:
    transport = get_transport(EmailPurpose.BILLING)
    # Off the event loop: the SMTP transport is synchronous.
    return await asyncio.to_thread(
        lambda: transport.send(
            to=address, subject=message.subject, body=message.text, html=message.html
        )
    )


def _retry(attempt: int, *, tenant_id: UUID) -> NoReturn:
    """arq 0.28 re-runs a job only for `Retry` (`comp_notices._retry` argues it)."""
    log.warning("commitment_email_failed", extra={"tenant_id": str(tenant_id), "attempt": attempt})
    raise Retry(defer=RETRY_BACKOFF_S[max(min(attempt, len(RETRY_BACKOFF_S)) - 1, 0)])


async def tell_about_commitment(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    commitment_id, event = UUID(str(payload["commitment_id"])), str(payload["event"])
    async with tenant_session(tenant_id) as session:
        org = (
            await session.execute(
                text("SELECT name, slug FROM organizations WHERE id = :tid"), {"tid": tenant_id}
            )
        ).first()
        # By its id: one that ended may already have a new offer after it.
        found = await commitments.latest(session, tenant_id=tenant_id, commitment_id=commitment_id)
        address = await account_alert_address(session, tenant_id=tenant_id)
    if org is None:
        return "no_account"
    if found is None:
        return "moved_on"
    if event == "offered" and found.state(datetime.now(IST).date()) != "offered":
        return "moved_on"
    business, slug = str(org[0]), str(org[1])
    attempt = job_try(ctx)
    if event in ("accepted", "declined"):
        return await mail_operators(
            operator_email(event=event, found=found, business=business, tenant_id=tenant_id),
            attempt=attempt,
            tenant_id=tenant_id,
            request_id=commitment_id,
        )
    message = client_email(event=event, found=found, business=business, slug=slug)
    if address and await _send(address, message):
        log.info("commitment_email_sent", extra={"tenant_id": str(tenant_id), "event": event})
        return "sent"
    if address and attempt < WORKER_MAX_TRIES:
        _retry(attempt, tenant_id=tenant_id)
    alert(
        "WORKER_DELIVERY",
        "commitment_email_undelivered",
        detail=f"The client was not emailed about their commitment ({event}). "
        + ("Our mail was not accepted." if address else "The account has no address.")
        + " Their Billing page shows it. Tell them yourself.",
        tenant_id=str(tenant_id),
    )
    return "undelivered"


_TOLD_SQL: Final = (
    "SELECT 1 FROM audit_log WHERE tenant_id = :tid AND action = :action AND object_id = :month "
    "LIMIT 1"
)


async def _tell_if_short(session: AsyncSession, *, tenant_id: UUID, at: datetime) -> bool:
    """Alarm the last month that ended, if it ended short and nobody was told. True when it did."""
    state, found = await commitments.in_force(session, tenant_id=tenant_id, at=at)
    if state != "active" or found is None or found.accepted_at is None:
        return False
    accepted_on = found.accepted_at.astimezone(IST).date()
    ended_on = commitments.month_holding(accepted_on, at.astimezone(IST).date()).first - timedelta(
        days=1
    )
    if ended_on < accepted_on:
        return False
    # Two runs at once take turns here, so the second sees what the first told.
    await lock_tenant_credits(session, tenant_id)
    month = commitments.month_holding(accepted_on, ended_on)
    added = await commitments.added_in(session, tenant_id=tenant_id, month=month)
    if added >= found.monthly_inr:
        return False
    told = f"{found.commitment_id}:{month.last.isoformat()}"
    asked = {"tid": tenant_id, "action": MONTH_SHORT_ACTION, "month": told}
    if await session.scalar(text(_TOLD_SQL), asked) is not None:
        return False
    await write_audit(
        session,
        action=MONTH_SHORT_ACTION,
        actor_type="system",
        tenant_id=tenant_id,
        object_type="commitment",
        object_id=told,
    )
    alert(
        "CORE_LOGIC",
        "commitment_month_short",
        detail=f"A client added {exact_inr(added)} of the {exact_inr(found.monthly_inr)} it "
        f"committed to between {ist_day(month.first)} and {ist_day(month.last)}. Its price "
        "has not changed: call them, then keep or end the commitment on their Money page.",
        tenant_id=str(tenant_id),
    )
    return True


async def check_commitment_months(ctx: dict[str, Any]) -> str:
    """Say which commitments ended their month short of the amount agreed."""
    del ctx
    at = datetime.now(UTC)
    async with admin_session() as directory:
        tenants = [UUID(str(row[0])) for row in (await directory.execute(text(_DIRECTORY))).all()]
    short = failed = probed = 0
    async for tenant_id in resumed_walk("commitment_months", tenants, WalkBudget()):
        probed += 1
        try:
            async with tenant_session(tenant_id) as session:
                short += await _tell_if_short(session, tenant_id=tenant_id, at=at)
        except Exception as exc:
            failed += 1
            log.error(
                "commitment_month_tenant_failed",
                extra={"tenant_id": str(tenant_id), "error": type(exc).__name__},
            )
    if failed or probed < len(tenants):
        alert(
            "WORKER_TERMINAL",
            "commitment_months_incomplete",
            detail=f"{failed} account(s) failed and {len(tenants) - probed} were not reached, so a "
            "commitment that ended its month short may not be told yet. Tomorrow's run looks at "
            "them again.",
        )
    return f"short:{short} failed:{failed}"


__all__ = [
    "CHECK_HOUR",
    "CHECK_MINUTE",
    "JOB_NAME",
    "check_commitment_months",
    "client_email",
    "operator_email",
    "tell_about_commitment",
]
