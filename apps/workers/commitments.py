"""The emails about a commitment to a monthly amount, and the month that fell short (D-1326).

`tell_about_commitment` is promised by `billing/commitments` through the outbox in the transaction
that made the step. An offer and an end go to the client's owner; a yes and a no go to every
operator. An offer taken back or answered before the job ran is not announced.

`check_commitment_months` looks each morning at the commitments whose month ended yesterday. Falling
short changes no price: a person of ours calls the client first, so it raises an alarm that is
mailed.
"""

from __future__ import annotations

import asyncio
from datetime import UTC, datetime, timedelta
from typing import Any, Final, NoReturn
from uuid import UUID

from arq import Retry
from sqlalchemy import text

from apps.api.billing import commitments
from apps.api.billing.commitments import COMMITMENT_NOTICE_JOB, Commitment
from apps.api.billing.display import display_inr, exact_inr
from apps.api.billing.plans import IST
from apps.api.billing.rates import voice_tier_label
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

log = get_logger(__name__)

JOB_NAME: Final = COMMITMENT_NOTICE_JOB
CHECK_HOUR: Final = 9
#: A minute no other walk over every client fires in (`tests/job_registration_test.py`).
CHECK_MINUTE: Final = 4
RETRY_BACKOFF_S: Final[tuple[float, ...]] = (60.0, 300.0)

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


async def check_commitment_months(ctx: dict[str, Any]) -> str:
    """Say which commitments ended their month short of the amount agreed."""
    del ctx
    at = datetime.now(UTC)
    yesterday = at.astimezone(IST).date() - timedelta(days=1)
    async with admin_session() as directory:
        tenants = [UUID(str(row[0])) for row in (await directory.execute(text(_DIRECTORY))).all()]
    short = 0
    for tenant_id in tenants:
        async with tenant_session(tenant_id) as session:
            state, found = await commitments.in_force(session, tenant_id=tenant_id, at=at)
            if state != "active" or found is None or found.accepted_at is None:
                continue
            accepted_on = found.accepted_at.astimezone(IST).date()
            month = commitments.month_holding(accepted_on, yesterday)
            # Accepted this morning, it had no month yet: the one that "ended" is before it began.
            if yesterday < accepted_on or month.last != yesterday:
                continue
            added = await commitments.added_in(session, tenant_id=tenant_id, month=month)
        if added >= found.monthly_inr:
            continue
        short += 1
        alert(
            "CORE_LOGIC",
            "commitment_month_short",
            detail=f"A client added {exact_inr(added)} of the {exact_inr(found.monthly_inr)} it "
            f"committed to between {ist_day(month.first)} and {ist_day(month.last)}. Its price "
            "has not changed: call them, then keep or end the commitment on their Money page.",
            tenant_id=str(tenant_id),
        )
    return f"short:{short}"


__all__ = [
    "CHECK_HOUR",
    "CHECK_MINUTE",
    "JOB_NAME",
    "check_commitment_months",
    "client_email",
    "operator_email",
    "tell_about_commitment",
]
