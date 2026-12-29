"""The daily comparison of Razorpay's payments, refunds and disputes with ours (D-699).

`GET /v1/payments` and `GET /v1/refunds` over the last `razorpay_reconciliation_days`
(`api/payments/fetch-all-payments.md`, `api/refunds/fetch-all.md`, read 9 Oct 2026, at
most 100 items a page), and for each:

- a CAPTURED payment that is ours and not on the ledger is credited now, through
  `payment_events.apply_captured` — the webhook's own path, onto the same ledger `ref`, so
  a late webhook afterwards is a replay. Alarm `razorpay_reconciliation_credited`.
- a captured payment we cannot attribute (no route, no notes) is unexplained.
- an AUTHORIZED payment of ours older than `UNCAPTURED_AFTER` is unexplained: auto-capture
  should have captured it, so the account's capture setting is wrong (runbook §1).
- a PROCESSED refund of one of our payments that is not on the ledger is recorded through
  `payments.credit_refund`, the webhook's own writer, which settles any credit set aside
  for it and takes it off the lots itself when nothing was set aside.
- a PENDING refund (the state before `processed` or `failed`,
  razorpay.com/docs/payments/refunds, read 18 Dec 2026) made on the dashboard, whose
  `refund.created` never reached us, has its
  credit set aside (`payments.hold_dashboard_refund`), as that event would have.

- a DISPUTE (`GET /v1/disputes`, read 19 Dec 2026) whose state differs from ours is applied
  through `disputes.apply_dispute_event`, the webhook's own writer: a lost
  `payment.dispute.created` would otherwise run out its respond-by date with nobody told.

A refund still open is also read by its payment, whatever its age (`settle_open_refunds`).

Anything unexplained raises `razorpay_reconciliation_unexplained` with the ids. Settlements
(`GET /v1/settlements`) are counted and summed for the report and never acted on.

Nothing here reads a ledger across tenants: each fact is checked inside the owning tenant's
session, found through `razorpay_object_routes` or the payment's notes.
"""

from __future__ import annotations

from collections.abc import Sequence
from dataclasses import dataclass, field, replace
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text

from apps.api.admin.service import tenant_exists
from apps.api.billing.disputes import apply_dispute_event, dispute_tenant, extract_dispute
from apps.api.billing.payment_events import apply_captured
from apps.api.billing.payment_objects import PLATFORM_FEE, route_for
from apps.api.billing.payments import (
    NOTES_PACK_KEY,
    NOTES_TENANT_KEY,
    SUPPORTED_CURRENCY,
    CapturedPayment,
    RefundEvent,
    RefundInFlight,
    claim_of_failed_refund,
    credit_refund,
    hold_dashboard_refund,
    note,
    paid_at_of,
    paise_to_inr,
    refunds_in_flight,
    release_dashboard_refund_hold,
    release_refund_claim,
)
from apps.api.billing.razorpay_api import (
    ProviderPayment,
    ProviderRefundRow,
    RazorpayApi,
    razorpay_api,
)
from apps.api.billing.service import find_entry_by_ref, find_topup
from apps.api.core.alerting import alert
from apps.api.core.errors import ProblemError
from apps.api.core.logging import get_logger
from apps.api.core.settings import get_settings
from apps.api.db.session import tenant_session

log = get_logger(__name__)

#: An authorised payment auto-capture has not captured after this long is a finding.
UNCAPTURED_AFTER: Final = timedelta(hours=1)
#: How far back disputes are read. They are found by the day they were raised and change for
#: weeks after it, so the payments' window of a few days would stop seeing an open one.
DISPUTE_LOOKBACK: Final = timedelta(days=120)
#: The webhook event whose effect each listed status stands for; any other state carries its
#: own name (`webhooks/disputes.md`).
_DISPUTE_EVENT: Final = {"open": "payment.dispute.created"}
#: The refund states acted on (razorpay.com/docs/payments/refunds, read 20 Dec 2026).
_REFUND_STATES: Final = ("processed", "failed", "pending")
#: A request of ours that Razorpay never answered, and lists no refund for, after this long.
REFUND_UNANSWERED_AFTER: Final = timedelta(days=1)
#: "5-7 working days" for a normal refund (the same page), with two weekends and bank holidays.
REFUND_OVERDUE_AFTER: Final = timedelta(days=14)
#: At most this many open refunds of one client in a pass; the client's own list shows fewer.
OPEN_REFUNDS_READ: Final = 200
#: At most this many ids in one alarm.
_ID_LIMIT: Final = 10


@dataclass
class ReconciliationReport:
    window_days: int
    payments_seen: int = 0
    refunds_seen: int = 0
    credited_late: list[str] = field(default_factory=list)
    refunds_recorded_late: list[str] = field(default_factory=list)
    #: Failed refunds whose claim this pass released (their webhook never arrived).
    refunds_failed_late: list[str] = field(default_factory=list)
    #: Dashboard refunds still processing whose credit this pass set aside.
    refunds_held_late: list[str] = field(default_factory=list)
    #: Disputes whose state we had not heard of.
    disputes_recorded_late: list[str] = field(default_factory=list)
    unexplained: list[str] = field(default_factory=list)
    settlements: int = 0
    settled_inr: Decimal = Decimal("0.00")


def _tenant_of_notes(notes: dict[str, str]) -> UUID | None:
    try:
        raw = note(notes, NOTES_TENANT_KEY)
        return UUID(raw) if raw else None
    except ValueError:
        return None


async def _tenant_of(payment: ProviderPayment) -> UUID | None:
    route = await route_for(payment.order_id)
    return route.tenant_id if route is not None else _tenant_of_notes(payment.notes)


async def _release_failed_refund(
    refund: ProviderRefundRow, *, tenant_id: UUID, report: ReconciliationReport
) -> None:
    """A refund Razorpay lists as failed whose `refund.failed` delivery never reached us.

    Its claim on the payment's refund ceiling was still live, so every later refund of a
    different amount was refused as exceeding what is left, and nobody was told the refund
    did not happen. The same release `payment_events.apply_refund_failed` makes, found
    from the listing instead of the webhook; a claim already released is not found again
    (`claim_of_failed_refund` reads live claims only), so the next pass is silent."""
    event = RefundEvent(
        refund_id=refund.refund_id,
        payment_id=refund.payment_id,
        tenant_id=tenant_id,
        amount_inr=paise_to_inr(refund.amount_paise),
        currency=SUPPORTED_CURRENCY,
    )
    ours = _tenant_of_notes(refund.notes) is not None
    async with tenant_session(tenant_id) as session:
        key = await claim_of_failed_refund(
            session, tenant_id=tenant_id, refund=event, issued_by_us=ours
        )
        if key is None:
            if not ours:
                # A dashboard refund: give back what its `refund.created` set aside. Not
                # alarmed again: the webhook or an earlier pass already reported it.
                await release_dashboard_refund_hold(session, refund=event)
            return
        await release_refund_claim(
            session, tenant_id=tenant_id, refund_key=key, refund_id=refund.refund_id
        )
    report.refunds_failed_late.append(refund.refund_id)
    alert(
        "ROUTE_HANDLER",
        "razorpay_refund_failed",
        detail="A refund could not be processed by Razorpay (found by the daily "
        "reconciliation). Nothing left the client's wallet; issue it again or pay it by "
        "bank transfer.",
        tenant_id=str(tenant_id),
        refund_id=refund.refund_id,
    )


async def _hold_pending_refund(
    refund: ProviderRefundRow, *, tenant_id: UUID, report: ReconciliationReport
) -> None:
    """A dashboard refund still processing: set its credit aside if `refund.created` did
    not. A payment with no top-up on this wallet moves no credit."""
    event = RefundEvent(
        refund_id=refund.refund_id,
        payment_id=refund.payment_id,
        tenant_id=tenant_id,
        amount_inr=paise_to_inr(refund.amount_paise),
        currency=SUPPORTED_CURRENCY,
    )
    async with tenant_session(tenant_id) as session:
        paid = await find_topup(session, tenant_id=tenant_id, ref=refund.payment_id)
        if paid is None:
            return
        if await hold_dashboard_refund(session, refund=event, paid_entry_id=paid.entry_id):
            report.refunds_held_late.append(refund.refund_id)


async def _check_dispute(
    entity: dict[str, Any], report: ReconciliationReport, *, api: RazorpayApi, recent: int
) -> None:
    """`recent`: the payments' window. A dispute we cannot place is reported while it is that
    new, and not on every morning of the far longer window disputes are read over."""
    raised_at = entity.get("created_at")
    is_new = not isinstance(raised_at, int) or raised_at >= recent
    try:
        dispute = extract_dispute({"payload": {"dispute": {"entity": entity}}})
    except ProblemError as exc:
        log.warning("razorpay_reconciliation_dispute_unread", extra={"code": exc.code})
        if is_new:
            report.unexplained.append(f"dispute:{str(entity.get('id'))[:40]}")
        return
    tenant_id = await dispute_tenant(dispute.dispute_id)
    if tenant_id is None:
        try:
            payment = await api.fetch_payment(dispute.payment_id)
        except ProblemError:
            payment = None
        if payment is not None:
            route = await route_for(payment.order_id)
            tenant_id = await _tenant_of(payment)
            dispute = replace(
                dispute, for_platform_fee=route is not None and route.purpose == PLATFORM_FEE
            )
    if tenant_id is None:
        if is_new:
            report.unexplained.append(f"dispute:{dispute.dispute_id}")
        return
    async with tenant_session(tenant_id) as session:
        if not await tenant_exists(session, tenant_id):
            # Notes are set in the payer's browser and can name an account that is not here.
            if is_new:
                report.unexplained.append(f"dispute:{dispute.dispute_id}")
            return
        held = (
            await session.execute(
                text("SELECT status, phase FROM payment_disputes WHERE dispute_id = :d"),
                {"d": dispute.dispute_id},
            )
        ).first()
        if held is not None and held.status == dispute.status and held.phase == dispute.phase:
            return
        outcome = await apply_dispute_event(
            session,
            tenant_id=tenant_id,
            event=_DISPUTE_EVENT.get(dispute.status, f"payment.dispute.{dispute.status}"),
            dispute=dispute,
        )
    if outcome != "stale":
        report.disputes_recorded_late.append(dispute.dispute_id)


async def reconcile(*, now: datetime | None = None) -> ReconciliationReport:
    """One pass. Raises nothing for a single bad row; a provider failure propagates (the
    worker retries the whole pass)."""
    at = now or datetime.now(UTC)
    days = get_settings().razorpay_reconciliation_days
    since, until = int((at - timedelta(days=days)).timestamp()), int(at.timestamp())
    report = ReconciliationReport(window_days=days)
    api = razorpay_api()

    payments = await api.list_payments(since=since, until=until)
    report.payments_seen = len(payments)
    by_id = {p.payment_id: p for p in payments}
    # Read before a payment is credited: one refunded meanwhile must not make the account a paid
    # one, which nothing undoes.
    refunds = await api.list_refunds(since=since, until=until)
    report.refunds_seen = len(refunds)
    for payment in payments:
        try:
            await _check_payment(payment, report, at=at, refunds=refunds)
        except Exception as exc:
            _unread(report, "payment", payment.payment_id, exc)

    for refund in refunds:
        try:
            await _place_refund(refund, report, api=api, by_id=by_id)
        except Exception as exc:
            _unread(report, "refund", refund.refund_id, exc)

    disputes_since = int((at - DISPUTE_LOOKBACK).timestamp())
    for entity in await api.list_disputes(since=disputes_since, until=until):
        try:
            await _check_dispute(entity, report, api=api, recent=since)
        except Exception as exc:
            _unread(report, "dispute", str(entity.get("id"))[:40], exc)

    settlements = await api.list_settlements(since=since, until=until)
    report.settlements = len(settlements)
    report.settled_inr = sum((Decimal(s.amount_paise) / 100 for s in settlements), Decimal("0.00"))

    _raise_alarms(report)
    log.info(
        "razorpay_reconciliation_done",
        extra={
            "payments": report.payments_seen,
            "refunds": report.refunds_seen,
            "credited_late": len(report.credited_late),
            "refunds_late": len(report.refunds_recorded_late),
            "disputes_late": len(report.disputes_recorded_late),
            "unexplained": len(report.unexplained),
            "settlements": report.settlements,
            "settled_inr": str(report.settled_inr),
        },
    )
    return report


def _unread(report: ReconciliationReport, kind: str, ref: str, exc: Exception) -> None:
    """One row that could not be applied is reported and the pass goes on: raised, it would end
    here, with the rows after it unread and what was already recorded never said."""
    log.warning(
        "razorpay_reconciliation_row_failed",
        extra={"kind": kind, "ref": ref, "error": type(exc).__name__},
    )
    report.unexplained.append(f"{kind}_unread:{ref}")


async def _place_refund(
    refund: ProviderRefundRow,
    report: ReconciliationReport,
    *,
    api: RazorpayApi,
    by_id: dict[str, ProviderPayment],
) -> None:
    """One refund of the window's listing: find whose it is, then apply it."""
    if refund.status not in _REFUND_STATES or refund.currency != SUPPORTED_CURRENCY:
        return
    tenant_id = _tenant_of_notes(refund.notes)
    if refund.status == "pending" and tenant_id is not None:
        # Ours: its credit was set aside when it was claimed.
        return
    if tenant_id is None:
        # A refund made on the dashboard names no account; its payment does. A refund is
        # usually days after its payment, so the payment is fetched when the window
        # above did not list it.
        original = by_id.get(refund.payment_id)
        if original is None:
            try:
                original = await api.fetch_payment(refund.payment_id)
            except ProblemError:
                if refund.status == "processed":
                    report.unexplained.append(f"refund:{refund.refund_id}")
                return
        tenant_id = await _tenant_of(original)
    if tenant_id is None:
        if refund.status == "processed":
            report.unexplained.append(f"refund:{refund.refund_id}")
        return
    await _apply_refund(refund, tenant_id=tenant_id, report=report)


async def _apply_refund(
    refund: ProviderRefundRow, *, tenant_id: UUID, report: ReconciliationReport
) -> None:
    if refund.status == "failed":
        await _release_failed_refund(refund, tenant_id=tenant_id, report=report)
        return
    if refund.status == "pending":
        if _tenant_of_notes(refund.notes) is None:
            await _hold_pending_refund(refund, tenant_id=tenant_id, report=report)
        return
    async with tenant_session(tenant_id) as session:
        if await find_entry_by_ref(
            session, tenant_id=tenant_id, reason="refund", ref=refund.refund_id
        ):
            return
        if await find_topup(session, tenant_id=tenant_id, ref=refund.payment_id) is None:
            report.unexplained.append(f"refund:{refund.refund_id}")
            return
        await credit_refund(
            session,
            refund=RefundEvent(
                refund_id=refund.refund_id,
                payment_id=refund.payment_id,
                tenant_id=tenant_id,
                amount_inr=paise_to_inr(refund.amount_paise),
                currency=SUPPORTED_CURRENCY,
            ),
        )
    report.refunds_recorded_late.append(refund.refund_id)


async def _open_refunds(tenant_id: UUID) -> list[RefundInFlight]:
    async with tenant_session(tenant_id) as session:
        return await refunds_in_flight(session, tenant_id=tenant_id, limit=OPEN_REFUNDS_READ)


def _unsettled(
    item: RefundInFlight, listed: list[ProviderRefundRow] | None, *, tenant_id: UUID, at: datetime
) -> bool:
    """Has this refund waited longer than one that is on its way can? `listed` is what Razorpay
    holds for its payment, None when that could not be read."""
    waited = at - item.requested_at
    if waited >= REFUND_OVERDUE_AFTER:
        return True
    if listed is None:
        return False
    on_its_way = item.refund_id is not None or any(
        row.status == "pending"
        and _tenant_of_notes(row.notes) == tenant_id
        and paise_to_inr(row.amount_paise) == item.amount_inr
        for row in listed
    )
    return not on_its_way and waited >= REFUND_UNANSWERED_AFTER


async def settle_open_refunds(
    tenant_id: UUID, *, now: datetime | None = None
) -> ReconciliationReport | None:
    """Read at Razorpay every refund this client is still waiting for, and apply what came of it.

    `reconcile` lists refunds by the day they were created, over a window shorter than a refund
    may take, so one whose last webhook was lost leaves that listing before it is settled. This
    asks for the refunds of each payment that has one open, whenever it was made. A request of
    ours that was never answered is looked for in the same list and never sent again from here.
    One that stays open too long is alarmed. None when the client has none open. A payment that
    could not be read does not stop the client's others; the first such error is raised last."""
    at = now or datetime.now(UTC)
    waiting = await _open_refunds(tenant_id)
    if not waiting:
        return None
    api = razorpay_api()
    report = ReconciliationReport(window_days=0)
    listed: dict[str, list[ProviderRefundRow]] = {}
    broke: Exception | None = None
    for payment_id in sorted({item.payment_id for item in waiting}):
        try:
            rows = [
                row
                for row in await api.payment_refunds(payment_id)
                if row.payment_id == payment_id
                and row.currency == SUPPORTED_CURRENCY
                and row.status in _REFUND_STATES
            ]
            listed[payment_id] = rows
            report.refunds_seen += len(rows)
            for row in rows:
                await _apply_refund(row, tenant_id=tenant_id, report=report)
        except Exception as exc:
            broke = broke or exc
    _raise_alarms(report)
    stuck = [
        item
        for item in await _open_refunds(tenant_id)
        if _unsettled(item, listed.get(item.payment_id), tenant_id=tenant_id, at=at)
    ]
    if stuck:
        alert(
            "WORKER_DELIVERY",
            "razorpay_refund_unsettled",
            detail=(
                f"{len(stuck)} refund(s) of one client are still open past the time a refund "
                "takes, and their amount is held off the client's credit. Open each payment in "
                "Razorpay. If it shows no refund, press Refund again on the client's credits "
                "page for the same amount. If it shows one, ask Razorpay about it "
                "(runbooks/topup-payments.md B4)."
            ),
            tenant_id=str(tenant_id),
            payments=",".join(sorted({item.payment_id for item in stuck})[:_ID_LIMIT]),
        )
    if broke is not None:
        raise broke
    return report


def _returned_inr(payment: ProviderPayment, refunds: Sequence[ProviderRefundRow]) -> Decimal:
    """What of this payment went back or is on its way back. All of one that says `refunded`,
    whether or not its refunds are in the listing."""
    if payment.status == "refunded":
        return paise_to_inr(payment.amount_paise)
    return sum(
        (
            paise_to_inr(refund.amount_paise)
            for refund in refunds
            if refund.payment_id == payment.payment_id
            and refund.currency == SUPPORTED_CURRENCY
            and refund.status in ("processed", "pending")
        ),
        Decimal("0"),
    )


async def _check_payment(
    payment: ProviderPayment,
    report: ReconciliationReport,
    *,
    at: datetime,
    refunds: Sequence[ProviderRefundRow] = (),
) -> None:
    if payment.currency != SUPPORTED_CURRENCY:
        return
    if payment.status == "authorized":
        created = datetime.fromtimestamp(payment.created_at, UTC)
        if at - created > UNCAPTURED_AFTER and await _tenant_of(payment) is not None:
            report.unexplained.append(f"uncaptured:{payment.payment_id}")
        return
    if not payment.took_money:
        return
    route = await route_for(payment.order_id)
    if route is not None and route.purpose == PLATFORM_FEE and payment.status == "refunded":
        # A payment is `refunded` once ALL of it went back (razorpay.com/docs/payments/optimizer/
        # refunds, read 27 Dec 2026). A top-up is credited and its refund debits it; a fee has no
        # such second entry, so this would mark a fee paid with money the client has again.
        return
    tenant_id = route.tenant_id if route is not None else _tenant_of_notes(payment.notes)
    if tenant_id is None:
        report.unexplained.append(f"unattributed:{payment.payment_id}")
        return
    async with tenant_session(tenant_id) as session:
        on_ledger = await find_topup(session, tenant_id=tenant_id, ref=payment.payment_id)
    if on_ledger is not None:
        if on_ledger.amount_inr != paise_to_inr(payment.amount_paise):
            report.unexplained.append(f"amount:{payment.payment_id}")
        return
    captured = CapturedPayment(
        payment_id=payment.payment_id,
        tenant_id=tenant_id,
        amount_inr=paise_to_inr(payment.amount_paise),
        currency=SUPPORTED_CURRENCY,
        pack_id=note(payment.notes, NOTES_PACK_KEY),
        order_id=payment.order_id,
        international=payment.international,
        token_id=payment.token_id,
        paid_at=paid_at_of(payment.created_at),
        method=payment.method,
        returned_inr=_returned_inr(payment, refunds),
    )
    try:
        result = await apply_captured(
            None, event="reconciliation", event_id=None, payment=captured, route=route
        )
    except ProblemError as exc:
        log.warning(
            "razorpay_reconciliation_refused",
            extra={"payment_id": payment.payment_id, "code": exc.code},
        )
        report.unexplained.append(f"{exc.code}:{payment.payment_id}")
        return
    if result.status == "credited":
        report.credited_late.append(payment.payment_id)


def _raise_alarms(report: ReconciliationReport) -> None:
    if (
        report.credited_late
        or report.refunds_recorded_late
        or report.refunds_held_late
        or report.disputes_recorded_late
    ):
        alert(
            "WORKER_DELIVERY",
            "razorpay_reconciliation_credited",
            detail="Reconciliation recorded payments, refunds or disputes whose webhook never "
            "arrived. "
            "Check the webhook URL and events in the Razorpay dashboard.",
            payments=",".join(report.credited_late[:_ID_LIMIT]),
            refunds=",".join(report.refunds_recorded_late[:_ID_LIMIT]),
            refunds_held=",".join(report.refunds_held_late[:_ID_LIMIT]),
            disputes=",".join(report.disputes_recorded_late[:_ID_LIMIT]),
        )
    if report.unexplained:
        alert(
            "WORKER_DELIVERY",
            "razorpay_reconciliation_unexplained",
            detail="Razorpay holds payments or refunds the ledger cannot explain. "
            "Resolve each by hand: runbooks/topup-payments.md B2.",
            ids=",".join(report.unexplained[:_ID_LIMIT]),
        )


__all__ = [
    "REFUND_OVERDUE_AFTER",
    "REFUND_UNANSWERED_AFTER",
    "UNCAPTURED_AFTER",
    "ReconciliationReport",
    "reconcile",
    "settle_open_refunds",
]
