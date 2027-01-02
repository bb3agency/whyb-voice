"""The phone company's answer on a client's documents, told to the client where nothing is its to do
(`campaigns/papers_news`): approved while we get the number for it, not approved while we look into
it, or held. Email and bell to the account's owners, WhatsApp to an owner who agreed to it. The
answer is read again when it is sent, so one that changed meanwhile is not announced.
"""

from __future__ import annotations

import asyncio
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from whyb_shared.backoff import ladder_delay_s

from apps.api.campaigns.new_numbers import Journey, read_journey
from apps.api.campaigns.papers_news import PAPERS_NEWS_JOB
from apps.api.core.alerting import alert
from apps.api.core.email_layout import LookName, Tone
from apps.api.core.logging import get_logger
from apps.api.core.queue import job_try
from apps.api.core.transport import EmailPurpose, get_transport
from apps.api.db.session import tenant_session
from apps.api.notifications.preferences import post_bell
from apps.api.ops.admin_warnings import send_whatsapp
from apps.workers.account_closure import account_recipients
from apps.workers.auth_email import CONSOLE_BASE
from apps.workers.email_render import account_reason, product_email
from apps.workers.whatsapp import resolve_destination

log = get_logger(__name__)

JOB_NAME: Final = PAPERS_NEWS_JOB
_RETRY_S: Final = (60.0, 300.0, 900.0)
#: What the documents were sent for, as the WhatsApp message says it.
FOR_A_NUMBER: Final = "Your phone number"
ACCEPTED: Final = "Accepted"
NOT_ACCEPTED: Final = "Not accepted"
_RESULT: Final = {
    "accepted": ACCEPTED,
    "rejected": NOT_ACCEPTED,
    "suspended": "On hold",
    "expired": "No longer valid",
}


async def whatsapp_answer(
    tenant_id: UUID, *, result: str, business: str, do: str, sent_for: str = FOR_A_NUMBER
) -> bool:
    """The result of the documents a client sent, to an owner who agreed to WhatsApp. One try: the
    email says the same and is tried again."""
    async with tenant_session(tenant_id) as session:
        destination = await resolve_destination(session, tenant_id)
    if destination is None or destination.opt_in_at is None:
        return False
    try:
        sent = await send_whatsapp(
            destination, "documents_result", (business, sent_for, result, do)
        )
    except Exception as exc:
        log.warning(
            "documents_whatsapp_failed",
            extra={"tenant_id": str(tenant_id), "error": type(exc).__name__},
        )
        return False
    return sent.delivered


#: `(look, tag, subject, lines, button, what WhatsApp says to do)`
_Words = tuple[LookName, tuple[str, Tone], str, list[str], str, str]


def compose(status: str, journey: Journey) -> _Words | None:
    """What this answer means for a client with nothing to press; None once that is not so."""
    application = journey.application
    if application is None or application.status != status:
        return None
    if journey.new_numbers and status != "suspended":
        # With a number already, only a hold is news: every call out is refused under it.
        return None
    if status == "accepted":
        if journey.buys_for_itself:
            return None
        return (
            "number",
            ("Approved", "brand"),
            "Your business is approved",
            [
                "You can now have a phone number in your business's own name.",
                "We are getting it for you, and write when it is yours.",
            ],
            "See where it stands",
            "Nothing now. We are getting your number",
        )
    if status == "rejected":
        if journey.step == "certificate":
            return None
        return (
            "check",
            ("Not approved yet", "warn"),
            "Your phone number is not approved yet",
            [
                "We sent your papers for approval, and they were not accepted.",
                "Our team is looking at why, and will contact you.",
            ],
            "See where it stands",
            "Nothing now. Our team will contact you",
        )
    return (
        "check",
        ("On hold", "warn"),
        "Your phone number approval is on hold",
        [
            "Our team is sorting it out, and will contact you.",
            "There is nothing for you to send now.",
        ],
        "See where it stands",
        "Nothing now. Our team will contact you",
    )


async def tell_of_number_papers(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id, status = UUID(str(payload["tenant_id"])), str(payload["status"])
    async with tenant_session(tenant_id) as session:
        if not await session.scalar(
            text("SELECT 1 FROM organizations WHERE id = :tid AND deleted_at IS NULL"),
            {"tid": tenant_id},
        ):
            return "no_account"
        journey = await read_journey(session, tenant_id=tenant_id)
        words = compose(status, journey)
        if words is None:
            return "superseded"
        look, tag, subject, lines, button, do = words
        assert journey.application is not None
        await post_bell(
            session,
            tenant_id=tenant_id,
            kind="numbers",
            dedupe_key=f"number-papers:{status}:{journey.application.sent_at.isoformat()}",
            title=subject,
            detail=lines[-1],
            href="/phone-number",
        )
        recipients = await account_recipients(session, tenant_id=tenant_id)
    first = job_try(ctx) == 1
    delivered = 0
    message = product_email(
        look=look,
        tag=tag,
        subject=subject,
        preheader=lines[0],
        heading=subject,
        lines=lines,
        cta=button,
        url=f"{CONSOLE_BASE}/c/{journey.slug}/phone-number",
        reason=account_reason(journey.client),
    )
    if first:
        # Before the email and once: a mail outage must not keep it back, nor a retry repeat it.
        await whatsapp_answer(tenant_id, result=_RESULT[status], business=journey.client, do=do)
    if not recipients:
        alert("WORKER_DELIVERY", "new_number_notice_no_address", tenant_id=str(tenant_id))
        return "no_address"
    transport = get_transport(EmailPurpose.NOTIFICATIONS)
    for address in recipients:
        delivered += bool(
            await asyncio.to_thread(
                transport.send, to=address, subject=subject, body=message.text, html=message.html
            )
        )
    # Retried only when nobody got it: a retry after a partial send mails twice.
    if not delivered:
        raise Retry(defer=ladder_delay_s(_RETRY_S, job_try(ctx)))
    log.info(
        "number_papers_told",
        extra={"tenant_id": str(tenant_id), "status": status, "delivered": delivered},
    )
    return "sent"


__all__ = [
    "ACCEPTED",
    "FOR_A_NUMBER",
    "JOB_NAME",
    "NOT_ACCEPTED",
    "compose",
    "tell_of_number_papers",
    "whatsapp_answer",
]
