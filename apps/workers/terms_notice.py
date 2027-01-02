"""Emailing every client that an agreement it accepted has changed (D-1230).

Our Terms say we may amend them "on 30 days' notice by email to the account owner", and the
Privacy Policy that a material change is emailed before it takes effect. A material revision
carries the day it is released and what it changes (`legal/catalogue.Revision.notified_on`,
`summary`); this mails it, and `catalogue.binds_now` keeps the account working under the version it
accepted until the notice has run out.

ONE EMAIL A WEEK AT MOST (D-1361). Our pages can change on several days running, and each day was an
email. What is released within a week of the last one waits for the end of that week and goes
together (`catalogue.announced_on`), and its thirty days are counted from there.

`sweep_terms_notices` (daily) walks the clients only while some notice is running, and promises one
email for each client and set of revisions, so a second pass, a retry and an account opened late
all converge on one. `notify_terms_change` reads what the client still owes when it is sent, and
what it was told before: one that has accepted meanwhile, or knows it all, is told nothing. It says
everything new to the client, also what would wait for the next email.

Hard rule 6: tenant ids only in the logs.
"""

from __future__ import annotations

import asyncio
from collections.abc import Callable, Sequence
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

#: A document, and the revisions of it a client has to be told of.
Changed = tuple[LegalDocumentSpec, list[Revision]]


def _runs(rev: Revision, today: date) -> bool:
    """Has the email about it been due, and is its notice still running?"""
    return (
        rev.notified_on is not None
        and rev.binds_from is not None
        and catalogue.announced_on(rev.notified_on) <= today < rev.binds_from
    )


def notices_running(today: date) -> list[str]:
    """`slug@revision` of every revision whose notice runs today."""
    return [
        _ref(spec, rev)
        for spec in catalogue.DOCUMENTS
        for rev in spec.revisions
        if _runs(rev, today)
    ]


def _ref(spec: LegalDocumentSpec, rev: Revision) -> str:
    return f"{spec.slug}@{rev.revision}"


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


def compose(changed: Sequence[Changed], *, by: date | None, business: str, slug: str) -> Email:
    """What changed, until when to accept, and what an owner who does not agree can do: our Terms
    let them leave before the change applies, with what they have not used refunded. `by` is None
    when nothing in it is for the owner to accept."""
    names = _named([spec.title for spec, _ in changed])
    changes = list(dict.fromkeys(rev.summary for _, revs in changed for rev in revs if rev.summary))
    if by is None:
        return product_email(
            look="agreement",
            subject=f"We have updated our {names}",
            preheader="There is nothing you need to accept.",
            heading="We have updated a legal page",
            lines=["There is nothing you need to accept. Your calls go on as they are."],
            detail=("What changed", "\n\n".join(changes)),
            cta="Read it",
            url=f"{CONSOLE_BASE}/c/{slug}/agreements",
            reason=account_reason(business),
        )
    last = ist_day(by)
    # One change is a line of its own. A client that owes several versions has more of them than
    # a product email has lines, and is told under a label.
    one = len(changes) <= 1
    return product_email(
        look="agreement",
        tag=(f"Accept by {last}", "neutral"),
        subject=f"We have updated our {names}",
        preheader=f"Please accept by {last}. Your calls are not stopped before then.",
        heading="We have updated our agreements",
        lines=[
            *(changes if one else ()),
            f"Please read and accept the new version by {last}. Your calls are not stopped before "
            "then.",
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


async def _owed(session: AsyncSession, *, tenant_id: UUID) -> list[Changed]:
    accepted = await latest_acceptances(session, tenant_id=tenant_id)
    return [
        (spec, waiting)
        for spec in catalogue.DOCUMENTS
        if spec.blocking
        and spec.slug in accepted
        and (waiting := catalogue.awaiting_acceptance(spec, accepted[spec.slug].document_version))
    ]


async def _told(session: AsyncSession, *, tenant_id: UUID) -> set[str]:
    """`slug@revision` of every revision this client was emailed about."""
    mailed = await session.execute(
        text("SELECT object_id, at FROM audit_log WHERE tenant_id = :tid AND action = :action"),
        {"tid": tenant_id, "action": NOTICE_SENT_ACTION},
    )
    told: set[str] = set()
    for refs, at in mailed:
        named = set(str(refs or "").split(","))
        day = at.astimezone(IST).date()
        told |= {
            _ref(spec, rev)
            for spec in catalogue.DOCUMENTS
            for rev in spec.revisions
            if _ref(spec, rev) in named
            # An email from before D-1361 names its documents alone. It said all that had been
            # released of them; what came out on its own day may have come after it.
            or (spec.slug in named and rev.notified_on is not None and rev.notified_on < day)
        }
    return told


async def _to_be_told(
    session: AsyncSession, *, tenant_id: UUID, owed: Sequence[Changed]
) -> list[Changed]:
    """What is new to this client: of what it owes, and of the pages nobody accepts, which it is
    told about when they changed after it first agreed to anything."""
    first = await session.scalar(
        text("SELECT min(accepted_at) FROM legal_acceptances WHERE tenant_id = :tid"),
        {"tid": tenant_id},
    )
    if first is None:
        return []
    told = await _told(session, tenant_id=tenant_id)
    to_accept = _only(owed, lambda spec, rev: bool(rev.summary) and _ref(spec, rev) not in told)
    # A page often changes with an agreement and says the same. The agreement is what is asked, so
    # the page adds nothing where the client is told of that, was told, or has accepted it.
    waiting = {_ref(spec, rev) for spec, revs in owed for rev in revs}
    asked = {_ref(spec, rev) for spec, revs in to_accept for rev in revs}
    said = {
        rev.summary
        for spec in catalogue.DOCUMENTS
        for rev in spec.revisions
        if (ref := _ref(spec, rev)) in told | asked or (spec.blocking and ref not in waiting)
    }
    since = first.astimezone(IST).date()
    pages = [(spec, list(spec.revisions)) for spec in catalogue.DOCUMENTS if not spec.blocking]
    return [
        *to_accept,
        *_only(
            pages,
            lambda _spec, rev: (
                rev.notified_on is not None and rev.notified_on >= since and rev.summary not in said
            ),
        ),
    ]


def _only(
    changed: Sequence[Changed], keep: Callable[[LegalDocumentSpec, Revision], bool]
) -> list[Changed]:
    left = [(spec, [rev for rev in revs if keep(spec, rev)]) for spec, revs in changed]
    return [(spec, revs) for spec, revs in left if revs]


async def notify_terms_change(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    today = datetime.now(IST).date()
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return "account_closed"
        owed = await _owed(session, tenant_id=tenant_id)
        changed = await _to_be_told(session, tenant_id=tenant_id, owed=owed)
        if not any(_runs(rev, today) for _, revs in changed for rev in revs):
            return "already_told" if owed else "nothing_to_accept"
        days = [rev.binds_from for _, revs in owed for rev in revs if rev.binds_from is not None]
        asked = any(spec.blocking for spec, _ in changed)
        binds = min((day for day in days if asked and day > today), default=None)
        org = (
            await session.execute(
                text("SELECT slug, name FROM organizations WHERE id = :tid"), {"tid": tenant_id}
            )
        ).one()
        recipients = await account_recipients(session, tenant_id=tenant_id)
    message = compose(
        changed,
        by=None if binds is None else binds - timedelta(days=1),
        business=str(org[1]),
        slug=str(org[0]),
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
            # What the next email must not say again (`_told`).
            object_id=",".join(_ref(spec, rev) for spec, revs in changed for rev in revs),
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
