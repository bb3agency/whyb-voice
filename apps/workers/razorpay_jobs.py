"""Razorpay background work (D-699): auto-recharge, reconciliation, client payment emails.

- `sweep_auto_recharge` (every five minutes): fails charges Razorpay never answered,
  reads the state of mandates whose `token.*` webhook has not arrived, withdraws the
  approval of a closed account or a member who left, and starts a
  recharge for each wallet below its threshold. One recharge in flight per tenant is a
  database fact (`ux_auto_recharge_charges_one_pending`), so two overlapping sweeps cannot
  double-charge.
- `reconcile_razorpay` (daily): `billing/reconciliation.reconcile`, after an alarm for every
  dispute whose last day is near and that nobody has answered (`billing/disputes`).
- `settle_waiting_refunds` (daily): every refund still open, whatever its age, read at Razorpay
  (`billing/reconciliation.settle_open_refunds`); one that stays open too long is alarmed.
- `send_payment_notice` (outbox job `auto_recharge.PAYMENT_NOTICE_JOB`): the client email for a
  payment our staff recorded or the reconciliation found, a recharge started, captured or
  failed, a mandate confirmed or ended, auto-recharge switched off or at its monthly limit, and,
  to the owners too, a dispute opened or decided and the monthly limit that stopped outgoing
  calls. The words are the client's view: no internals, and Razorpay is named only as the
  payment gateway.

Every sweep is bounded: it walks `auto_recharge_settings` rows (opted-in tenants only),
never the whole fleet.
"""

from __future__ import annotations

import asyncio
from dataclasses import dataclass
from datetime import UTC, date, datetime, timedelta
from decimal import Decimal
from typing import Any, Final
from uuid import UUID

from arq import Retry
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from whyb_shared.backoff import ladder_delay_s

from apps.api.billing.auto_recharge import (
    due_tenants,
    expire_unanswered,
    maybe_start_recharge,
    pending_mandates,
    refresh_pending_mandate,
    standing_mandates,
    withdraw_orphaned_mandate,
)
from apps.api.billing.caps import read_caps, read_spend_counters
from apps.api.billing.display import display_count, display_inr, exact_inr
from apps.api.billing.dispute_hold import dispute_hold_active
from apps.api.billing.disputes import alarm_unanswered
from apps.api.billing.first_payment import still_to_pay_inr
from apps.api.billing.payments import payment_capability
from apps.api.billing.plans import ist_month_window
from apps.api.billing.reconciliation import reconcile, settle_open_refunds
from apps.api.billing.service import current_billing_month, get_balance, to_paise
from apps.api.campaigns.number_holds import held_from, keeps_for_dispute, rents_numbers
from apps.api.compliance.service import (
    account_dial_blockers,
    account_stopped_blocker,
    credits_exhausted,
    spend_capped,
)
from apps.api.core.alerting import alert
from apps.api.core.email_layout import LookName, Tone
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.owner_text import ist_day, ist_moment, month_words
from apps.api.core.queue import WORKER_MAX_TRIES, job_try
from apps.api.core.settings import get_settings
from apps.api.core.transport import EmailPurpose, get_transport
from apps.api.db.session import admin_session, tenant_session, untenanted_session
from apps.api.go_live.guide import read_go_live
from apps.api.ops.admin_warnings import send_whatsapp
from apps.api.team_alerts.departed import account_alert_address
from apps.api.tenancy.closure import read_closure
from apps.workers.account_closure import account_recipients
from apps.workers.auth_email import CONSOLE_BASE
from apps.workers.email_render import Email, account_reason, billing_reason, product_email
from apps.workers.fleet_walk import WalkBudget, resumed_walk
from apps.workers.whatsapp import resolve_destination

log = get_logger(__name__)

#: Minutes past the hour the recharge sweep runs, clear of :00/:30.
AUTO_RECHARGE_MINUTES: Final = frozenset({2, 7, 12, 17, 22, 27, 32, 37, 42, 47, 52, 57})
#: The reconciliation's daily slot, 07:25 IST (`settings.CRON_TIMEZONE`, D-709), before the
#: working day.
RECONCILE_HOUR_IST: Final = 7
RECONCILE_MINUTE: Final = 25

#: The open refunds' slot, once the reconciliation has read the last days' listing.
OPEN_REFUNDS_HOUR_IST: Final = 9
OPEN_REFUNDS_MINUTE: Final = 28

_RETRY_S: Final = (60.0, 300.0, 900.0)

#: How long each of the recharge sweep's four steps may take. Each asks Razorpay account by
#: account, and a slow answer in one must leave time for the last, which tops wallets up; the
#: next sweep, five minutes later, goes on after the last account reached.
RECHARGE_STEP: Final = timedelta(seconds=50)

#: Closed accounts too: a refund asked for before the closure still has to settle.
_EVERY_CLIENT_SQL: Final = "SELECT id FROM organizations WHERE deleted_at IS NULL ORDER BY id"


async def sweep_auto_recharge(ctx: dict[str, Any]) -> dict[str, int]:
    """One pass. A tenant whose recharge fails does not stop the others."""
    if not payment_capability().creates_orders:
        return {"skipped": 1}
    started = unconfirmed = expired = refreshed = withdrawn = failed = crashed = 0
    async with untenanted_session() as session:
        pending_tenants = [
            UUID(str(r[0]))
            for r in (
                await session.execute(
                    text(
                        "SELECT DISTINCT tenant_id FROM auto_recharge_charges "
                        "WHERE status = 'pending' ORDER BY tenant_id"
                    )
                )
            ).all()
        ]
    async for tenant_id in resumed_walk(
        "auto_recharge_expire", pending_tenants, WalkBudget(RECHARGE_STEP)
    ):
        try:
            expired += await expire_unanswered(tenant_id)
        except Exception:
            # One tenant's failure must not stop every other wallet's recharge this tick.
            log.exception("auto_recharge_expire_crashed", extra={"tenant_id": str(tenant_id)})
            crashed += 1
    async for tenant_id, customer_id, token_id in resumed_walk(
        "auto_recharge_refresh",
        await pending_mandates(),
        WalkBudget(RECHARGE_STEP),
        key=lambda mandate: str(mandate[0]),
    ):
        try:
            if await refresh_pending_mandate(tenant_id, customer_id, token_id):
                refreshed += 1
        except ProblemError:
            log.warning("auto_recharge_mandate_refresh_failed", extra={"tenant_id": str(tenant_id)})
        except Exception:
            log.exception(
                "auto_recharge_mandate_refresh_crashed", extra={"tenant_id": str(tenant_id)}
            )
            crashed += 1
    async for tenant_id in resumed_walk(
        "auto_recharge_withdraw", await standing_mandates(), WalkBudget(RECHARGE_STEP)
    ):
        try:
            withdrawn += await withdraw_orphaned_mandate(tenant_id)
        except ProblemError:
            log.warning("auto_recharge_mandate_not_withdrawn", extra={"tenant_id": str(tenant_id)})
        except Exception:
            log.exception(
                "auto_recharge_mandate_withdraw_crashed", extra={"tenant_id": str(tenant_id)}
            )
            crashed += 1
    async for tenant_id in resumed_walk(
        "auto_recharge_start", await due_tenants(), WalkBudget(RECHARGE_STEP)
    ):
        try:
            outcome = await maybe_start_recharge(tenant_id)
        except Exception:
            log.exception("auto_recharge_start_crashed", extra={"tenant_id": str(tenant_id)})
            crashed += 1
            continue
        started += outcome == "started"
        unconfirmed += outcome == "unconfirmed"
        failed += outcome == "failed"
    # Caught per tenant so one wallet cannot stop the rest, which also means the job never
    # raises and no job-failure alarm sees them. A declined payment (`failed` above) is the
    # client's and is emailed to them; a crash is ours and is alarmed here.
    if crashed:
        alert(
            "WORKER_TERMINAL",
            "auto_recharge_sweep_crashed",
            detail=(
                f"{crashed} tenant step(s) of the auto-recharge sweep raised this tick; those "
                "wallets were not expired, refreshed or topped up. Read the "
                "auto_recharge_*_crashed log lines for the tenant ids."
            ),
        )
    failed += crashed
    return {
        "started": started,
        "unconfirmed": unconfirmed,
        "expired": expired,
        "refreshed": refreshed,
        "withdrawn": withdrawn,
        "failed": failed,
    }


async def reconcile_razorpay(
    ctx: dict[str, Any], payload: dict[str, Any] | None = None
) -> dict[str, int]:
    """Daily, and at once when a delivery arrives signed with a secret we replaced
    (`billing/payment_routes.razorpay_webhook`)."""
    if not payment_capability().creates_orders:
        return {"skipped": 1}
    # Before Razorpay is asked: the last day of a dispute does not wait for its answer.
    await alarm_unanswered(now=datetime.now(UTC))
    try:
        report = await reconcile()
    except ProblemError as exc:
        # Once a day is the only time a payment whose delivery never came is credited, so one
        # moment without an answer is not left until tomorrow.
        if job_try(ctx) < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(_RETRY_S, job_try(ctx))) from exc
        alert("WORKER_DELIVERY", "razorpay_reconciliation_failed", problem_code=exc.code)
        raise
    return {
        "payments": report.payments_seen,
        "refunds": report.refunds_seen,
        "credited_late": len(report.credited_late),
        "disputes_late": len(report.disputes_recorded_late),
        "unexplained": len(report.unexplained),
    }


async def settle_waiting_refunds(ctx: dict[str, Any]) -> dict[str, int]:
    """Daily. Each client with a refund still open, read at Razorpay whenever it was asked for.
    A client that fails does not stop the others."""
    if not payment_capability().creates_orders:
        return {"skipped": 1}
    async with admin_session() as directory:
        tenants = [
            UUID(str(t)) for t in (await directory.execute(text(_EVERY_CLIENT_SQL))).scalars()
        ]
    probed = waiting = failed = 0
    async for tenant_id in resumed_walk("razorpay_open_refunds", tenants, WalkBudget()):
        probed += 1
        try:
            waiting += await settle_open_refunds(tenant_id) is not None
        except Exception as exc:
            failed += 1
            log.warning(
                "razorpay_open_refunds_unread",
                extra={"tenant_id": str(tenant_id), "error": type(exc).__name__},
            )
    unreached = len(tenants) - probed
    if failed or unreached:
        if job_try(ctx) < WORKER_MAX_TRIES:
            raise Retry(defer=ladder_delay_s(_RETRY_S, job_try(ctx)))
        alert(
            "WORKER_DELIVERY",
            "razorpay_reconciliation_failed",
            detail=f"Refunds still open could not be read for {failed} client(s), and "
            f"{unreached} were not reached. They are read again tomorrow.",
        )
    return {"waiting": waiting, "failed": failed, "unreached": unreached}


#: The notices about automatic top-ups, which go to one address (`account_alert_address`).
_TOP_UP_KINDS: Final = frozenset(
    {
        "recharge_started",
        "recharge_captured",
        "recharge_failed",
        "auto_recharge_disabled",
        "mandate_confirmed",
        "mandate_ended",
        "recharge_limit_reached",
        "payment_received",
        "payment_corrected",
        "statement_ready",
    }
)

_DISPUTE_KINDS: Final = frozenset({"dispute_won", "dispute_closed", "dispute_lost"})
#: The notices about outbound calling stopping or starting. They go to the account's owners as
#: well as its billing address (`account_recipients`): the owner is the person whose calls these
#: are, and who `dispute_hold.DISPUTE_HOLD_REASON` promises an email.
_OWNER_KINDS: Final = _DISPUTE_KINDS | {"dispute_opened", "spend_limit_reached"}

#: What else can keep outgoing calls stopped once a dispute is over, in the dial gate's order.
#: Business checks are left out: a dispute neither starts nor ends them.
_ALSO_STOPS: Final = frozenset({"spend_cap", "platform_fee_overdue"})


def _incoming_sentence(*, out_of_credit: bool) -> str:
    return (
        "Your calling credit has run out too, so incoming calls are not answered until you add "
        "credit."
        if out_of_credit
        else "Incoming calls keep working."
    )


def _numbers(count: int) -> str:
    return "numbers" if count > 1 else "number"


def _calls_after(*, still_paused: bool, out_of_credit: bool, also_stopped: str | None) -> str:
    """What the account's calls do once this dispute is decided. Its own pause is lifted, and
    nothing else is."""
    if still_paused:
        return (
            "Another payment is still disputed, so outgoing calls stay paused until it is "
            "resolved. " + _incoming_sentence(out_of_credit=out_of_credit)
        )
    if out_of_credit:
        return (
            "Your calling credit has run out, so calls are stopped, outgoing and incoming. They "
            "start again as soon as you add credit."
        )
    if also_stopped is not None:
        return f"The dispute no longer pauses outgoing calls, but this does: {also_stopped}"
    return "Outgoing calls are back on."


def compose_dispute(
    kind: str,
    *,
    amount_inr: str | None,
    balance_inr: str,
    still_paused: bool,
    business: str,
    slug: str,
    out_of_credit: bool = False,
    also_stopped: str | None = None,
    numbers: int = 0,
    keep_until: str | None = None,
) -> Email:
    """A dispute's outcome, in the client's words: what happened to the payment, what it
    did to their credit, and whether outbound calling is back. `keep_until`: the day its rented
    numbers are held unless the credit is back by then (D-860, D-1220)."""
    held = Decimal(amount_inr) if amount_inr else Decimal(0)
    balance = f"Your balance is now {display_inr(balance_inr)}."
    heading = "Your payment dispute is resolved"
    if kind == "dispute_lost":
        outcome = (
            "Your bank has decided the dispute: the payment goes back to you through your bank."
        )
        credit = f"So the {display_inr(held)} we held stays removed from your calling credit."
    else:
        outcome = "Your bank has decided the dispute: the payment stands."
        credit = f"The {display_inr(held)} we held is back in your calling credit."
        if kind == "dispute_closed":
            heading = "Your payment dispute is closed"
            outcome = "Your bank has closed the dispute. The payment stands."
    if held <= 0:
        credit = "Your calling credit did not change."
    return product_email(
        look="statement" if kind != "dispute_lost" else "agreement",
        subject=heading,
        preheader=outcome,
        heading=heading,
        lines=[
            outcome,
            f"{credit} {balance}",
            _calls_after(
                still_paused=still_paused, out_of_credit=out_of_credit, also_stopped=also_stopped
            ),
        ],
        note=(
            f"To keep your phone {_numbers(numbers)}, bring your balance back to zero or more by "
            f"{keep_until}. After that we email you the day we would give "
            f"{'them' if numbers > 1 else 'it'} up."
            if numbers and keep_until is not None
            else None
        ),
        cta="See your credit",
        url=f"{CONSOLE_BASE}/c/{slug}/billing",
        reason=account_reason(business),
    )


def compose_dispute_opened(
    *,
    amount_inr: str,
    held_inr: str,
    out_of_credit: bool,
    business: str,
    slug: str,
    kept_numbers: int = 0,
) -> Email:
    """A payment is disputed with the client's bank, which pauses its outbound calls.
    `kept_numbers`: its rented numbers, where only this keeps the wallet below zero (D-1220)."""
    amount, held = display_inr(amount_inr), Decimal(held_inr)
    kept = (
        f"{display_inr(held)} is held out of your calling credit until then. " if held > 0 else ""
    )
    return product_email(
        look="stopped",
        tag=("Outgoing calls paused", "danger"),
        subject="Outgoing calls paused: a payment is disputed",
        preheader="They start again once your bank decides.",
        heading="A payment is disputed",
        lines=[
            f"Your bank told us that a payment of {amount} is disputed. Outgoing calls wait until "
            "it decides.",
            kept
            + _incoming_sentence(out_of_credit=out_of_credit)
            + (
                f" We keep your phone {_numbers(kept_numbers)} for you until then, and you pay no "
                "rent meanwhile."
                if kept_numbers
                else ""
            ),
            "If nobody at your business disputed it, tell your bank, and reply to this email.",
        ],
        cta="See your credit",
        url=f"{CONSOLE_BASE}/c/{slug}/billing",
        reason=account_reason(business),
    )


@dataclass(frozen=True, slots=True)
class ReachedLimit:
    """The monthly limit that has stopped outgoing calls now."""

    limit: str
    #: The client set it. False: the limit is on its plan, which we raise.
    own: bool
    #: The IST day the count starts again.
    until: str


def compose_spend_limit(
    reached: ReachedLimit, *, out_of_credit: bool, business: str, slug: str
) -> Email:
    whose = "the monthly limit you set" if reached.own else "the monthly limit on your plan"
    go_on = (
        "To go on this month, raise the limit on your billing page."
        if reached.own
        else "To go on this month, reply to this email and we will help."
    )
    return product_email(
        look="stopped",
        tag=("Outgoing calls stopped", "danger"),
        subject="Outgoing calls stopped: monthly limit reached",
        preheader=f"The limit starts again on {reached.until}.",
        heading="You reached your monthly limit",
        lines=[
            f"This month's calls have reached {whose}. "
            f"{_incoming_sentence(out_of_credit=out_of_credit)}",
            f"{go_on} Otherwise they can start again on {reached.until}.",
            "Campaigns that were running are paused. Press Resume on each to go on.",
        ],
        facts=[("Monthly limit", reached.limit), ("Starts again", reached.until)],
        cta="Open billing",
        url=f"{CONSOLE_BASE}/c/{slug}/billing?tab=usage",
        reason=account_reason(business),
    )


async def _reached_limit(session: AsyncSession, *, tenant_id: UUID) -> ReachedLimit | None:
    """The limit in force that is reached now, or None once it was raised or the month turned."""
    if not await spend_capped(session, tenant_id=tenant_id):
        return None
    caps = await read_caps(session, tenant_id=tenant_id)
    counters = await read_spend_counters(session, tenant_id=tenant_id)
    until = ist_day(ist_month_window(current_billing_month())[1])
    minutes, spend = caps.effective_cap_min, caps.effective_cap_spend
    if minutes is not None and counters.minutes_used >= minutes:
        own = caps.admin_cap_min is None or minutes < caps.admin_cap_min
        return ReachedLimit(limit=f"{display_count(minutes)} minutes", own=own, until=until)
    if spend is None:
        return None
    own = caps.admin_cap_spend is None or spend < caps.admin_cap_spend
    return ReachedLimit(limit=exact_inr(spend), own=own, until=until)


_NEXT_STEPS: Final = "Next: verify your business, get your phone number and switch your agent on."


def _still_to_pay_words(still_to_pay: str) -> str:
    return (
        f"Add {display_inr(still_to_pay)} more to open calling, your own phone number and "
        "campaigns."
    )


def _when(
    *, paid_at: datetime | None, paid_on: date | None, recorded_at: datetime | None
) -> list[tuple[str, str]]:
    """When a payment was made, and when we wrote it down where that is not the same thing."""
    return [
        *([("Paid on", ist_day(paid_on))] if paid_on is not None else []),
        *([("Paid on", ist_moment(paid_at))] if paid_at is not None else []),
        *([("Recorded on", ist_moment(recorded_at))] if recorded_at is not None else []),
    ]


def compose(
    kind: str,
    *,
    amount_inr: str | None,
    reason: str | None,
    business: str,
    slug: str,
    out_of_credit: bool = False,
    closed: bool = False,
    going_live: bool = False,
    still_to_pay: str | None = None,
    balance_inr: str | None = None,
    paid_at: datetime | None = None,
    paid_on: date | None = None,
    recorded_at: datetime | None = None,
    was_inr: str | None = None,
) -> Email:
    """The email for one payment or automatic top-up notice, in the client's words. `going_live`:
    the steps of the go-live guide its first payment opened are not done yet. `still_to_pay`: its
    payments do not reach the smallest top-up together yet, so the account is not open."""
    known = display_inr(amount_inr) if amount_inr else None
    amount = known or "the amount you chose"
    cta: str | None = "Open billing"
    path = "/billing"
    look: LookName = "paid"
    tag: tuple[str, Tone] | None = None
    figure: tuple[str, str | None] | None = None
    facts = [("Amount", known)] if known else []
    if kind == "recharge_started":
        subject = f"Topping up your balance: {known}" if known else "Topping up your balance"
        heading = "Top-up in progress"
        look, figure, facts = "statement", (known, "On its way") if known else None, []
        lines = [
            "Your credit is below the level you set, so we are adding this with the payment method "
            "you approved.",
            "Your bank or UPI app tells you before the money is taken. It usually takes one to two "
            "days"
            + (
                ". Your credit has run out, so your calls stay stopped until then. Add credit now "
                "to start them sooner."
                if out_of_credit
                else ", and your calls keep running meanwhile."
            ),
            "You can change or stop auto top-up on your billing page.",
        ]
    elif kind in ("recharge_captured", "payment_received"):
        subject = f"Payment received: {known}" if known else "Payment received"
        heading = "Payment received"
        lines = [
            "It is on your calling credit now.",
        ]
        cta = "See the receipt"
        figure = (known, "Added") if known else None
        facts = [("Balance now", display_inr(balance_inr))] if balance_inr else []
        facts += _when(paid_at=paid_at, paid_on=paid_on, recorded_at=recorded_at)
        if still_to_pay is not None:
            lines.append(_still_to_pay_words(still_to_pay))
            cta = "Add credit"
        elif out_of_credit:
            lines.append(
                "It went to what was already owed, so your calls stay stopped until you add more "
                "credit."
            )
            cta = "Add credit"
        elif going_live:
            lines.append(_NEXT_STEPS)
            cta, path = "See what is next", "/go-live"
        if closed:
            # Nobody can sign in to spend it, or to open a page of the console.
            lines = [
                f"An automatic top-up of {amount} that had started before your account was closed "
                "has gone through."
                if kind == "recharge_captured"
                else f"Your payment of {amount} has arrived, but your account is closed.",
                "Reply to this email if you want it returned.",
            ]
            cta = None
            figure, facts = (known, None) if known else None, []
    elif kind == "payment_corrected":
        was, now = exact_inr(Decimal(was_inr or 0)), exact_inr(Decimal(amount_inr or 0))
        subject = f"Payment corrected: {was} to {now}"
        heading = "We corrected a payment"
        look, figure = "statement", (now, f"Was {was}")
        lines = [
            f"We had recorded a payment from you as {was}. It is now {now}, and your calling "
            "credit has changed to match."
        ]
        facts = [("Balance now", display_inr(balance_inr))] if balance_inr else []
        facts += _when(paid_at=None, paid_on=paid_on, recorded_at=recorded_at)
        cta = "See your credit"
        if closed:
            cta = None  # Nobody can sign in, so nothing more is asked of them.
        elif still_to_pay is not None:
            lines.append(_still_to_pay_words(still_to_pay))
            cta = "Add credit"
        elif out_of_credit:
            lines.append("Your credit has run out, so your calls are stopped until you add more.")
            cta = "Add credit"
        elif going_live:
            lines.append(_NEXT_STEPS)
            cta, path = "See what is next", "/go-live"
        lines.append("If this does not look right, reply to this email.")
    elif kind == "statement_ready":
        subject = heading = f"Your statement for {month_words(reason or 'last month')} is ready"
        lines = [
            "It lists your calls and other charges. You can print it or save it as a PDF.",
        ]
        look = "statement"
        cta, path = "Open the statement", "/billing?tab=statements"
    elif kind == "recharge_failed":
        subject = "Your automatic top-up didn't go through"
        heading = "Your top-up did not go through"
        look, tag = "trouble", ("Not collected", "warn")
        lines = [
            f"We could not collect {amount} with your approved payment method. Your balance has "
            "not changed.",
            "Your calls keep running while you have credit. Add some now, or check your payment "
            "method.",
        ]
        cta = "Add credit"
    elif kind == "auto_recharge_disabled":
        subject = heading = "Auto top-up is off"
        look = "low"
        lines = [
            reason or "Auto top-up has been turned off.",
            "Add credit yourself, or turn it on again on your billing page.",
        ]
    elif kind == "recharge_limit_reached":
        subject = heading = "No more automatic top-ups this month"
        look, facts = "low", [("Monthly limit", known)] if known else []
        lines = [
            "Your credit is below the level you set, but another top-up would go past the most you "
            "allow in a month. We will not charge you again before next month.",
            "To keep your calls running, add credit yourself, or raise the limit on your billing "
            "page.",
        ]
        cta = "Add credit"
    elif kind == "mandate_confirmed":
        # Approving a payment method does not turn auto-recharge on: that is a second step.
        subject = "Automatic top-ups approved"
        heading = "Your payment method is approved"
        lines = ["One step is left: turn auto top-up on and choose your amounts."]
    else:
        subject = "Your automatic top-up approval has ended"
        heading = "Automatic top-ups are off"
        look = "low"
        lines = [
            f"{reason or 'Your automatic top-up approval has ended.'} Auto top-up is off.",
            "Approve a payment method again to keep your balance topped up.",
        ]
    return product_email(
        look=look,
        tag=tag,
        subject=subject,
        preheader=lines[0],
        heading=heading,
        figure=figure,
        lines=lines,
        facts=facts,
        cta=cta,
        url=f"{CONSOLE_BASE}/c/{slug}{path}" if cta is not None else None,
        reason=billing_reason(business),
    )


async def _going_live(session: AsyncSession, *, tenant_id: UUID) -> bool:
    """Is the guide the first payment opened still waiting for the owner?"""
    guide = await read_go_live(session, tenant_id=tenant_id)
    return guide.marker is not None and guide.marker.due and guide.current != "done"


#: The notices that say money has arrived, which the owner also gets by WhatsApp (D-1308).
_MONEY_ARRIVED: Final = frozenset({"payment_received", "recharge_captured"})


def _instant(payload: dict[str, Any], key: str) -> datetime | None:
    said = payload.get(key)
    return datetime.fromisoformat(str(said)) if said else None


def _paid_on(payload: dict[str, Any]) -> date | None:
    """The day a bank transfer was paid, where the person who recorded it gave one."""
    said = payload.get("paid_on")
    return date.fromisoformat(str(said)) if said else None


async def _whatsapp_the_owner(tenant_id: UUID, payload: dict[str, Any]) -> None:
    """To an owner who agreed to WhatsApp. One try: the email says the same and is tried again."""
    if not get_settings().whatsapp_enabled:
        return
    async with tenant_session(tenant_id) as session:
        destination = await resolve_destination(session, tenant_id)
        if destination is None or destination.opt_in_at is None:
            return
        business = await session.scalar(
            text("SELECT name FROM organizations WHERE id = :tid"), {"tid": tenant_id}
        )
        balance = (await get_balance(session, tenant_id=tenant_id)).amount_inr
    paid_at = _instant(payload, "paid_at") or _instant(payload, "recorded_at") or datetime.now(UTC)
    paid_on = _paid_on(payload)
    try:
        sent = await send_whatsapp(
            destination,
            "payment_received",
            (
                str(business),
                display_inr(str(payload["amount_inr"])),
                ist_moment(paid_at) if paid_on is None else ist_day(paid_on),
                display_inr(balance),
            ),
        )
    except Exception as exc:
        log.warning("payment_whatsapp_failed", extra={"error": type(exc).__name__})
        return
    log.info(
        "payment_whatsapp_sent",
        extra={"tenant_id": str(tenant_id), "delivered": sent.delivered},
    )


async def send_payment_notice(ctx: dict[str, Any], payload: dict[str, Any]) -> str:
    tenant_id = UUID(str(payload["tenant_id"]))
    kind = str(payload["kind"])
    if kind not in _TOP_UP_KINDS | _OWNER_KINDS:
        log.warning("payment_notice_unknown_kind", extra={"kind": kind})
        return "unknown_kind"
    if kind in _OWNER_KINDS:
        return await _send_to_owners(
            attempt=job_try(ctx), tenant_id=tenant_id, kind=kind, payload=payload
        )
    async with tenant_session(tenant_id) as session:
        row = (
            await session.execute(
                text("SELECT slug, name FROM organizations WHERE id = :tid"),
                {"tid": tenant_id},
            )
        ).first()
        address = await account_alert_address(session, tenant_id=tenant_id)
        out_of_credit = await credits_exhausted(session, tenant_id=tenant_id)
        balance = (await get_balance(session, tenant_id=tenant_id)).amount_inr
        closed = (await read_closure(session, tenant_id=tenant_id)).is_closed
        about_a_payment = kind in ("payment_received", "payment_corrected")
        going_live = about_a_payment and await _going_live(session, tenant_id=tenant_id)
        short = (
            await still_to_pay_inr(session, tenant_id=tenant_id)
            if about_a_payment
            else Decimal("0")
        )
    if row is None:
        return "tenant_missing"
    slug, business = row
    if kind == "statement_ready" and closed:
        return "account_closed"  # nobody can sign in to open it
    # Before the email and on the first try only: a mail outage must not keep it back, and a retry
    # of the email must not send it again.
    if kind in _MONEY_ARRIVED and not closed and job_try(ctx) == 1:
        await _whatsapp_the_owner(tenant_id, payload)
    if address is None:
        alert("WORKER_DELIVERY", "payment_notice_no_billing_email", tenant_id=str(tenant_id))
        return "no_billing_email"
    message = compose(
        kind,
        amount_inr=payload.get("amount_inr"),
        reason=payload.get("reason"),
        business=str(business),
        slug=str(slug),
        out_of_credit=out_of_credit,
        closed=closed,
        going_live=going_live,
        still_to_pay=str(short) if short > 0 else None,
        balance_inr=str(to_paise(balance)),
        paid_at=_instant(payload, "paid_at"),
        paid_on=_paid_on(payload),
        recorded_at=_instant(payload, "recorded_at"),
        was_inr=payload.get("was_inr"),
    )
    transport = get_transport(EmailPurpose.BILLING)
    delivered = await asyncio.to_thread(
        lambda: transport.send(
            to=address,
            subject=message.subject,
            body=message.text,
            html=message.html,
        )
    )
    if not delivered:
        attempt = job_try(ctx)
        raise Retry(defer=ladder_delay_s(_RETRY_S, attempt))
    log.info("payment_notice_sent", extra={"tenant_id": str(tenant_id), "kind": kind})
    return "sent"


async def _owner_email(
    session: AsyncSession, *, tenant_id: UUID, kind: str, payload: dict[str, Any]
) -> Email | None:
    """One owner notice as things stand now, or None when it is no longer true. The balance and
    what stops the calls are read when the email is sent, not when it was promised: a day of
    calling may have passed between the two."""
    org = (
        await session.execute(
            text("SELECT slug, name FROM organizations WHERE id = :tid"), {"tid": tenant_id}
        )
    ).one()
    slug, business = str(org[0]), str(org[1])
    out_of_credit = await credits_exhausted(session, tenant_id=tenant_id)
    if kind == "spend_limit_reached":
        reached = await _reached_limit(session, tenant_id=tenant_id)
        if reached is None:
            return None
        return compose_spend_limit(
            reached, out_of_credit=out_of_credit, business=business, slug=slug
        )
    still_paused = await dispute_hold_active(session, tenant_id=tenant_id)
    numbers = await rents_numbers(session)
    now = datetime.now(UTC)
    if kind == "dispute_opened":
        if not still_paused:
            return None
        keeps = await keeps_for_dispute(session, tenant_id=tenant_id, now=now)
        return compose_dispute_opened(
            amount_inr=str(payload["amount_inr"]),
            held_inr=str(payload["held_inr"]),
            out_of_credit=out_of_credit,
            kept_numbers=numbers if keeps else 0,
            business=business,
            slug=slug,
        )
    stopped = await account_stopped_blocker(session, tenant_id=tenant_id)
    others = await account_dial_blockers(session, tenant_id=tenant_id, trial_call=False)
    also = stopped or next(((r, why) for r, why in others if r in _ALSO_STOPS), None)
    balance = (await get_balance(session, tenant_id=tenant_id)).amount_inr
    held_at = None if stopped else await held_from(session, tenant_id=tenant_id)
    return compose_dispute(
        kind,
        amount_inr=payload.get("amount_inr"),
        balance_inr=str(to_paise(balance)),
        still_paused=still_paused,
        out_of_credit=out_of_credit,
        also_stopped=None if also is None else also[1],
        numbers=numbers,
        keep_until=ist_day(held_at) if held_at is not None and held_at > now else None,
        business=business,
        slug=slug,
    )


async def _send_to_owners(
    *, attempt: int, tenant_id: UUID, kind: str, payload: dict[str, Any]
) -> str:
    async with tenant_session(tenant_id) as session:
        if not await session.scalar(
            text("SELECT 1 FROM organizations WHERE id = :tid"), {"tid": tenant_id}
        ):
            return "tenant_missing"
        recipients = await account_recipients(session, tenant_id=tenant_id)
        message = await _owner_email(session, tenant_id=tenant_id, kind=kind, payload=payload)
    if message is None:
        return "superseded"
    if not recipients:
        alert("WORKER_DELIVERY", "payment_notice_no_billing_email", tenant_id=str(tenant_id))
        return "no_billing_email"
    transport = get_transport(EmailPurpose.BILLING)
    delivered = 0
    for address in recipients:
        delivered += bool(
            await asyncio.to_thread(
                transport.send,
                to=address,
                subject=message.subject,
                body=message.text,
                html=message.html,
            )
        )
    if not delivered:
        raise Retry(defer=ladder_delay_s(_RETRY_S, attempt))
    log.info(
        "payment_notice_sent",
        extra={
            "tenant_id": str(tenant_id),
            "kind": kind,
            "recipients": len(recipients),
            "delivered": delivered,
        },
    )
    return "sent"


__all__ = [
    "AUTO_RECHARGE_MINUTES",
    "OPEN_REFUNDS_HOUR_IST",
    "OPEN_REFUNDS_MINUTE",
    "RECONCILE_HOUR_IST",
    "RECONCILE_MINUTE",
    "ReachedLimit",
    "compose",
    "compose_dispute",
    "compose_dispute_opened",
    "compose_spend_limit",
    "reconcile_razorpay",
    "send_payment_notice",
    "settle_waiting_refunds",
    "sweep_auto_recharge",
]
