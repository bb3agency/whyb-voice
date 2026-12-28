"""The code that proves a new billing address is read (D-1232, `tenancy/billing_address`)."""

from __future__ import annotations

import asyncio
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from whyb_shared.backoff import ladder_delay_s

from apps.api.core.alerting import alert
from apps.api.core.brand import PRODUCT
from apps.api.core.logging import get_logger
from apps.api.core.owner_text import shown_or
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.transport import EmailPurpose, get_transport
from apps.api.db.session import tenant_session
from apps.api.tenancy import billing_address
from apps.workers.email_render import Email, product_email

log = get_logger(__name__)

#: Someone is looking at a screen for it, so the auth email's ladder.
RETRY_BACKOFF_S: Final[tuple[float, ...]] = (10.0, 30.0)
_MINUTES: Final = int(billing_address.CODE_TTL.total_seconds() // 60)


def compose_code(business: str, code: str) -> Email:
    return product_email(
        look="sign_in",
        subject="Your code for the billing address",
        preheader="Enter this code to use this address for billing.",
        heading="Confirm this billing address",
        lines=[
            f"An owner of {business} asked to use this address for its invoices, receipts and "
            "account emails.",
            "Enter this code in Settings to start using it.",
        ],
        code=(code, f"Works for {_MINUTES} minutes"),
        note="Not you? You can ignore this email. Nothing changes without the code.",
        reason=f"You got this because an owner of {business} entered this address on {PRODUCT}.",
    )


async def send_billing_address_code(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    attempt = job_try(ctx)
    tenant_id = UUID(str(payload["tenant_id"]))
    code = str(payload.get("code") or "")
    # The address is read back rather than carried, so a code overtaken by a later one, or used
    # already, is not mailed.
    pending = await billing_address.code_is_current(tenant_id, code) if code else None
    if pending is None:
        return "not_needed"
    async with tenant_session(tenant_id) as session:
        name = await session.scalar(
            text("SELECT name FROM organizations WHERE id = :tid"), {"tid": tenant_id}
        )
    email = compose_code(shown_or(name, "your business"), code)
    transport = get_transport(EmailPurpose.SECURITY)
    # Synchronous socket I/O, off the loop (`notifications._send_email`).
    delivered = await asyncio.to_thread(
        transport.send,
        to=pending.address,
        subject=email.subject,
        body=email.text,
        html=email.html,
    )
    if delivered:
        log.info("billing_address_code_sent", extra={"tenant_id": str(tenant_id)})
        return "sent"
    log.warning(
        "billing_address_code_undelivered",
        extra={"tenant_id": str(tenant_id), "attempt": attempt},
    )
    if attempt < WORKER_MAX_TRIES:
        raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt))
    alert(
        "WORKER_DELIVERY",
        "billing_address_code_exhausted",
        detail=f"the code for a new billing address was undelivered after {attempt} attempt(s)",
        tenant_id=str(tenant_id),
    )
    return f"exhausted after {attempt}"


__all__ = ["compose_code", "send_billing_address_code"]
