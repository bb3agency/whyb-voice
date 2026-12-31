"""Telling a client their account closed, and erasing it when the window runs out (D-538).

Two jobs, deliberately not one. `notify_account_closed` is what the founder asked for —
*"it sends a respective alert also to that client via mail and number"* — and
`sweep_due_erasures` is what makes the grace window in `tenancy/closure.py` a real deadline
rather than a column nobody reads.

═══ WHY THE SWEEP IS A CRON AND THE NOTICE IS AN OUTBOX JOB ═══

The notice belongs to ONE transaction: the closure, its audit row and the promise to tell
the client commit together or not at all (BACKEND-PATTERNS §4). A client told their account
closed by an email whose closure rolled back is worse than not being told, and a closure
that commits with no notice is the thing the founder explicitly asked us not to build.

The sweep belongs to no transaction. Its input is a date that arrives while nobody is
looking, so there is nothing to enqueue it FROM — the next tick is the retry, which is the
property `workers/settings.py` names as the reason its crons need no dead-letter path.

═══ WHAT THE SWEEP DOES AND, MORE IMPORTANTLY, WHAT IT DOES NOT ═══

It files. For each account whose `erase_after` has passed it calls
`compliance.tenant_erasure.request_tenant_erasure`, which is the SAME function the admin
console's immediate-erase button calls, in the same shape, writing the same row and
queueing the same worker. There is no second eraser here and no erase statement of any
kind: this module contains no DELETE and no UPDATE that clears a personal field, and if one
ever appears in it, that is the defect.

The same tick then passes over accounts already erased and calls
`retention.clear_erased_account` for each, so one erased by a release that left its lead
sources and saved sign-ins open is finished without anybody running SQL.

A tenant that fails is ONE tenant that failed. `retention.apply_retention` learned that the
hard way (P6.2: one bad row ended the night's sweep for every tenant after it, silently,
because the raise was not `arq.Retry` and `max_tries` defaulted to 1). Same shape here, for
the same reason and with more at stake: a deadline the client has been given a date for.

═══ HARD RULE 6 ═══

The notice carries an email address and a business name into a third party's system. No log
line here holds either: every one carries the tenant id and the recipient's DOMAIN via
`transport._domain`, which exists for exactly this. The WhatsApp leg carries no address at
all — it resolves its own recipient and never returns it.
"""

from __future__ import annotations

import asyncio
import json
from datetime import date
from decimal import Decimal
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s

from apps.api.actions.grants import held_grants, withdraw
from apps.api.billing.display import exact_inr
from apps.api.compliance.audit import write_audit
from apps.api.compliance.service import account_dial_blockers, credits_exhausted
from apps.api.compliance.tenant_erasure import request_tenant_erasure
from apps.api.core.alerting import alert
from apps.api.core.brand import PRODUCT
from apps.api.core.console_links import CONSOLE_BASE
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.owner_text import ist_day
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.settings import get_settings
from apps.api.core.transport import EmailPurpose, _domain, get_transport, mail_round
from apps.api.db.session import admin_session, tenant_session
from apps.api.forwarding.switch_off import switch_off_words
from apps.api.reliability.service import enqueue_outbox
from apps.api.team_alerts.departed import departed_billing_address
from apps.api.tenancy.closure import (
    ERASURE_STUCK_AFTER,
    due_erasures,
    record_erasure_attempt,
)
from apps.workers.email_render import Email, account_reason, product_email
from apps.workers.fleet_walk import WalkCursor, rotating_page
from apps.workers.retention import clear_erased_account
from apps.workers.whatsapp import (
    SendStatus,
    WhatsAppMessage,
    get_whatsapp_transport,
    resolve_destination,
)

log = get_logger(__name__)

NOTICE_JOB: Final = "notify_account_closed"

#: The two things a client is told about their account's closure state. `closed` carries a
#: date; `restored` withdraws one. There is deliberately no `erased` member: the erasure
#: produces a CERTIFICATE (`tenant_erasure.certificate`), which is a document rather than a
#: notification, and mailing "your data is gone" without the certificate attached would be
#: the one message that cannot be actioned.
NOTICE_CLOSED: Final = "closed"
NOTICE_RESTORED: Final = "restored"
#: THE ADDRESS THIS ACCOUNT'S NOTICES GO TO WAS CHANGED, told to the address being
#: REPLACED. Not a closure, and it lives here anyway because it is the same act — an
#: account-level notice, on the same channel, with the same ladder and the same "leave the
#: client something they can keep" requirement. A second job would be a second mailer for
#: one message class (CLAUDE.md: one way per problem).
NOTICE_ADDRESS_CHANGED: Final = "notice_address_changed"
#: An operator stopped this client's outgoing calls, or let them start again
#: (`admin/routes.set_tenant_status`, the only writer of `suspended`). Here for the reason the
#: address change is: an account notice, by the same mail to the same people.
NOTICE_SUSPENDED: Final = "suspended"
NOTICE_SUSPENSION_LIFTED: Final = "suspension_lifted"
NOTICE_EVENTS: Final = (
    NOTICE_CLOSED,
    NOTICE_RESTORED,
    NOTICE_ADDRESS_CHANGED,
    NOTICE_SUSPENDED,
    NOTICE_SUSPENSION_LIFTED,
)

#: Seconds before each retry, indexed by the attempt that just failed — one shorter than
#: the budget, because the last attempt has nothing after it. Paced like the hot-lead
#: ladder rather than the auth ladder: nobody is sitting on a screen waiting for this, and
#: a mail provider having a bad two minutes must not consume a notice that carries a legal
#: date.
RETRY_BACKOFF_S: tuple[float, ...] = (15.0, 45.0)

#: How many due accounts one tick will file for. Bounded like every sweep in this fleet:
#: the tick that eventually times out is the unbounded one, and it times out on the night
#: the deadline matters. A backlog longer than this is discharged by the next tick — the
#: cron runs hourly, so nothing waits more than an hour past its date.
SWEEP_BUDGET: Final = 200

#: How many stuck accounts the alarm names; the rest are counted.
STUCK_NAMED: Final = 20

#: The resume point of the pass over accounts already erased (`fleet_walk.WalkCursor`).
ERASED_WALK: Final = "erased_accounts"

#: The minute past the hour `sweep_due_erasures` fires on. `settings.py` builds the
#: registration from this, the convention ten of its neighbours already follow — two
#: places writing the schedule is how the reason for it stops being true.
#:
#: :27 rather than a round number: the FX pull holds every multiple of five, the execution
#: poller every multiple of ten, and this sweep opens one `tenant_session` per due closure
#: (up to `SWEEP_BUDGET`), so it is worth keeping off both.
SWEEP_MINUTE: Final = 27


def _reopened(
    *,
    business: str,
    slug: str,
    suspended: bool,
    numbers_lost: int,
    auto_recharge_ended: bool,
    paused_campaigns: int,
    cancelled_starts: int,
    paused_follow_ups: int,
    booking_calls_off: bool,
    calls_not_made: int,
) -> Email:
    """The email that says the account is open again, what the closing ended for good and what
    waits for the owner (`tenancy/reopened`). Without it an owner looks for a number that is
    gone, waits for a top-up that will never come, or wonders why nobody is being called."""
    lines = [
        f"The account for {business} is back: your team can sign in, and your agents can be "
        "published and take calls.",
        "Nothing was erased. Your calls, transcripts and people are all here.",
    ]
    if suspended:
        lines.append(
            "Outgoing calls are still paused, as they were before. Reply to this email and we will "
            "tell you what to do."
        )
    changed: list[tuple[str, str]] = []
    if paused_campaigns:
        several = paused_campaigns > 1
        changed.append(
            (
                "Campaigns",
                (f"{paused_campaigns} campaigns are" if several else "One campaign is")
                + " paused and will not call anyone until you start "
                + ("them" if several else "it")
                + " again on the Campaigns page.",
            )
        )
    if cancelled_starts:
        several = cancelled_starts > 1
        changed.append(
            (
                "Planned starts",
                (f"{cancelled_starts} campaigns were" if several else "One campaign was")
                + " set to start on a day. "
                + ("They are drafts" if several else "It is a draft")
                + " again: set the day on the Campaigns page.",
            )
        )
    if paused_follow_ups:
        several = paused_follow_ups > 1
        changed.append(
            (
                "Follow-ups",
                (f"{paused_follow_ups} Follow-ups are" if several else "One Follow-up is")
                + " paused and will not call or message anyone until you press Resume on the "
                "Follow-ups page.",
            )
        )
    if booking_calls_off:
        changed.append(
            (
                "Reminder calls",
                "Calls about bookings are switched off. Check the bookings you have, then switch "
                "the calls on again on that page.",
            )
        )
    if calls_not_made:
        several = calls_not_made > 1
        changed.append(
            (
                "Call-backs",
                (f"{calls_not_made} calls that were" if several else "One call that was")
                + (" waiting were" if several else " waiting was")
                + " not made. Call the people who still want one from the Call-backs page.",
            )
        )
    if numbers_lost:
        given_up = f"{numbers_lost} numbers were" if numbers_lost > 1 else "Your number was"
        changed.append(
            (
                "Phone number",
                f"{given_up} given up while the account was closed and cannot be brought back. "
                "You can get a new one on the Phone numbers page.",
            )
        )
    if auto_recharge_ended:
        changed.append(
            (
                "Automatic top-ups",
                "Your approval ended when the account closed. Set them up again under Billing if "
                "you want them.",
            )
        )
    return product_email(
        look="back_on",
        subject=f"Your {PRODUCT} account is open again",
        preheader="The scheduled erasure is cancelled, and your records are still here.",
        heading="Your account is open again",
        lines=lines,
        facts=changed,
        cta="Open your dashboard",
        url=f"{CONSOLE_BASE}/c/{slug}",
        note="Not expecting this? Reply to this email straight away.",
        reason=account_reason(business),
    )


def _suspension(*, business: str, slug: str, reason: str | None, out_of_credit: bool) -> Email:
    """The email that says we stopped a client's outgoing calls, in the operator's own words for
    why. It is the client's only warning before a call is refused."""
    return product_email(
        look="stopped",
        tag=("Suspended", "danger"),
        subject=f"Outgoing calls are stopped on your {PRODUCT} account",
        preheader="Your team can still sign in."
        if out_of_credit
        else "Incoming calls are still answered.",
        heading="We have stopped your outgoing calls",
        lines=[
            f"We have suspended the account for {business}. No outgoing calls or campaigns run "
            "until we lift this.",
            "Your team can still sign in. Your credit has run out too, so incoming calls are not "
            "answered until you add credit."
            if out_of_credit
            else "Your agents still answer incoming calls, and your team can still sign in.",
            "To put this right, or if it is a mistake, reply to this email.",
        ],
        facts=[("Reason", reason)] if reason else [],
        cta="Open your dashboard",
        url=f"{CONSOLE_BASE}/c/{slug}",
        reason=account_reason(business),
    )


def _suspension_lifted(*, business: str, slug: str, also_stopped: str | None) -> Email:
    """`also_stopped`: what else keeps outgoing calls stopped, in the dial gate's words, which
    lifting the suspension does not change."""
    if also_stopped is not None:
        return product_email(
            look="stopped",
            tag=("Outgoing calls still stopped", "danger"),
            subject=f"We lifted the suspension on your {PRODUCT} account",
            preheader="One more thing keeps outgoing calls stopped.",
            heading="The suspension is lifted",
            lines=[
                f"We have lifted the suspension on the account for {business}.",
                f"Outgoing calls are still stopped, for another reason: {also_stopped}",
            ],
            cta="Open your dashboard",
            url=f"{CONSOLE_BASE}/c/{slug}",
            reason=account_reason(business),
        )
    return product_email(
        look="back_on",
        subject=f"Your {PRODUCT} account can call out again",
        preheader="The suspension is lifted.",
        heading="Your outgoing calls are back on",
        lines=[
            f"The suspension of {business} is lifted, and it can call out again.",
            "Campaigns that were running carry on by themselves. You can pause them on the "
            "Campaigns page.",
        ],
        cta="Open your dashboard",
        url=f"{CONSOLE_BASE}/c/{slug}",
        reason=account_reason(business),
    )


def _compose(
    *,
    event: str,
    business: str,
    slug: str,
    erase_on: str | None,
    reason: str | None,
    erase_now: bool = False,
    by_owner: bool = False,
    suspended: bool = False,
    numbers_lost: int = 0,
    auto_recharge_ended: bool = False,
    paused_campaigns: int = 0,
    cancelled_starts: int = 0,
    paused_follow_ups: int = 0,
    booking_calls_off: bool = False,
    calls_not_made: int = 0,
    out_of_credit: bool = False,
    also_stopped: str | None = None,
    switch_off: str | None = None,
    unused_credit_inr: Decimal = Decimal("0"),
) -> Email:
    """The email, in the client's terms and with nothing they cannot act on.

    **The erasure date is stated, and so is what happens to the numbers.** The close holds
    the numbers the client rents through us and releases each before its next renewal
    (D-860); the hold's own email gives each number's date, because the dates differ per
    number and are known only once the hold job has read each rent day.

    The operator's `reason` is quoted verbatim when there is one. It is free text an
    operator typed, so it never reaches a log line (hard rule 6), but it is the answer to
    the only question this email raises.

    A closed account gets no button: nobody can sign in to it, so a reply is the way back. One
    closed with no wait (`erase_now`) is offered no way back at all: its records go within the
    hour, so "reply before that date" would name a day that is already over.
    """
    if event == NOTICE_RESTORED:
        return _reopened(
            business=business,
            slug=slug,
            suspended=suspended,
            numbers_lost=numbers_lost,
            auto_recharge_ended=auto_recharge_ended,
            paused_campaigns=paused_campaigns,
            cancelled_starts=cancelled_starts,
            paused_follow_ups=paused_follow_ups,
            booking_calls_off=booking_calls_off,
            calls_not_made=calls_not_made,
        )
    if event == NOTICE_SUSPENDED:
        return _suspension(business=business, slug=slug, reason=reason, out_of_credit=out_of_credit)
    if event == NOTICE_SUSPENSION_LIFTED:
        return _suspension_lifted(business=business, slug=slug, also_stopped=also_stopped)
    if event == NOTICE_ADDRESS_CHANGED:
        # NO ADDRESSES IN THE BODY, neither the old nor the new. This message goes to the
        # address being replaced, so it already knows which one it is; naming the NEW one
        # would put a second mailbox into a message an attacker who caused the change
        # would be trying to read, and would tell a compromised inbox where the account's
        # notices now go.
        return product_email(
            look="security",
            subject=f"Your {PRODUCT} notice address changed",
            preheader="Account notices now go to a different address.",
            heading="Your notice address changed",
            lines=[
                f"Account notices for {business} now go to a different address, so this is "
                "the last one sent here.",
                "If you asked for this, there is nothing to do.",
            ],
            note=(
                "Not expecting this? Reply to this email straight away. We will change it back and "
                "check who asked."
            ),
            reason=(
                f"You got this because this address received the notices for {business} on "
                f"{PRODUCT}."
            ),
        )

    closed = (
        f"The account for {business} is closed. Nobody can sign in, and your agents no longer "
        "make or take calls."
    )
    numbers = (
        "We keep a number you rent through us for a short time, free of rent. We will email you "
        "the date each one is given up unless the account is reopened before then."
    )
    if erase_now:
        lines = [
            closed,
            "Your calls, transcripts and people are being erased today. This cannot be undone.",
        ]
        preheader = "Your data is being erased today."
        numbers = (
            "A number you rent through us is given up before its next monthly rent. No rent is "
            "charged for it until then."
        )
    elif erase_on:
        lines = [
            closed,
            f"Your calls, transcripts and people are erased on {erase_on} unless the account is "
            "reopened before then. That cannot be undone.",
            "To reopen it, or to get a copy of your data, reply to this email before that date.",
        ]
        preheader = f"Your data is erased on {erase_on} unless you reopen the account."
    else:
        lines = [
            closed,
            "No erasure is scheduled. Your records are kept, and they age out under the "
            "retention periods already set on your account.",
        ]
        preheader = "What has stopped, and what happens to your records."
    if switch_off:
        # Nothing here ends the forward on their own phone, and their number is soon somebody
        # else's: first, because it is the one thing left for them to do.
        numbers = (
            "Does your own number forward its calls to us? People who ring it now reach nobody. "
            f"Switch call forwarding off today. {switch_off}\n\n{numbers}"
        )
    if by_owner:
        # The code went to one owner's mailbox; this goes to all of them, so an account closed
        # by somebody in the wrong mailbox is still heard about while it can be undone.
        numbers = (
            "An owner of the account did this from the dashboard. If it was not you, reply "
            f"straight away and we will open it again.\n\n{numbers}"
        )
    facts = [("Reason", reason)] if reason else []
    if unused_credit_inr > 0:
        # The close screen's own words (`CloseAccountScreen`), kept in the record they are left.
        facts.insert(
            0,
            (
                "Unused credit",
                f"{exact_inr(unused_credit_inr)}. You lose it. It is not paid back.",
            ),
        )
    return product_email(
        look="closed",
        subject=f"Your {PRODUCT} account is closed",
        preheader=preheader,
        heading="Your account is closed",
        lines=lines,
        facts=facts,
        note=numbers,
        reason=account_reason(business),
    )


async def account_recipients(
    session: AsyncSession, *, tenant_id: UUID, with_departed: bool = False
) -> list[str]:
    """Every address that must hear about this, de-duplicated case-insensitively.

    Both the billing address on the organisation AND the account's live owners, and the
    union rather than a preference order: the billing address is often an accounts inbox
    nobody reads daily, and the owner is the person who can act on a reversal window with
    a date on it. `notify_hot_lead` reaches for `billing_email` alone because a hot lead is
    a sales nudge; a closure notice is the account itself ending.

    Deactivated and removed owners are excluded — neither may go on receiving the business's
    account notices, also while the billing address is still theirs — and the ordering is
    stable so a retry composes the same list. `with_departed` keeps that billing address: the
    notice that the account is closing goes there too, so an owner somebody removed first
    still hears of it.
    """
    rows = (
        await session.execute(
            text(
                "SELECT o.billing_email FROM organizations o WHERE o.id = :tid "
                "UNION "
                "SELECT u.email FROM memberships m JOIN users u ON u.id = m.user_id "
                "WHERE m.tenant_id = :tid AND m.role = 'owner' AND u.deactivated_at IS NULL"
            ),
            {"tid": tenant_id},
        )
    ).all()
    left = None if with_departed else await departed_billing_address(session, tenant_id=tenant_id)
    seen: dict[str, str] = {}
    for row in rows:
        address = str(row[0] or "").strip()
        if address and address != left:
            seen.setdefault(address.lower(), address)
    return [seen[key] for key in sorted(seen)]


async def _also_stopped(session: AsyncSession, *, tenant_id: UUID) -> str | None:
    """The first thing that still refuses this account's outgoing calls, or None."""
    others = await account_dial_blockers(session, tenant_id=tenant_id, trial_call=False)
    return others[0][1] if others else None


async def notify_account_closed(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Tell one client that their account closed — or that it has been reopened.

    **EMAIL IS THE CHANNEL OF RECORD AND IT IS NEVER OPTIONAL** (the founder's decision 3).
    WhatsApp rides beside it where the client has opted in, and is never the only channel:
    a WhatsApp message is a nudge on somebody's phone, and a notice carrying a date after
    which a business's records are destroyed has to leave something they can keep, forward
    to their own counsel and produce later. That artefact is the email in their inbox and
    the `audit_log` row this job appends when it lands — append-only and hash-chained, so
    it is evidence rather than a claim.

    **NO SMS**, deliberately and permanently: SMS would drag the whole DLT/TCCCPR
    registration apparatus in front of a transactional account notice, and D-538 declines
    it (the founder's own decision on the same question).

    Retried on a transport failure and alerted when the ladder is spent. NOT retried when
    there is nobody to write to — that is a data fix, the same row will be just as empty in
    two minutes, and `notify_hot_lead` states the rule this follows.
    """
    tenant_id = UUID(str(payload["tenant_id"]))
    event = str(payload.get("event") or NOTICE_CLOSED)
    if event not in NOTICE_EVENTS:
        # A payload this worker does not understand. Terminal by nature — the same bytes
        # will be just as unreadable on the next attempt — and loud, because it means a
        # producer and this consumer disagree about the contract.
        alert(
            "WORKER_TERMINAL",
            "account_notice_unknown_event",
            detail="closure notice payload named an event this worker does not send",
            tenant_id=str(tenant_id),
        )
        return "unknown_event"

    erase_on = payload.get("erase_on")
    reason = payload.get("reason")
    attempt = job_try(ctx)

    async with tenant_session(tenant_id) as session:
        org = (
            await session.execute(
                text("SELECT name, slug, status FROM organizations WHERE id = :tid"),
                {"tid": tenant_id},
            )
        ).first()
        if org is None:
            # RLS returned nothing for an id this job was handed. Not retryable: the row
            # is not coming back, and the closure that produced this payload committed in
            # a transaction that could see it.
            alert(
                "WORKER_TERMINAL",
                "account_notice_tenant_missing",
                detail="closure notice queued for an organisation that cannot be read",
                tenant_id=str(tenant_id),
            )
            return "tenant_missing"
        business, slug, status = str(org[0]), str(org[1]), str(org[2])
        if (event == NOTICE_SUSPENDED and status != "suspended") or (
            event == NOTICE_SUSPENSION_LIFTED and status != "active"
        ):
            # Moved again, or closed, before this ran: the later move sends its own email.
            return "no_longer_true"

        # THE ADDRESS-CHANGE NOTICE GOES TO THE ADDRESS BEING REPLACED, which by the time
        # this job runs is no longer on the row — so it is carried in the payload and is
        # the ONE case that does not resolve its own recipients. Sending it to the CURRENT
        # recipients would deliver "your address was changed" to the new address, which is
        # the one place it has no value: the whole point is to reach the mailbox that is
        # losing the account's notices, while it still can object.
        explicit = str(payload.get("to") or "").strip()
        recipients = (
            [explicit]
            if explicit
            else await account_recipients(
                session,
                tenant_id=tenant_id,
                # Somebody removed from the team hears that the account closed or came back, and
                # nothing about how it is run in between.
                with_departed=event in (NOTICE_CLOSED, NOTICE_RESTORED),
            )
        )
        if not recipients:
            alert(
                "WORKER_TERMINAL",
                "account_notice_no_channel",
                detail=(
                    "client has no billing address and no active owner, so the account "
                    f"notice ({event}) cannot be delivered — tell them another way"
                ),
                tenant_id=str(tenant_id),
            )
            return "no_channel"

        email = _compose(
            event=event,
            business=business,
            slug=slug,
            erase_on=ist_day(date.fromisoformat(str(erase_on))) if erase_on else None,
            reason=str(reason) if reason else None,
            erase_now=bool(payload.get("erase_now")),
            by_owner=bool(payload.get("by_owner")),
            suspended=bool(payload.get("suspended")),
            numbers_lost=int(payload.get("numbers_lost") or 0),
            auto_recharge_ended=bool(payload.get("auto_recharge_ended")),
            paused_campaigns=int(payload.get("paused_campaigns") or 0),
            cancelled_starts=int(payload.get("cancelled_starts") or 0),
            paused_follow_ups=int(payload.get("paused_follow_ups") or 0),
            booking_calls_off=bool(payload.get("booking_calls_off")),
            calls_not_made=int(payload.get("calls_not_made") or 0),
            out_of_credit=event == NOTICE_SUSPENDED
            and await credits_exhausted(session, tenant_id=tenant_id),
            also_stopped=await _also_stopped(session, tenant_id=tenant_id)
            if event == NOTICE_SUSPENSION_LIFTED
            else None,
            switch_off=await switch_off_words(session) if event == NOTICE_CLOSED else None,
            unused_credit_inr=Decimal(str(payload.get("unused_credit_inr") or 0)),
        )
        transport = get_transport(
            EmailPurpose.SECURITY if event == NOTICE_ADDRESS_CHANGED else EmailPurpose.NOTIFICATIONS
        )
        # `to_thread` for the reason `notifications._send_email` documents at length: the
        # SMTP transport is synchronous socket I/O, and returning it directly from an
        # `async def` parks every other job on this worker for the whole timeout —
        # including `dispatch_outbox` on its ten-second schedule.
        delivered = [
            address
            for address in recipients
            if await asyncio.to_thread(
                transport.send,
                to=address,
                subject=email.subject,
                body=email.text,
                html=email.html,
            )
        ]

        if delivered:
            # THE RECORD THE CLIENT CAN POINT AT. Written in the same transaction as
            # nothing else on purpose — the closure itself committed long ago — but
            # written HERE rather than at the enqueue, because what an operator or a
            # regulator later needs to know is that the notice LANDED, not that we meant
            # to send it. Domains and a count, never addresses (hard rule 6).
            await write_audit(
                session,
                action=(
                    f"tenant.notice_{event}"
                    if event in (NOTICE_SUSPENDED, NOTICE_SUSPENSION_LIFTED)
                    else f"tenant.closure_notice_{event}"
                ),
                actor_type="system",
                tenant_id=tenant_id,
                object_type="organization",
                object_id=str(tenant_id),
                summary={
                    "channel": "email",
                    "recipients": len(delivered),
                    "domains": sorted({_domain(address) for address in delivered}),
                    "erase_on": str(erase_on) if erase_on else None,
                },
            )

        # THE SECOND CHANNEL, AND NEVER THE ONLY ONE. Inside the same session block so it
        # reads the opt-in the email leg's transaction saw, and AFTER the email so a
        # WhatsApp failure can never be what stops the channel of record going out.
        #
        # Only on the run that ENDS the job: email delivered, or the last attempt. A run
        # whose email failed is retried, and a WhatsApp sent on every retry reached the
        # client once per attempt. Later runs (`workers/mail_again`) bring the email alone.
        whatsapp = (
            await _whatsapp_leg(session, tenant_id=tenant_id, event=event, business=business)
            if (delivered or attempt >= WORKER_MAX_TRIES) and not mail_round(ctx.get("job_id"))
            else None
        )

    if whatsapp:
        # No number, ever (hard rule 6). "I got no WhatsApp" and "we never sent one" have
        # different owners and are otherwise indistinguishable from outside.
        log.info(
            "account_notice_whatsapp", extra={"tenant_id": str(tenant_id), "outcome": whatsapp}
        )

    if delivered:
        log.info(
            "account_notice_sent",
            extra={
                "tenant_id": str(tenant_id),
                "event": event,
                "recipients": len(delivered),
                "attempts": attempt,
            },
        )
        return "sent"

    if attempt < WORKER_MAX_TRIES:
        raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt))

    alert(
        "WORKER_DELIVERY",
        "account_notice_exhausted",
        detail=(
            f"account notice ({event}) undelivered after {attempt} attempt(s); the client has not "
            "been told their account state changed"
        ),
        tenant_id=str(tenant_id),
    )
    return f"exhausted after {attempt}"


#: The WhatsApp template body a human must submit to Meta for approval, kept next to the
#: code that fills it so the two cannot drift — the same construction as
#: `whatsapp.TEMPLATE_MISSED_CALL`, and like that one it is NOT YET APPROVED:
#:
#:     "WHYB Voice: the account for {{1}} has been closed. Check your email for the details
#:      and the date your records are erased."
#:
#: ONE variable, and it is the CLIENT's own business name — Meta requires a
#: business-initiated message to identify who is contacting the recipient. The DATE is
#: deliberately not a variable: a WhatsApp nudge must not be the artefact somebody relies
#: on for a legal deadline, and pointing at the email keeps the record and the notice in
#: one place.
#:
#: ⚠ EXTERNAL BLOCKER, not an engineering one: this template cannot be used until it is
#: submitted and approved in the WhatsApp Business account, which needs a BSP that has not
#: been chosen. Until then `whatsapp_enabled` is off, this leg returns `"disabled"`, and
#: the email is the whole notice — which is why the email is unconditional.
TEMPLATE_ACCOUNT_CLOSED: Final = "whyb_account_closed_v1"


async def _whatsapp_leg(
    session: AsyncSession, *, tenant_id: UUID, event: str, business: str
) -> str | None:
    """The opted-in second channel, or a word saying why there was none.

    Returns `None` when there was nothing to report and a short outcome otherwise, so the
    caller can log it without needing to know the recipient — this function never returns
    a number and never logs one.

    **THREE REFUSALS, AND ALL THREE FAIL CLOSED.** The channel must be switched on; the
    account must have an owner with a number on file; and that person must have a live
    grant in `whatsapp_alert_optin_ledger`, read through `resolve_destination` — the ONE
    implementation of "may we message this person", shared with the settings screen and
    the admin surface that capture it. An absent ledger row is treated as "no", never as
    consent (`Destination.opt_in_at`'s own comment).

    Only the CLOSED notice goes out on this channel. A reopening is good news that costs
    nothing to read a day later in an inbox, and spending a template send — and a client's
    opt-in — on it is not what they granted it for.
    """
    if event != NOTICE_CLOSED:
        return None
    if not get_settings().whatsapp_enabled:
        # Not a failure. The channel is off until a BSP is chosen and this template is
        # approved, and the email above is the whole notice — which is exactly why the
        # email is unconditional and this is not.
        return "disabled"
    destination = await resolve_destination(session, tenant_id)
    if destination is None:
        return "no_recipient"
    if destination.opt_in_at is None:
        # Meta policy and DPDP land in the same place. Permanent by nature: the same
        # ledger will be just as silent in two minutes, so this is reported and not
        # retried.
        return "not_opted_in"
    # THE TRANSPORT IS BUILT AFTER THE OPT-IN IS ESTABLISHED, and the order is
    # load-bearing rather than stylistic: `scripts/check_compliance_invariants.
    # unevidenced_messages` reads the enclosing function and requires the `opt_in_at`
    # guard to sit ABOVE the call that produces a sender. A send site that acquires its
    # transport first reads, to that check and to a person, as one that could message
    # before it asked.
    transport = get_whatsapp_transport()
    # AWAITED, not `to_thread`: `WhatsAppTransport.send` is async by design (it talks
    # HTTP to Meta from inside an already-async worker), unlike the SMTP transport above.
    result = await transport.send(
        WhatsAppMessage(
            to_e164=destination.to_e164,
            template=TEMPLATE_ACCOUNT_CLOSED,
            locale=get_settings().whatsapp_template_locale,
            variables=(business,),
        )
    )
    if result.status is SendStatus.DELIVERED:
        return "delivered"
    # NOT retried, and that is the decision rather than an omission: the email is the
    # channel of record and it has already been sent or has its own ladder. A second
    # ladder for the nudge would double the failure surface of a message whose whole job
    # is to make somebody open the first one.
    return f"undelivered:{result.status}"


async def enqueue_notice_address_changed(
    session: AsyncSession, *, tenant_id: UUID, to: str
) -> None:
    """Tell the address being REPLACED that it will stop receiving this account's notices.

    OWASP's control for changing a registered address is a notification-only message to the
    still-current address beside the confirmation the new one must return
    (`owasp.org/www-community/pages/controls/Changing_Registered_Email_Address_For_An_
    Account`, read via the OWASP www-community repository on 4 Sep 2026; EVIDENCE CLASS:
    VENDOR-PUBLISHED). An owner's own change has the second half too: the new address enters a
    code first (`tenancy/billing_address`, D-1232). An operator's does not, being made for a
    client they have spoken to.

    Does not commit; the notice and the edit it announces share the caller's transaction.
    """
    await enqueue_outbox(
        session,
        job=NOTICE_JOB,
        payload={
            "tenant_id": str(tenant_id),
            "event": NOTICE_ADDRESS_CHANGED,
            # The recipient, because by delivery time the row no longer carries it.
            "to": to,
        },
    )


async def enqueue_closure_notice(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    event: str,
    erase_on: str | None = None,
    reason: str | None = None,
    erase_now: bool = False,
    by_owner: bool = False,
    suspended: bool = False,
    numbers_lost: int = 0,
    auto_recharge_ended: bool = False,
    paused_campaigns: int = 0,
    cancelled_starts: int = 0,
    paused_follow_ups: int = 0,
    booking_calls_off: bool = False,
    calls_not_made: int = 0,
    unused_credit_inr: Decimal = Decimal("0"),
) -> None:
    """Promise the client's notice, in the caller's transaction.

    THE PRODUCER LIVES BESIDE THE JOB, which is the shape `whatsapp.
    enqueue_hot_lead_whatsapp` and `deletion.request_erasure` already use, and here it is
    also what keeps the job name checkable: `scripts/check_job_wiring` resolves an enqueue
    argument through module-level constants IN THE CALLING FILE, so a route importing
    `NOTICE_JOB` and passing the alias is a name that script cannot read — and an
    unresolvable job name is exactly the hole it exists to find. One enqueue site, in the
    module that owns the literal, and the console just says what happened.

    Does not commit. The outbox row and the closure it announces must share one
    transaction (BACKEND-PATTERNS §4): a closure with no notice is a client who finds out
    from a caller, and a notice with no closure is a client told their business was shut
    down when it was not.

    `erase_on` is the IST day as `2027-01-24`; `erase_now` is a closing with no wait;
    `by_owner` one the owner made from the dashboard; `unused_credit_inr` what the closing
    forfeits (D-699). The rest
    belong to a reopening: whether outgoing calls are still stopped, what the closing ended
    (`closure.since_closed`) and what came back paused (`reopened.keep_quiet`), read in the
    transaction that reopened it.
    """
    await enqueue_outbox(
        session,
        job=NOTICE_JOB,
        payload={
            "tenant_id": str(tenant_id),
            "event": event,
            "erase_on": erase_on,
            "reason": reason,
            "erase_now": erase_now,
            "by_owner": by_owner,
            "suspended": suspended,
            "numbers_lost": numbers_lost,
            "auto_recharge_ended": auto_recharge_ended,
            "paused_campaigns": paused_campaigns,
            "cancelled_starts": cancelled_starts,
            "paused_follow_ups": paused_follow_ups,
            "booking_calls_off": booking_calls_off,
            "calls_not_made": calls_not_made,
            "unused_credit_inr": str(unused_credit_inr),
        },
    )


async def enqueue_suspension_notice(
    session: AsyncSession, *, tenant_id: UUID, suspended: bool, reason: str | None = None
) -> None:
    """Promise the client's email about a suspension, or its lifting, in the transaction that
    makes it. `reason` is sent as the operator typed it, which the console says beside the box."""
    await enqueue_outbox(
        session,
        job=NOTICE_JOB,
        payload={
            "tenant_id": str(tenant_id),
            "event": NOTICE_SUSPENDED if suspended else NOTICE_SUSPENSION_LIFTED,
            "reason": reason if suspended else None,
        },
    )


async def sweep_due_erasures(ctx: dict[str, Any]) -> str:
    """Hourly. File the tenant erasure for every account whose grace window has run out.

    Hourly rather than nightly because the window is a PROMISE with a date on it, and the
    same promise is what bounds the other direction: a client who asked us to erase now
    (`bring_erasure_forward`) should not wait until 08:40 IST for a deadline they set for this
    afternoon. An hour is the coarsest tick that keeps "erased on the date we told you"
    true in both directions.

    **This does not erase anything.** It calls `request_tenant_erasure`, which writes the
    request row and queues `execute_tenant_erasure` in one transaction — the same path the
    console's own button takes, so there is exactly one filing point and exactly one
    eraser. Nothing here duplicates a statement from `workers/retention.py`.

    **Already-filed is a success, not a skip.** `request_tenant_erasure` dedupes on the
    open request under an advisory lock and a partial unique index, so a tick that overlaps
    a slow predecessor converges on one request rather than minting a second. This
    therefore needs no cursor and no lease of its own. It does not reset the account's
    failure count, though: an account due again with its request already open is one whose
    erasure job has not completed.

    A tenant that fails does not fail the tick, and the count of failures is alerted
    AFTER the sweep — the shape `apply_retention` was rewritten into, for the reason it
    was: one bad row must not silently postpone every account behind it, and a deadline
    slipping is something an operator has to be told about rather than something they find
    in a log stream. Every attempt is stamped on the account and `due_erasures` orders by
    that stamp, so accounts that keep failing go behind the rest of a bounded batch instead
    of filling it; one that fails `ERASURE_STUCK_AFTER` ticks running is named in
    `closure_erasure_stuck`.
    """
    async with admin_session() as directory:
        due = await due_erasures(directory, limit=SWEEP_BUDGET)

    filed = 0
    failed = 0
    stuck: list[UUID] = []
    for tenant_id, reason in due:
        try:
            async with tenant_session(tenant_id) as scoped:
                record = await request_tenant_erasure(
                    scoped,
                    tenant_id=tenant_id,
                    # The operator's own words, carried onto the certificate so it says
                    # WHY this client's data went rather than "scheduled". Falls back to a
                    # sentence rather than an empty string: `tenant_erasure_requests.reason`
                    # is what a person reads next year.
                    reason=reason or "Grace period after account closure elapsed.",
                )
                # An erasure filed on an earlier tick that is STILL open is a deadline
                # slipping, not a success: the account is only due again because the job
                # has not marked it erased. Counted like a failed tick, so one whose job
                # keeps rolling back is named in `closure_erasure_stuck` rather than having
                # its count reset every hour.
                waiting = await record_erasure_attempt(
                    scoped, tenant_id=tenant_id, filed=not record.already_open
                )
            if record.already_open and waiting >= ERASURE_STUCK_AFTER:
                stuck.append(tenant_id)
        except ProblemError as exc:
            # `assert_erasable` refused. An account restored between the read and the
            # write — `tenant_not_closed` — is the undo working as designed and must not
            # page anybody: the restore cleared `erase_after`, so the next tick will not
            # see it again. Any other refusal is a promised erasure date slipping.
            if exc.code == "tenant_not_closed":
                log.info("closure_sweep_refused", extra={"tenant_id": str(tenant_id)})
                continue
            log.error(
                "closure_sweep_tenant_refused",
                extra={"tenant_id": str(tenant_id), "code": exc.code},
            )
        except Exception:
            log.exception("closure_sweep_tenant_failed", extra={"tenant_id": str(tenant_id)})
        else:
            filed += 1
            log.warning(
                "closure_sweep_filed",
                extra={"tenant_id": str(tenant_id), "request_id": str(record.id)},
            )
            continue
        failed += 1
        if await _record_failure(tenant_id) >= ERASURE_STUCK_AFTER:
            stuck.append(tenant_id)

    cleared, uncleared = await _clear_erased_accounts()
    totals = {
        "due": len(due),
        "filed": filed,
        "failed": failed,
        "erased_cleared": cleared,
        "erased_failed": uncleared,
    }
    log.info("closure_sweep", extra=totals)
    if failed:
        alert(
            "WORKER_TERMINAL",
            "closure_sweep_incomplete",
            detail=(
                f"{failed} of {len(due)} account(s) past their erasure date were not "
                "filed this tick. Their data is still held past the date the client was "
                "given; the sweep runs again in an hour and will retry them."
            ),
        )
    if uncleared:
        alert(
            "WORKER_TERMINAL",
            "erased_accounts_still_open",
            detail=(
                f"{uncleared} erased account(s) could not be checked for lead sources and "
                "saved sign-ins still open, so new people's details may still reach them. "
                "The sweep tries again; read erased_account_clear_failed for the account ids."
            ),
        )
    if stuck:
        named = ", ".join(str(tenant_id) for tenant_id in stuck[:STUCK_NAMED])
        more = f" and {len(stuck) - STUCK_NAMED} more" if len(stuck) > STUCK_NAMED else ""
        alert(
            "WORKER_TERMINAL",
            "closure_erasure_stuck",
            detail=(
                f"{len(stuck)} account(s) past their erasure date have not been erased "
                f"on {ERASURE_STUCK_AFTER} or more hourly ticks in a row: {named}{more}. "
                "Another tick will not clear this. Either filing failed (read their "
                "closure_sweep_tenant_failed and closure_sweep_tenant_refused log lines) "
                "or the filed erasure job did not complete (fix its cause, then "
                "`python -m scripts.redrive_tenant_erasures --apply`)."
            ),
        )
    return json.dumps(totals)


async def _erased_accounts(after: str | None, limit: int) -> list[UUID]:
    async with admin_session() as directory:
        rows = await directory.execute(
            text(
                "SELECT id FROM organizations WHERE deleted_at IS NOT NULL "
                "AND (CAST(:after AS uuid) IS NULL OR id > CAST(:after AS uuid)) "
                "ORDER BY id LIMIT :limit"
            ),
            {"after": after, "limit": limit},
        )
        return [UUID(str(row)) for row in rows.scalars()]


async def _clear_erased_accounts() -> tuple[int, int]:
    """One page of erased accounts per tick, the next tick continuing after it. Returns
    (accounts that had something open, accounts that failed)."""
    cursor = WalkCursor(ERASED_WALK)
    cleared = failed = 0
    for tenant_id in await rotating_page(ERASED_WALK, _erased_accounts, limit=SWEEP_BUDGET):
        try:
            async with tenant_session(tenant_id) as scoped:
                grants = await held_grants(scoped, tenant_id=tenant_id)
                ended = await clear_erased_account(scoped, tenant_id=tenant_id)
            await withdraw(grants)
        except Exception:
            failed += 1
            log.exception("erased_account_clear_failed", extra={"tenant_id": str(tenant_id)})
        else:
            if any(ended.values()):
                cleared += 1
                log.warning("erased_account_cleared", extra={"tenant_id": str(tenant_id), **ended})
        await cursor.reached_key(str(tenant_id))
    return cleared, failed


async def _record_failure(tenant_id: UUID) -> int:
    """Count a failed tick against the account. A failure to count is logged rather than
    raised, so it cannot end the sweep for the accounts behind this one."""
    try:
        async with tenant_session(tenant_id) as scoped:
            return await record_erasure_attempt(scoped, tenant_id=tenant_id, filed=False)
    except Exception:
        log.exception("closure_sweep_mark_failed", extra={"tenant_id": str(tenant_id)})
        return 0


__all__ = [
    "NOTICE_ADDRESS_CHANGED",
    "NOTICE_CLOSED",
    "NOTICE_EVENTS",
    "NOTICE_JOB",
    "NOTICE_RESTORED",
    "NOTICE_SUSPENDED",
    "NOTICE_SUSPENSION_LIFTED",
    "SWEEP_BUDGET",
    "SWEEP_MINUTE",
    "account_recipients",
    "enqueue_closure_notice",
    "enqueue_notice_address_changed",
    "enqueue_suspension_notice",
    "notify_account_closed",
    "sweep_due_erasures",
]
