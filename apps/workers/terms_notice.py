"""Emailing every client that an agreement it accepted has changed (D-1230).

Our Terms say we may amend them "on 30 days' notice by email to the account owner", and the
Privacy Policy that a material change is emailed before it takes effect. A material revision
carries the day it is released and what it changes (`legal/catalogue.Revision.notified_on`,
`summary`); this mails it, and `catalogue.binds_now` keeps the account working under the version it
accepted until the notice has run out.

`sweep_terms_notices` (daily) walks the clients only while some notice is running, and promises one
email for each client and set of revisions, so a second pass, a retry and an account opened late
all converge on one. `notify_terms_change` reads what the client still owes when it is sent: one
that has accepted meanwhile is told nothing.

Hard rule 6: tenant ids only in the logs.
"""

from __future__ import annotations

import asyncio
from collections.abc import Sequence
from datetime import date, datetime, timedelta
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s
from whyb_shared.calling_window import IST

from apps.api.compliance.audit import write_audit
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.owner_text import ist_day
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.transport import EmailPurpose, get_transport
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.legal import catalogue
from apps.api.legal.catalogue import LegalDocumentSpec, Revision
from apps.api.legal.service import latest_acceptances
from apps.api.reliability.service import enqueue_outbox_once
from apps.api.tenancy.members import account_is_open
from apps.workers.account_closure import account_recipients
from apps.workers.auth_email import CONSOLE_BASE
from apps.workers.email_render import Email, account_reason, product_email

log = get_logger(__name__)

NOTICE_JOB: Final = "notify_terms_change"
NOTICE_SENT_ACTION: Final = "legal.change_notice_sent"
#: The daily slot, IST: before the working day, on a minute no other walk of every client uses.
SWEEP_HOUR_IST: Final = 8
SWEEP_MINUTE: Final = 46

_RETRY_S: Final = (60.0, 300.0)

#: A client with a published document it accepted once, and the version it did.
Owed = tuple[LegalDocumentSpec, list[Revision]]


def notices_running(today: date) -> list[str]:
    """`slug@revision` of every revision whose notice runs today."""
    return [
        f"{spec.slug}@{rev.revision}"
        for spec in catalogue.DOCUMENTS
        if spec.blocking
        for rev in spec.revisions
        if rev.notified_on is not None
        and rev.binds_from is not None
        and rev.notified_on <= today < rev.binds_from
    ]


async def sweep_terms_notices(ctx: dict[str, Any], *, today: date | None = None) -> str:
    """Promise the email to every open client, once for the revisions whose notice runs."""
    del ctx
    running = notices_running(today or datetime.now(IST).date())
    if not running:
        return "no_notice_running"
    async with admin_session() as directory:
        rows = await directory.execute(
            text(
                "SELECT id FROM organizations WHERE deleted_at IS NULL AND closed_at IS NULL "
                "ORDER BY id"
            )
        )
        tenants = [UUID(str(row[0])) for row in rows]
    promised = 0
    async with untenanted_session() as session:
        for tenant_id in tenants:
            message = await enqueue_outbox_once(
                session,
                job=NOTICE_JOB,
                payload={"tenant_id": str(tenant_id)},
                dedupe_key=f"terms-notice:{','.join(running)}:{tenant_id}",
            )
            promised += message is not None
    log.info("terms_notices_promised", extra={"clients": len(tenants), "promised": promised})
    return f"promised:{promised}"


def _named(titles: Sequence[str]) -> str:
    return titles[0] if len(titles) == 1 else f"{', '.join(titles[:-1])} and {titles[-1]}"


def compose(owed: Sequence[Owed], *, by: date, business: str, slug: str) -> Email:
    """What changed, until when to accept, and what an owner who does not agree can do: our Terms
    let them leave before the change applies, with what they have not used refunded."""
    names = _named([spec.title for spec, _ in owed])
    changes = list(dict.fromkeys(rev.summary for _, revs in owed for rev in revs if rev.summary))
    last = ist_day(by)
    # One change is a line of its own. A client that owes several versions has more of them than
    # a product email has lines, and is told under a label.
    one = len(changes) <= 1
    return product_email(
        look="agreement",
        tag=(f"Accept by {last}", "neutral"),
        subject=f"We have updated our {names}",
        preheader=f"Please accept by {last}. Nothing stops before then.",
        heading="We have updated our agreements",
        lines=[
            *(changes if one else ()),
            f"Please read and accept the new version by {last}. Nothing stops before then.",
            "After that day new outgoing calls wait until it is accepted. Incoming calls are still "
            "answered, and a campaign already running finishes.",
        ],
        detail=None if one else ("What changed", "\n\n".join(changes)),
        note=(
            f"If you do not agree, reply to this email by {last}. We will end the agreement and "
            "refund what you have paid and not used."
        ),
        cta="Read and accept",
        url=f"{CONSOLE_BASE}/c/{slug}/agreements",
        reason=account_reason(business),
    )


async def _owed(session: AsyncSession, *, tenant_id: UUID) -> list[Owed]:
    accepted = await latest_acceptances(session, tenant_id=tenant_id)
    return [
        (spec, waiting)
        for spec in catalogue.DOCUMENTS
        if spec.blocking
        and spec.slug in accepted
        and (waiting := catalogue.awaiting_acceptance(spec, accepted[spec.slug].document_version))
    ]


async def notify_terms_change(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    today = datetime.now(IST).date()
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return "account_closed"
        owed = await _owed(session, tenant_id=tenant_id)
        days = [rev.binds_from for _, revs in owed for rev in revs if rev.binds_from is not None]
        waiting = [day for day in days if day > today]
        if not waiting:
            return "nothing_to_accept"
        org = (
            await session.execute(
                text("SELECT slug, name FROM organizations WHERE id = :tid"), {"tid": tenant_id}
            )
        ).one()
        recipients = await account_recipients(session, tenant_id=tenant_id)
    message = compose(
        owed, by=min(waiting) - timedelta(days=1), business=str(org[1]), slug=str(org[0])
    )
    if not recipients:
        return _undelivered(tenant_id, "no_address")
    transport = get_transport(EmailPurpose.NOTIFICATIONS)
    delivered = 0
    for address in recipients:
        delivered += await asyncio.to_thread(
            lambda to=address: transport.send(  # type: ignore[misc]
                to=to, subject=message.subject, body=message.text, html=message.html
            )
        )
    if not delivered:
        # Only when nobody has it: a retry after a partial send would mail the rest twice.
        attempt = job_try(ctx)
        if attempt < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(_RETRY_S, attempt))
        return _undelivered(tenant_id, "undelivered")
    async with untenanted_session() as session:
        await write_audit(
            session,
            action=NOTICE_SENT_ACTION,
            actor_type="system",
            tenant_id=tenant_id,
            object_type="legal_document",
            object_id=",".join(spec.slug for spec, _ in owed),
            summary={"revisions": [f"{s.slug}@{r.revision}" for s, revs in owed for r in revs]},
        )
    log.info("terms_notice_sent", extra={"tenant_id": str(tenant_id)})
    return "sent"


def _undelivered(tenant_id: UUID, outcome: str) -> str:
    alert(
        "WORKER_DELIVERY",
        "terms_notice_undelivered",
        detail=(
            "a client was not emailed that our agreements change. Its calls stop when the notice "
            "runs out unless its owner accepts, and our Terms promise the email"
        ),
        tenant_id=str(tenant_id),
    )
    return outcome


__all__ = [
    "NOTICE_JOB",
    "NOTICE_SENT_ACTION",
    "SWEEP_HOUR_IST",
    "SWEEP_MINUTE",
    "compose",
    "notices_running",
    "notify_terms_change",
    "sweep_terms_notices",
]
