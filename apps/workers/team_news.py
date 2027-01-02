"""Tell every operator what happened with a client: it signed up, it paid, its payment dispute
ended, or its documents were not taken where its phone number is rented. By email; a payment and the
documents also by WhatsApp to each admin who switched that on for the warnings
(`ops/admin_warnings`).

Promised by `admin/team_news` through the outbox. Every live super admin and admin is told, as they
are of a client's request (`workers/call_line_requests.mail_operators`, which also decides when a
send is tried again). Logs carry ids only (hard rule 6).
"""

from __future__ import annotations

from datetime import datetime
from decimal import Decimal
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from whyb_shared import verticals

from apps.api.admin.team_news import TEAM_NEWS_JOB
from apps.api.billing.display import display_inr
from apps.api.billing.trials import USED_BEFORE_REASON, read_trial
from apps.api.campaigns.new_numbers import Journey, read_journey
from apps.api.campaigns.papers_news import Contact, owner_contact
from apps.api.core.brand import PRODUCT
from apps.api.core.console_links import (
    admin_client_link,
    admin_new_numbers_link,
    admin_payments_link,
)
from apps.api.core.logging import get_logger
from apps.api.core.owner_text import ist_moment
from apps.api.core.queue import job_try
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.ops.admin_warnings import TemplateKey, everybody, send_whatsapp
from apps.workers.call_line_requests import mail_operators
from apps.workers.email_render import OPERATOR_REASON, Email, product_email
from apps.workers.new_numbers import spoken as spoken_number
from apps.workers.whatsapp import Destination

log = get_logger(__name__)

JOB_NAME: Final = TEAM_NEWS_JOB
#: Past this many sign-ups in an India day the rest are read on the Clients page: a program that
#: signs up must not fill our mailboxes and hide the alarms in them.
SIGN_UP_EMAILS_A_DAY: Final = 20
#: The phone company's reason in a WhatsApp message; the email has it whole.
_REASON_MOST: Final = 200

_OUTCOMES: Final[dict[str, str]] = {
    "won": "The bank decided for us: the payment stands.",
    "lost": "The bank decided for the payer: the payment goes back to them.",
    "closed": "The bank closed the dispute. The payment stands.",
}


def signed_up_email(
    *, business: str, trade: str, on_trial: bool, tenant_id: UUID, last_today: bool
) -> Email:
    lines = [
        f"{business} has just signed up."
        if on_trial
        else f"{business} has just signed up. Its owner had their free trial with another "
        "business, so it starts with credit."
    ]
    if last_today:
        lines.append(
            f"That is {SIGN_UP_EMAILS_A_DAY} today, so no more emails about it until tomorrow. "
            "The Clients page lists them all."
        )
    return product_email(
        look="team_client",
        subject=f"{PRODUCT}: {business} signed up",
        preheader=lines[0],
        heading=f"{business} signed up",
        lines=lines,
        facts=[("Type of business", trade), ("Free trial", "Started" if on_trial else "None")],
        cta="Open the client",
        url=admin_client_link(tenant_id),
        reason=OPERATOR_REASON,
    )


#: What happened to a client's documents: the heading, the first line, the WhatsApp value.
_PAPERS: Final[dict[str, tuple[str, str, str]]] = {
    "rejected": (
        "KYC turned down",
        "Plivo did not accept its documents, so it cannot have a number yet.",
        "Plivo turned down its documents",
    ),
    "suspended": (
        "KYC suspended",
        "Plivo suspended its documents. Its calls out are held until you clear it.",
        "Plivo suspended its documents",
    ),
    "expired": (
        "KYC has lapsed",
        "Plivo no longer holds its documents, so they have to be sent again.",
        "Its documents lapsed at Plivo",
    ),
    "not_filed": (
        "KYC could not be sent",
        "Its documents could not be sent to Plivo, and are not tried again by themselves.",
        "Its documents could not be sent to Plivo",
    ),
}


def papers_trouble_email(
    *, journey: Journey, status: str, contact: Contact | None, tenant_id: UUID
) -> Email:
    heading, line, _ = _PAPERS[status]
    application = journey.application
    told = (
        "We asked the client for a fresh certificate."
        if journey.step == "certificate"
        else "The client has not been told: this one is ours to put right."
        if status == "not_filed"
        else "We told the client, and that our team will contact them."
    )
    facts = [
        ("Reason given", (application.note if application else None) or "None was given."),
        ("Owner", (contact.name if contact else None) or "Not on file"),
        ("Phone", spoken_number(contact.phone) if contact and contact.phone else "Not on file"),
        ("Email", (contact.email if contact else None) or "Not on file"),
    ]
    if application is not None:
        facts.append(("Sent", ist_moment(application.sent_at)))
    return product_email(
        look="team_client",
        tag=("Needs a call", "warn"),
        subject=f"{PRODUCT}: {journey.client}, {heading}",
        preheader=line,
        heading=f"{journey.client}: {heading}",
        lines=[line, told],
        facts=facts,
        cta="Open its documents",
        url=admin_new_numbers_link(tenant_id),
        reason=OPERATOR_REASON,
    )


async def _papers_trouble(tenant_id: UUID, status: str, *, attempt: int) -> Email | None:
    """None when the answer changed before this could be said."""
    async with tenant_session(tenant_id) as session:
        journey = await read_journey(session, tenant_id=tenant_id)
        contact = await owner_contact(session, tenant_id=tenant_id)
    now = journey.application.status if journey.application else "none"
    if now != ("rejected" if status == "not_filed" else status):
        return None
    if attempt == 1:
        note = " ".join(((journey.application.note if journey.application else None) or "").split())
        await _whatsapp_admins(
            (
                journey.client,
                _PAPERS[status][2],
                note[:_REASON_MOST] or "None was given",
                (contact.name if contact else None) or "Not on file",
                spoken_number(contact.phone) if contact and contact.phone else "Not on file",
            ),
            tenant_id=tenant_id,
            key="client_kyc_failed",
        )
    return papers_trouble_email(
        journey=journey, status=status, contact=contact, tenant_id=tenant_id
    )


def dispute_ended_email(*, business: str, outcome: str, amount_inr: str, tenant_id: UUID) -> Email:
    """`amount_inr` is what we had held of the client's credit, which may be nothing."""
    line = _OUTCOMES[outcome]
    held = display_inr(amount_inr)
    credit = (
        "Their calling credit did not change."
        if Decimal(amount_inr) <= 0
        else f"The {held} we held stays removed from their calling credit."
        if outcome == "lost"
        else f"The {held} we held is back in their calling credit."
    )
    return product_email(
        look="team_dispute",
        subject=f"{PRODUCT}: payment dispute {outcome}, {business}",
        preheader=line,
        heading=f"Payment dispute {outcome}",
        lines=[line, f"{credit} They have been emailed too."],
        facts=[("Client", business)],
        cta="Open the client",
        url=admin_client_link(tenant_id),
        reason=OPERATOR_REASON,
    )


#: Razorpay's method codes (api/payments/entity, "method") as a person says them. One not listed is
#: said as the provider spells it.
_METHODS: Final[dict[str, str]] = {
    "upi": "UPI",
    "card": "Card",
    "netbanking": "Net banking",
    "wallet": "Wallet",
    "emi": "EMI",
    "paylater": "Pay later",
}


def method_words(code: str | None) -> str:
    if not code:
        return "Online"
    return _METHODS.get(code, code.replace("_", " ").capitalize())


def client_paid_email(
    *, business: str, amount_inr: str, method: str, paid_at: str, payment_id: str, paid_for: str
) -> Email:
    amount = display_inr(amount_inr)
    line = (
        "It paid their monthly fee."
        if paid_for == "monthly_fee"
        else "The credit is on their balance."
    )
    return product_email(
        look="team_paid",
        subject=f"{PRODUCT}: {business} paid {amount}",
        preheader=line,
        heading=f"{business} paid {amount}",
        lines=[line],
        facts=[
            ("Paid with", method),
            ("Paid on", paid_at),
            ("Payment ID", payment_id),
        ],
        cta="Open payments",
        url=admin_payments_link(),
        reason=OPERATOR_REASON,
    )


async def _whatsapp_admins(
    values: tuple[str, ...], *, tenant_id: UUID, key: TemplateKey = "client_paid"
) -> None:
    """One try each: the email says the same and is tried again until it arrives."""
    async with untenanted_session() as session:
        admins = await everybody(session)
    sent = 0
    for admin in admins:
        if admin.whatsapp_to is None:
            continue
        to = Destination(to_e164=admin.whatsapp_to, opt_in_at=admin.verified_at)
        try:
            sent += (await send_whatsapp(to, key, values)).delivered
        except Exception as exc:
            log.warning("team_news_whatsapp_failed", extra={"error": type(exc).__name__})
    log.info("team_news_whatsapp_sent", extra={"tenant_id": str(tenant_id), "sent": sent})


async def _client_paid(business: str, payload: dict[str, Any], *, attempt: int) -> Email:
    amount, payment_id = str(payload["amount_inr"]), str(payload["payment_id"])
    method = method_words(payload.get("method"))
    paid_at = ist_moment(datetime.fromisoformat(str(payload["paid_at"])))
    paid_for = str(payload["paid_for"])
    # Before the email and on the first try only: a mail outage must not keep it back, and a retry
    # of the email must not send it again. Its fixed words say "balance", which a fee never reaches.
    if attempt == 1 and paid_for == "credit":
        await _whatsapp_admins(
            (display_inr(amount), business, method, paid_at, payment_id),
            tenant_id=UUID(str(payload["tenant_id"])),
        )
    return client_paid_email(
        business=business,
        amount_inr=amount,
        method=method,
        paid_at=paid_at,
        payment_id=payment_id,
        paid_for=paid_for,
    )


async def _signed_up_today(tenant_id: UUID) -> int:
    """The place of this sign-up among its India day's, from 1."""
    async with admin_session() as session:
        return int(
            await session.scalar(
                text(
                    "SELECT count(*) FROM organizations o, organizations mine "
                    "WHERE mine.id = :tid AND o.plan_tier <> 'managed' "
                    "AND (o.created_at, o.id) <= (mine.created_at, mine.id) "
                    "AND o.created_at >= date_trunc('day', mine.created_at "
                    "AT TIME ZONE 'Asia/Kolkata') AT TIME ZONE 'Asia/Kolkata'"
                ),
                {"tid": tenant_id},
            )
            or 0
        )


async def tell_our_team(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    async with tenant_session(tenant_id) as session:
        org = (
            await session.execute(
                text("SELECT name, vertical_template FROM organizations WHERE id = :tid"),
                {"tid": tenant_id},
            )
        ).first()
        trial = await read_trial(session, tenant_id=tenant_id)
    if org is None:
        return "no_account"
    business = str(org[0])
    if payload["kind"] == "signed_up":
        place = await _signed_up_today(tenant_id)
        if place > SIGN_UP_EMAILS_A_DAY:
            log.info("team_news_enough_for_today", extra={"tenant_id": str(tenant_id)})
            return "enough_for_today"
        message = signed_up_email(
            business=business,
            trade=verticals.label_of(str(org[1])),
            on_trial=trial is not None and trial.ended_reason != USED_BEFORE_REASON,
            tenant_id=tenant_id,
            last_today=place == SIGN_UP_EMAILS_A_DAY,
        )
    elif payload["kind"] == "papers_trouble":
        trouble = await _papers_trouble(tenant_id, str(payload["status"]), attempt=job_try(ctx))
        if trouble is None:
            return "superseded"
        message = trouble
    elif payload["kind"] == "client_paid":
        message = await _client_paid(business, payload, attempt=job_try(ctx))
    else:
        message = dispute_ended_email(
            business=business,
            outcome=str(payload["outcome"]),
            amount_inr=str(payload["amount_inr"]),
            tenant_id=tenant_id,
        )
    return await mail_operators(
        message, attempt=job_try(ctx), tenant_id=tenant_id, request_id=tenant_id
    )


__all__ = [
    "JOB_NAME",
    "SIGN_UP_EMAILS_A_DAY",
    "client_paid_email",
    "dispute_ended_email",
    "method_words",
    "papers_trouble_email",
    "signed_up_email",
    "tell_our_team",
]
