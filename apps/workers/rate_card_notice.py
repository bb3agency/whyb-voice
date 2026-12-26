"""Telling every client with a wallet that the credit-pack rates are changing — BEFORE they do.

The founder's decision of 8 Sep 2026, in one sentence: a new rate card is dated at least
thirty days out (`billing/list_rates.CARD_NOTICE_DAYS`), and every client whose top-ups it
would price is told when it is RECORDED, not when it takes effect. A notice that arrives on
the morning the price moves is not notice.

═══ WHAT THE EMAIL HAS TO SAY, AND THE SENTENCE THAT STOPS A SUPPORT CALL ═══

Three things: the new per-minute rates on both voice qualities, the date they start, and —
the part everyone will actually write in about — that credit they have ALREADY BOUGHT keeps
the rates it was bought at. That last one is not reassurance, it is how the product works:
`credit_lots` freezes a purchase's two ₹/min figures onto the lot it opens, and every minute
is debited against the lot it is spent from, so a later card cannot reach money already
paid (Terms §6.1 promises exactly this, and the lot is what makes the promise structural
rather than a policy somebody has to remember).

No rupee figure in this module is a literal. Every rate is read back from the card being
announced (`list_rates.card_at` at that card's own instant), so an email cannot quote a
price the platform will not charge.

═══ WHY TWO JOBS ═══

`fan_out_rate_card_notice` is the promise the ops console makes in the same transaction as
the card (`enqueue_outbox_once`, keyed on the date, so a retried outbox delivery cannot mail
the whole book twice). It enqueues one CHILD promise per client, keyed on the date AND the
tenant, which is what makes the fan-out itself idempotent: a parent that is retried after
enqueuing half its children converges on exactly one notice each, decided by a unique index
rather than by the parent remembering how far it got.

`notify_rate_card_change` sends one email to one client. A client that fails is one client
that failed — `account_closure.sweep_due_erasures`' shape, for its reason: one bad row must
not silently swallow the notice for every account behind it.

═══ A CARD WITHDRAWN AFTER THE EMAIL WENT ═══

`notify_rate_card_change` writes `rate_card.notice_sent` for each client it mailed. When the card
is withdrawn, `fan_out_rate_card_withdrawal` promises exactly those clients one more email: the
change will not happen. It names no price. A notice in flight while the card is withdrawn queues
its own correction once it has been sent, so neither order leaves a client with a false date.

═══ WHO IS EXCLUDED, AND ON WHAT EVIDENCE ═══

MANAGED (invoiced) clients. Their rates are negotiated and live in their `plans` row; the
credit-pack card does not price them, so telling them their prices are changing would be
false. The line is drawn with `billing/rates.PREPAID_TIERS` — the same constant
`compliance.service.credits_exhausted` and `wallet_alerts.notify_low_balance` draw it with —
never with a literal, because three copies of "who has a wallet" is how one of them drifts.

═══ HARD RULE 6 ═══

No log line here carries an address, a business name or a rupee figure. Tenant ids and the
recipient's DOMAIN (`transport._domain`), which is what that helper exists for.
"""

from __future__ import annotations

import asyncio
from collections.abc import Mapping, Sequence
from datetime import UTC, datetime, time, timedelta
from decimal import Decimal
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s
from whyb_shared.calling_window import IST

from apps.api.billing.display import exact_inr
from apps.api.billing.list_rates import PRICE_NOTICE_ACCOUNTS, card_is_withdrawn
from apps.api.billing.rates import PREPAID_TIERS, VOICE_TIERS, VoiceTier, voice_tier_label
from apps.api.billing.service import plan_tier_of, rate_card_at
from apps.api.compliance.audit import write_audit
from apps.api.core.alerting import alert
from apps.api.core.logging import get_logger
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.transport import EmailPurpose, _domain, get_transport
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.reliability.service import enqueue_outbox_once
from apps.api.team_alerts.departed import account_alert_address
from apps.api.tenancy.members import account_is_open
from apps.workers.auth_email import CONSOLE_BASE
from apps.workers.email_render import Email, billing_reason, product_email

log = get_logger(__name__)

#: The ARQ function name for the per-client half, registered in
#: `apps/workers/settings.FUNCTIONS`. The outbox dispatcher publishes `job` verbatim, so
#: this string IS the contract with the worker (`scripts/check_job_wiring.py` is the gate).
#: The fan-out's own name is `ops/config_routes.RATE_CARD_NOTICE_JOB`, declared beside the
#: route that enqueues it, exactly as `compliance/tenant_erasure.py` declares its own.
NOTICE_JOB: Final = "notify_rate_card_change"

#: The per-client half of the correction, and the audit row that says who is owed one.
WITHDRAWN_NOTICE_JOB: Final = "notify_rate_card_withdrawn"
NOTICE_SENT_ACTION: Final = "rate_card.notice_sent"

#: How many clients one fan-out tick will enqueue for. Bounded like every sweep in this
#: fleet. It is a number WE provision — the count of accounts that have signed — not a
#: caller's row count, and a book longer than this is a fact an operator has to know about
#: rather than one a job may quietly truncate, so overflow is ALERTED and not paged past:
#: the notice is a commitment with a date on it and a client silently missed from it is the
#: failure this whole module exists to prevent.
FANOUT_BUDGET: Final = 2000

#: Seconds before each retry, indexed by the attempt that just failed — one shorter than the
#: budget, because the last attempt has nothing after it (`wallet_alerts.RETRY_BACKOFF_S`'
#: shape). Paced slowly: nobody is on a screen waiting for this, and the date it carries is
#: thirty days out.
RETRY_BACKOFF_S: tuple[float, ...] = (60.0, 300.0)

#: Ordered by id so a budget that truncates truncates the same way twice and an operator
#: comparing two ticks is comparing the same list. The wallet filter is in SQL, ahead of the
#: LIMIT: filtered after it, managed accounts used up the budget and the prepaid clients past it
#: were never told. An account without a billing address is on the list: the notice goes to its
#: owner (`account_alert_address`), and one that reaches nobody alarms.
_WALLET_TENANTS = (
    f"SELECT id FROM organizations WHERE {PRICE_NOTICE_ACCOUNTS} ORDER BY id LIMIT :limit"
)

_ORG = "SELECT slug, name FROM organizations WHERE id = :tid"


def minute_prices(
    cells: Mapping[str, Mapping[VoiceTier, Decimal]],
) -> tuple[tuple[str, Decimal], ...]:
    """The card as a client reads it: one price per voice, by the name we sell the voice as.

    Every pack sells a minute at the same price (D-1182). A card where they differ raises
    rather than telling a client the wrong price.
    """
    prices = []
    for voice in VOICE_TIERS:
        (price,) = {rates[voice] for rates in cells.values()}
        prices.append((voice_tier_label(voice), price))
    return tuple(prices)


def compose(
    *, starts_on: str, prices: Sequence[tuple[str, Decimal]], business: str, slug: str
) -> Email:
    """The email, in a business owner's words.

    **THE SECOND LINE IS THE ONE THAT MATTERS**, and it is the one that stops the
    support call: a client who reads "your rates are going up" assumes the credit sitting in
    their account just lost value. It has not, and it cannot — every purchase froze its own
    rates when it was made — so the mail says so before it lists anything.

    Nothing here is a code, an identifier or our vocabulary: no "tier", no "pack id", no
    "lot", no vendor name. The reader runs a clinic, not a billing system.
    """
    return product_email(
        subject=f"Your calling rates change on {starts_on}",
        preheader="Credit you have already bought is not affected.",
        heading="Your rates are changing",
        lines=[
            f"From {starts_on}, the per-minute rates for new calling credit are changing.",
            "Credit you have already bought is NOT affected. Every top-up keeps the rates it "
            "was bought at for as long as that credit lasts, so nothing you have already paid "
            "for changes price.",
            f"The rates below apply only to credit you buy on or after {starts_on}. You can "
            "buy credit at today's rates any time before then.",
        ],
        facts=[
            (f"A minute on {label}", f"{exact_inr(price)}, whatever amount you buy")
            for label, price in prices
        ],
        cta="See your credit",
        url=f"{CONSOLE_BASE}/c/{slug}/credits",
        reason=billing_reason(business),
    )


def compose_withdrawn(*, starts_on: str, business: str, slug: str) -> Email:
    return product_email(
        subject=f"Your calling rates will not change on {starts_on}",
        preheader="The change we wrote to you about is called off.",
        heading="Your rates are not changing",
        lines=[
            f"We wrote to you that your calling rates would change on {starts_on}. That change "
            "is called off.",
            "Nothing changes on that date, and you do not have to do anything.",
        ],
        cta="See your credit",
        url=f"{CONSOLE_BASE}/c/{slug}/credits",
        reason=billing_reason(business),
    )


def _starts_on(effective_from: datetime) -> str:
    """The date a client reads: IST, spelled out. UTC in the DB, IST at the edge — and an
    email is an edge. A client in Hyderabad reading "14 October" must not be told "13
    October" because the instant was rendered in the server's zone."""
    return effective_from.astimezone(IST).strftime("%-d %B %Y")


def _aware(value: str) -> datetime:
    """The payload's instant, in UTC. The console records a card at midnight in India and withdraws
    it at the same instant as the server gives it back, in UTC, and the ledger row and the
    correction's key are its text. A payload that somehow lost its offset would resolve a card in
    the process's timezone, so it is refused rather than assumed."""
    parsed = datetime.fromisoformat(value)
    if parsed.tzinfo is None:
        raise ValueError("a rate card notice carries an aware instant")
    return parsed.astimezone(UTC)


async def fan_out_rate_card_notice(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """One promise per client with a wallet, for one recorded card.

    **THE FAN-OUT IS ITSELF IDEMPOTENT AND DOES NOT REMEMBER HOW FAR IT GOT.** Each child is
    `enqueue_outbox_once` keyed on `(date, tenant)`, so a parent retried after enqueuing half
    the book converges on exactly one notice each — decided by a unique index rather than by
    a cursor this job would have to keep, and would have to keep correctly across a crash.

    The two stores are touched in SEQUENCE and never at once: `db/session.py` runs
    `max_overflow=0` and is safe only because no path holds two sessions, so the tenant
    directory is read and closed before the outbox is written.
    """
    # PARSED AND DISCARDED, DELIBERATELY: the instant is not needed here (the children
    # carry it verbatim), but a payload whose date is malformed or naive must fail on the
    # PARENT rather than on every one of its children, an hour of retries later.
    _aware(str(payload["effective_from"]))
    async with admin_session() as directory:
        rows = (
            await directory.execute(
                text(_WALLET_TENANTS),
                # One past the budget, so exactly `FANOUT_BUDGET` clients is not a truncation.
                {"limit": FANOUT_BUDGET + 1, "tiers": list(PREPAID_TIERS)},
            )
        ).all()
    prepaid = [UUID(str(row[0])) for row in rows[:FANOUT_BUDGET]]
    if len(rows) > FANOUT_BUDGET:
        # NOT a silent truncation. The notice is a commitment with a date on it; a client
        # missed from it is the exact failure this module exists to prevent, so the budget
        # being reached is something an operator is told about rather than something they
        # find by being asked why they were never told.
        alert("WORKER_DELIVERY", "rate_card_notice_fanout_budget_reached")
        log.warning("rate_card_notice_budget", extra={"budget": FANOUT_BUDGET})
    enqueued = 0
    async with untenanted_session() as session:
        for tenant_id in prepaid:
            message = await enqueue_outbox_once(
                session,
                job=NOTICE_JOB,
                payload={"tenant_id": str(tenant_id), "effective_from": payload["effective_from"]},
                dedupe_key=f"rate-card-notice:{payload['effective_from']}:{tenant_id}",
            )
            enqueued += message is not None
    log.info(
        "rate_card_notice_fanned_out",
        extra={"prepaid": len(prepaid), "enqueued": enqueued},
    )
    return f"enqueued:{enqueued}"


async def notify_rate_card_change(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """One notice for one client.

    The plan tier is re-read HERE rather than trusted from the fan-out for
    `wallet_alerts.notify_low_balance`'s reason: it is still true a minute later, and an
    account that moved onto an invoiced plan between the fan-out and this send must not be
    told about a card that does not price them.
    """
    tenant_id = UUID(str(payload["tenant_id"]))
    effective_from = _aware(str(payload["effective_from"]))
    attempt = job_try(ctx)

    async with tenant_session(tenant_id) as session:
        if await plan_tier_of(session, tenant_id) not in PREPAID_TIERS:
            return "not_prepaid"
        row = (await session.execute(text(_ORG), {"tid": tenant_id})).first()
        if row is None:
            # The tenant went away between the fan-out and this send. Nothing to do and
            # nothing wrong: an erasure does exactly this.
            return "tenant_missing"
        # The card being announced, at its own instant and at this client's own price where they
        # have one (D-1183): what a purchase made that morning will freeze.
        cells = (await rate_card_at(session, tenant_id=tenant_id, at=effective_from)).cells
        # Nothing changes for this client that day: their own price stays where it is, or the
        # card was withdrawn after this notice was queued.
        before = await rate_card_at(
            session, tenant_id=tenant_id, at=effective_from - timedelta(microseconds=1)
        )
        if before.cells == cells:
            return "price_unchanged"
        address = await account_alert_address(session, tenant_id=tenant_id)
    slug, business = row
    if address is None:
        # NOT a retry: the row will be just as empty in five minutes, and burning the ladder
        # to discover that hides the real problem — a client whose prices are changing has
        # no address on file (`wallet_alerts` argues the same split).
        alert("WORKER_DELIVERY", "rate_card_notice_no_billing_email")
        log.warning("rate_card_notice_no_address", extra={"tenant_id": str(tenant_id)})
        return "no_billing_email"

    starts_on = _starts_on(effective_from)
    message = compose(
        starts_on=starts_on,
        prices=minute_prices(cells),
        business=str(business),
        slug=str(slug),
    )
    if not await _mail(address, message):
        # `arq.Retry` and not a plain raise: arq retries a job for `Retry`, `RetryJob` or
        # `CancelledError` and nothing else, so anything else here is terminal on the first
        # attempt and `max_tries` decorative (`outbound_webhooks.py` documents it).
        log.warning(
            "rate_card_notice_send_failed",
            extra={
                "tenant_id": str(tenant_id),
                "recipient_domain": _domain(address),
                "attempt": attempt,
            },
        )
        raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt))
    log.info("rate_card_notice_sent", extra={"tenant_id": str(tenant_id)})
    async with untenanted_session() as session:
        await write_audit(
            session,
            action=NOTICE_SENT_ACTION,
            actor_type="system",
            tenant_id=tenant_id,
            object_type="platform_list_rates",
            object_id=effective_from.isoformat(),
        )
        if await card_is_withdrawn(session, effective_from=effective_from):
            await _owe_correction(session, tenant_id=tenant_id, effective_from=effective_from)
    return "sent"


async def _mail(to: str, message: Email) -> bool:
    transport = get_transport(EmailPurpose.BILLING)
    # OFF THE EVENT LOOP (D-159's class): the SMTP transport is synchronous socket I/O on a
    # timeout budget, and awaiting it inline stalls every other job on this worker.
    return await asyncio.to_thread(
        lambda: transport.send(to=to, subject=message.subject, body=message.text, html=message.html)
    )


async def _owe_correction(
    session: AsyncSession, *, tenant_id: UUID, effective_from: datetime
) -> bool:
    message = await enqueue_outbox_once(
        session,
        job=WITHDRAWN_NOTICE_JOB,
        payload={"tenant_id": str(tenant_id), "effective_from": effective_from.isoformat()},
        dedupe_key=f"rate-card-withdrawn:{effective_from.isoformat()}:{tenant_id}",
    )
    return message is not None


async def _changes_that_day(session: AsyncSession, *, tenant_id: UUID, at: datetime) -> bool:
    """Whether this client's rates still move on the India day of `at`: a card typed wrong is
    withdrawn and a right one dated for the same day, whose own notice says what changes. "Nothing
    changes on that date" beside it would be false."""
    day = datetime.combine(at.astimezone(IST).date(), time(0, 0), IST)
    tick = timedelta(microseconds=1)
    before = await rate_card_at(session, tenant_id=tenant_id, at=day - tick)
    after = await rate_card_at(session, tenant_id=tenant_id, at=day + timedelta(days=1) - tick)
    return before.cells != after.cells


async def fan_out_rate_card_withdrawal(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """One promise per client who was mailed the card that is now withdrawn."""
    del ctx
    effective_from = _aware(str(payload["effective_from"]))
    async with untenanted_session() as session:
        told = (
            await session.execute(
                text(
                    "SELECT DISTINCT tenant_id FROM audit_log "
                    "WHERE action = :action AND object_id = ANY(:at) AND tenant_id IS NOT NULL"
                ),
                {
                    "action": NOTICE_SENT_ACTION,
                    # The rows written before `_aware` settled on UTC name it in India's offset.
                    "at": [
                        at.isoformat() for at in (effective_from, effective_from.astimezone(IST))
                    ],
                },
            )
        ).scalars()
        owed = [
            await _owe_correction(
                session, tenant_id=UUID(str(tenant_id)), effective_from=effective_from
            )
            for tenant_id in told.all()
        ]
    log.info("rate_card_withdrawal_fanned_out", extra={"enqueued": sum(owed)})
    return f"enqueued:{sum(owed)}"


async def notify_rate_card_withdrawn(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    """Tell one client that the change they were mailed about will not happen."""
    tenant_id = UUID(str(payload["tenant_id"]))
    effective_from = _aware(str(payload["effective_from"]))
    attempt = job_try(ctx)
    async with tenant_session(tenant_id) as session:
        if not await account_is_open(session, tenant_id):
            return "account_closed"
        row = (await session.execute(text(_ORG), {"tid": tenant_id})).first()
        if await _changes_that_day(session, tenant_id=tenant_id, at=effective_from):
            return "another_change_that_day"
        address = await account_alert_address(session, tenant_id=tenant_id)
    if row is None or address is None:
        return "no_billing_email"
    message = compose_withdrawn(
        starts_on=_starts_on(effective_from), business=str(row[1]), slug=str(row[0])
    )
    if await _mail(address, message):
        log.info("rate_card_withdrawal_sent", extra={"tenant_id": str(tenant_id)})
        return "sent"
    if attempt < WORKER_MAX_TRIES:
        raise Retry(defer=ladder_delay_s(RETRY_BACKOFF_S, attempt))
    alert(
        "WORKER_DELIVERY",
        "rate_card_withdrawal_undelivered",
        detail="a client told of a price change was not told that it is called off",
        tenant_id=str(tenant_id),
    )
    return "undelivered"


__all__ = [
    "FANOUT_BUDGET",
    "NOTICE_JOB",
    "NOTICE_SENT_ACTION",
    "RETRY_BACKOFF_S",
    "WITHDRAWN_NOTICE_JOB",
    "compose",
    "compose_withdrawn",
    "fan_out_rate_card_notice",
    "fan_out_rate_card_withdrawal",
    "minute_prices",
    "notify_rate_card_change",
    "notify_rate_card_withdrawn",
]
