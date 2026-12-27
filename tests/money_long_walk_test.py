"""One wallet, walked at random through everything that moves money, and asked after every step
whether its books still agree.

A walk pays online and by bank transfer, calls (of no length, of two hours, in months already
closed, on either side of midnight on the 1st), rents a number, is refunded by us and from the
provider's dashboard, is disputed, has credit expire, has entries corrected and prices lowered.
The provider's reports wait in a queue and arrive in any order, some of them twice.

A failing walk prints its steps. Its seed repeats the order of the steps; the amounts and dates
follow from it, and nothing depends on the time of day.
"""

from __future__ import annotations

import asyncio
import random
from datetime import UTC, datetime, timedelta
from decimal import Decimal
from typing import Any
from uuid import UUID, uuid4

import pytest
from apps.api.billing import (
    credit_expiry,
    credit_routes,
    history,
    invoice,
    invoice_series,
    payments,
    wallet,
)
from apps.api.billing import service as billing
from apps.api.billing.number_rental import charge_number_rental, today_ist
from apps.api.billing.payment_routes import _dispatch
from apps.api.billing.plans import ist_billing_month, ist_month_window
from apps.api.core.errors import ProblemError
from apps.api.core.settings import get_settings
from apps.api.core.stepup import StepUp
from apps.api.db.base import uuid7
from apps.api.db.session import tenant_session
from apps.workers.pipeline import _meter
from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession
from tests.credit_expiry_test import _accepts_terms
from tests.money_walk_test import _tenant
from tests.payment_operations_test import _admin, _configured, _request  # noqa: F401 (fixture)
from tests.razorpay_dashboard_refund_test import _order_of
from tests.spend_caps_test import _snapshot

pytestmark = [pytest.mark.rls]

ZERO = Decimal(0)
PAISA = Decimal("0.01")
VOICES = ("bulbul:v3:anushka", "sonic-3.5:any")

STEPS = (
    ["pay"] * 3
    + ["bank", "restate", "adjust", "adjust", "rent", "refund", "refund", "dashboard_refund"]
    + ["dispute", "dispute", "expire", "expire", "lower_price", "issue"]
    + ["call"] * 5
    + ["report"] * 9
)


def _months_back(month: str, count: int) -> str:
    index = int(month[:4]) * 12 + int(month[5:7]) - 1 - count
    return f"{index // 12}-{index % 12 + 1:02d}"


def _confirmed() -> StepUp:
    return StepUp(present=False, verified_at=None)


class _Walk:
    def __init__(self, seed: int) -> None:
        self.dice = random.Random(seed)
        self.now = datetime.now(UTC)
        self.month = ist_billing_month(self.now)
        self.payments: dict[str, dict[str, Any]] = {}
        self.reports: list[tuple[str, dict[str, Any], str]] = []
        self.transfer: str | None = None
        self.steps: list[str] = []

    async def open(self) -> None:
        self.tenant, self.agent = await _tenant()
        assert credit_expiry.TERMS_REVISION_STATING_EXPIRY is not None
        await _accepts_terms(self.tenant, credit_expiry.TERMS_REVISION_STATING_EXPIRY)

    def part_of(self, amount: Decimal) -> Decimal:
        """All of it, or some whole number of paise of it."""
        if self.dice.random() < 0.5:
            return amount
        return Decimal(self.dice.randint(1, int(amount * 100))) / 100

    # --- the provider -------------------------------------------------------------------------

    def _payment(self, payment_id: str) -> dict[str, Any]:
        held = self.payments[payment_id]
        return {
            "id": payment_id,
            "order_id": held["order"],
            "amount": int(held["amount"] * 100),
            "currency": "INR",
            "status": "captured",
            "notes": held["notes"],
            "created_at": int(self.now.timestamp()) - 5,
        }

    def _will_report(self, event: str, payment_id: str, **entity: Any) -> None:
        payload = {"payment": {"entity": self._payment(payment_id)}}
        for name, value in entity.items():
            payload[name] = {"entity": value}
        envelope = {"event": event, "payload": payload}
        self.reports.append((event, envelope, f"evt_{uuid4().hex[:14]}"))

    async def _hear(self, report: tuple[str, dict[str, Any], str]) -> str:
        event, envelope, event_id = report
        payment_id = envelope["payload"]["payment"]["entity"]["id"]
        if "refund" in event or "dispute" in event:
            async with tenant_session(self.tenant) as session:
                if await billing.find_topup(session, tenant_id=self.tenant, ref=payment_id) is None:
                    self.payments[payment_id]["over_returned"] = True
        try:
            result = await _dispatch(envelope, event=event, event_id=event_id, ip=None)
        except ProblemError as refused:
            return refused.code
        return result.status

    def _still_with_us(self, payment_id: str) -> Decimal:
        held = self.payments[payment_id]
        if held["dispute"] is not None:
            return ZERO
        returned = sum((a for a, landed in held["refunds"].values() if landed), ZERO)
        return Decimal(held["amount"] - returned)

    def _refund_reports(self, payment_id: str, amount: Decimal, notes: Any) -> tuple[str, bool]:
        refund_id, lands = f"rfnd_{uuid4().hex[:14]}", self.dice.random() < 0.6
        self.payments[payment_id]["refunds"][refund_id] = (amount, lands)
        refund = {
            "id": refund_id,
            "payment_id": payment_id,
            "amount": int(amount * 100),
            "currency": "INR",
            "notes": notes,
        }
        for event in ("refund.created", "refund.processed" if lands else "refund.failed"):
            self._will_report(event, payment_id, refund=refund)
        return refund_id, lands

    # --- the steps ----------------------------------------------------------------------------

    async def pay(self) -> str:
        amount = Decimal(self.dice.choice([100, 499, 500, 1000, 2000, 5000]))
        order_id = await _order_of(self.tenant)
        async with tenant_session(self.tenant) as session:
            await session.execute(
                text(
                    "UPDATE razorpay_object_routes SET amount_paise = :paise WHERE object_id = :id"
                ),
                {"paise": int(amount * 100), "id": order_id},
            )
        payment_id = f"pay_{uuid4().hex[:14]}"
        self.payments[payment_id] = {
            "amount": amount,
            "order": order_id,
            "refunds": {},
            "dispute": None,
            "over_returned": False,
            "notes": self.dice.choice([[], {payments.NOTES_TENANT_KEY: str(self.tenant)}]),
        }
        self._will_report("payment.captured", payment_id)
        self._will_report("order.paid", payment_id)
        return f"{payment_id} {amount}"

    async def report(self) -> str:
        if not self.reports:
            return "none waiting"
        report = self.reports.pop(self.dice.randrange(len(self.reports)))
        heard = await self._hear(report)
        if self.dice.random() < 0.3 or heard == "payment_tenant_unresolved":
            self.reports.append(report)
        return f"{report[0]} {heard}"

    async def bank(self) -> str:
        self.transfer = f"UTR{uuid4().hex[:10]}"
        amount = Decimal(self.dice.randint(10000, 500000)) / 100
        await credit_routes.record_topup(
            self.tenant,
            credit_routes.TopUpIn(amount_inr=amount, payment_ref=self.transfer),
            _request(),
            _admin(),
            _confirmed(),
            credit_routes.record_payment_confirmation(self.tenant),
        )
        return f"{self.transfer} {amount}"

    async def restate(self) -> str:
        if self.transfer is None:
            return "no transfer yet"
        async with tenant_session(self.tenant) as session:
            recorded = await billing.read_recorded_payment(
                session, tenant_id=self.tenant, payment_ref=self.transfer
            )
        assert recorded is not None
        total = recorded.credited_inr + Decimal(self.dice.randint(1, 50000)) / 100
        await credit_routes.record_restatement(
            self.tenant,
            credit_routes.RestatementIn(
                payment_ref=self.transfer, corrected_amount_inr=total, reason="more arrived"
            ),
            _request(),
            _admin(),
            _confirmed(),
            credit_routes.topup_restatement_confirmation(self.transfer, total),
        )
        return f"{self.transfer} to {total}"

    async def adjust(self) -> str:
        async with tenant_session(self.tenant) as session:
            ids = (
                await session.execute(text("SELECT id FROM credit_ledger ORDER BY id"))
            ).scalars()
            entries = [UUID(str(entry_id)) for entry_id in ids]
        self.dice.shuffle(entries)
        for entry_id in entries:
            async with tenant_session(self.tenant) as session:
                entry = await billing.read_correctable_entry(
                    session, tenant_id=self.tenant, entry_id=entry_id
                )
            assert entry is not None
            left = entry.reversible_inr.quantize(PAISA, rounding="ROUND_DOWN")
            if left <= 0:
                continue
            amount = self.part_of(left)
            await credit_routes.record_adjustment(
                self.tenant,
                credit_routes.AdjustmentIn(
                    amount_inr=amount, corrects_entry_id=entry_id, reason="wrong"
                ),
                _request(),
                _admin(),
                _confirmed(),
                credit_routes.credit_adjustment_confirmation(entry_id),
            )
            return f"{entry.reason}/{entry.kind} of {entry.delta} by {amount}"
        return "nothing to correct"

    async def call(self) -> str:
        month = _months_back(self.month, self.dice.choice([0, 0, 0, 1, 1, 2]))
        start, end = ist_month_window(month)
        end = min(end, self.now)
        ended = self.dice.choice(
            [start, end - timedelta(microseconds=1), start + (end - start) * self.dice.random()]
        )
        seconds = self.dice.choice([0, 1, 29, 30, 31, 600, 7200, self.dice.randint(1, 5000)])
        call_id = uuid7()
        async with tenant_session(self.tenant) as session:
            await session.execute(
                text("UPDATE agents SET tts_voice = :voice WHERE id = :id"),
                {"voice": self.dice.choice(VOICES), "id": self.agent},
            )
            await session.execute(
                text(
                    "INSERT INTO calls (id, tenant_id, agent_id, engine_call_id, direction, "
                    "to_e164, status, created_at, updated_at) VALUES (:i, :t, :a, :e, 'outbound', "
                    "'+919876500001', 'completed', :began, now())"
                ),
                {
                    "i": call_id,
                    "t": self.tenant,
                    "a": self.agent,
                    "e": f"exec_{uuid4().hex[:12]}",
                    "began": ended - timedelta(seconds=seconds),
                },
            )
        for _ in range(self.dice.choice([1, 1, 2])):
            await _meter(
                self.tenant, call_id, _snapshot(seconds=seconds, spend="1.90", ended=ended)
            )
        return f"{seconds}s in {month}"

    async def rent(self) -> str:
        number, today = uuid4(), today_ist()
        for _ in range(2):
            async with tenant_session(self.tenant) as session:
                await charge_number_rental(
                    session,
                    tenant_id=self.tenant,
                    number_id=number,
                    anchor=today,
                    period_start=today,
                    inr_per_month=Decimal("499"),
                )
        return "499, asked twice"

    async def dashboard_refund(self) -> str:
        open_ones = [p for p in self.payments if self._still_with_us(p) > 0]
        if not open_ones:
            return "nothing to refund"
        payment_id = self.dice.choice(open_ones)
        amount = self.part_of(self._still_with_us(payment_id))
        _refund, lands = self._refund_reports(payment_id, amount, notes=[])
        return f"{payment_id} {amount} lands={lands}"

    async def refund(self) -> str:
        for payment_id in self.dice.sample(list(self.payments), len(self.payments)):
            async with tenant_session(self.tenant) as session:
                paid = await billing.find_topup(session, tenant_id=self.tenant, ref=payment_id)
                if paid is None:
                    continue
                facts: dict[str, Any] = {
                    "tenant_id": self.tenant,
                    "payment_id": payment_id,
                    "payment_total_inr": paid.amount_inr,
                    "topup_entry_id": paid.entry_id,
                }
                most = await payments.refundable_of_payment(session, **facts)
            most = min(most, self._still_with_us(payment_id))
            if most <= 0:
                continue
            amount = self.part_of(most)
            async with tenant_session(self.tenant) as session:
                claim = await payments.claim_refund(session, amount_inr=amount, **facts)
            if not claim.claimed:
                return f"{payment_id} {amount} was already asked for"
            refund_id, lands = self._refund_reports(
                payment_id, amount, notes={payments.NOTES_TENANT_KEY: str(self.tenant)}
            )
            if self.dice.random() < 0.7:  # else the provider's answer never came back to us
                async with tenant_session(self.tenant) as session:
                    await payments.bind_refund_claim(
                        session,
                        tenant_id=self.tenant,
                        refund_key=claim.refund_key,
                        refund_id=refund_id,
                    )
            return f"{payment_id} {amount} lands={lands}"
        return "nothing refundable"

    async def dispute(self) -> str:
        open_ones = [p for p in self.payments if self.payments[p]["dispute"] is None]
        if not open_ones:
            return "nothing to dispute"
        payment_id = self.dice.choice(open_ones)
        amount = self.dice.choice([self.payments[payment_id]["amount"], Decimal(100)])
        told = [("open", "chargeback")]
        if self.dice.random() < 0.5:
            told.append(("under_review", "chargeback"))
        outcome = self.dice.choice(["won", "lost", "closed"])
        told.append((outcome, "chargeback"))
        if outcome == "won":  # and the client's bank challenges it a second time
            outcome = self.dice.choice(["won", "lost"])
            told += [("open", "pre_arbitration"), (outcome, "pre_arbitration")]
        self.payments[payment_id]["dispute"] = amount if outcome == "lost" else ZERO
        dispute_id = f"disp_{uuid4().hex[:14]}"
        for status, phase in told:
            self._will_report(
                f"payment.dispute.{'created' if status == 'open' else status}",
                payment_id,
                dispute={
                    "id": dispute_id,
                    "payment_id": payment_id,
                    "amount": int(amount * 100),
                    "currency": "INR",
                    "status": status,
                    "phase": phase,
                },
            )
        return f"{payment_id} {amount} {told}"

    async def expire(self) -> str:
        async with tenant_session(self.tenant) as session:
            lots = [
                lot.lot_id
                for lot in await billing.credit_lots.read_open_lots(session, tenant_id=self.tenant)
                if lot.expires_at is not None
            ]
            if not lots:
                return "nothing that expires"
            gone = await credit_expiry.expire_lot(
                session,
                tenant_id=self.tenant,
                lot_id=self.dice.choice(lots),
                now=datetime.now(UTC) + timedelta(days=400),
            )
        return f"{gone and gone.credits_inr}"

    async def lower_price(self) -> str:
        async with tenant_session(self.tenant) as session:
            lots = await billing.credit_lots.read_open_lots(session, tenant_id=self.tenant)
            if not lots:
                return "no credit held"
            lot = self.dice.choice(lots)
            clear = lot.clear_inr_per_min - Decimal("0.0375")
            await billing.reprice_lot(
                session,
                tenant_id=self.tenant,
                lot_id=lot.lot_id,
                rates=billing.LotRates(clear, lot.studio_inr_per_min),
                reason="kept a client",
                operator_id=None,
            )
        return f"to {clear}"

    async def issue(self) -> str:
        said = []
        for month in (_months_back(self.month, 2), _months_back(self.month, 1)):
            async with tenant_session(self.tenant) as session:
                outcome, _ = await invoice_series.issue_invoice(
                    session, tenant_id=self.tenant, month=month, now=self.now
                )
            said.append(f"{month} {outcome}")
        return ", ".join(said)

    # --- the books ----------------------------------------------------------------------------

    async def check(self) -> None:
        async with tenant_session(self.tenant) as session:
            entries = (
                await session.execute(
                    text("SELECT delta, balance_after FROM credit_ledger ORDER BY occurred_at, id")
                )
            ).all()
            running = ZERO
            for delta, after in entries:
                running += delta
                assert after == running, "an entry's balance is not the sum of the entries so far"
            shown = (await billing.get_balance(session, tenant_id=self.tenant)).amount_inr
            assert shown == running, "the balance shown is not the sum of the ledger"

            held = await billing.credit_lots.read_open_lots(session, tenant_id=self.tenant)
            assert sum((lot.credits_remaining for lot in held), ZERO) == max(running, ZERO)

            calls, ai_help, corrections, rent, expired, added, refunded, disputed = (
                await session.execute(
                    text(
                        f"SELECT {wallet.DRAWDOWN_BUCKETS_SQL}, {wallet.CREDIT_ADDED_SQL}, "
                        f"{wallet.REFUNDED_SQL}, {wallet.DISPUTED_SQL} FROM credit_ledger "
                        "WHERE tenant_id = :tid"
                    ),
                    {"tid": self.tenant, "ai_kind": wallet.OVERAGE_META_KIND},
                )
            ).one()
            figures = (calls, ai_help, corrections, rent, expired, added, refunded, disputed)
            assert min(figures) >= 0, figures
            left = added - calls - ai_help - corrections - rent - expired - refunded - disputed
            assert left == running, "what Billing shows does not explain the balance"

            await self._nothing_expired_twice(session)
            await self._this_month_agrees(session)

    async def _nothing_expired_twice(self, session: AsyncSession) -> None:
        """What expired of a purchase is never more than what of its payment is still ours. Not
        asked of a payment whose returns ran ahead of it, or passed its amount together: then which
        of the client's purchases paid for them is a matter of order."""
        left = await billing.payments_left_inr(
            session, tenant_id=self.tenant, payment_refs=list(self.payments)
        )
        for payment_id, still in left.items():
            held = self.payments[payment_id]
            assert still <= held["amount"]
            held["over_returned"] = held["over_returned"] or still < 0
            paid = await billing.find_topup(session, tenant_id=self.tenant, ref=payment_id)
            assert paid is not None
            lot = await billing.purchase_lot_of_entry(
                session, tenant_id=self.tenant, ledger_entry_id=paid.entry_id
            )
            if lot is None or held["over_returned"]:
                continue
            expired, _rows = await billing.still_lapsed_inr(
                session, tenant_id=self.tenant, lot_id=lot.lot_id
            )
            assert expired <= still, (payment_id, held["amount"], still, expired)

    async def _this_month_agrees(self, session: AsyncSession) -> None:
        counted = (await session.execute(text("SELECT month, billed_inr FROM spend_state"))).first()
        if counted is None or counted[0] != billing.current_billing_month():
            return
        usage = await billing.usage_summary(session, tenant_id=self.tenant)
        assert billing.to_paise(counted[1]) == usage["month_charges_inr"]

    async def hear_everything(self) -> None:
        """Every report has arrived in the end, the refused ones again after what they need."""
        for _ in range(4):
            waiting, self.reports = self.reports, []
            self.dice.shuffle(waiting)
            for report in waiting:
                heard = await self._hear(report)
                self.steps.append(f"at last {report[0]} {heard}")
                if heard == "payment_tenant_unresolved":
                    self.reports.append(report)
                await self.check()
        assert not self.reports

    async def each_payment_ended_where_the_provider_has_it(self) -> None:
        async with tenant_session(self.tenant) as session:
            moved = (
                await session.execute(
                    text(
                        "SELECT meta->>'payment_ref', reason, -SUM(delta) FROM credit_ledger "
                        "WHERE reason IN ('refund', 'adjustment') GROUP BY 1, 2"
                    )
                )
            ).all()
        back = {(ref, reason): amount for ref, reason, amount in moved}
        for payment_id, held in self.payments.items():
            refunded = sum((a for a, landed in held["refunds"].values() if landed), ZERO)
            assert back.get((payment_id, "refund"), ZERO) == refunded, payment_id
            assert back.get((payment_id, "adjustment"), ZERO) == (held["dispute"] or ZERO)

    async def the_statements_name_every_charge_once(self) -> None:
        await self.issue()
        async with tenant_session(self.tenant) as session:
            charged = await session.scalar(
                text("SELECT COALESCE(-SUM(delta), 0) FROM credit_ledger WHERE reason = 'usage'")
            )
            stated, month = ZERO, _months_back(self.month, 2)
            while month <= billing.current_billing_month():
                document = await invoice.build_invoice(session, tenant_id=self.tenant, month=month)
                lines = sum((Decimal(line["amount_inr"]) for line in document["line_items"]), ZERO)
                assert lines == Decimal(document["total_inr"])
                stated += lines
                month = _months_back(month, -1)
            series = await history.spend_series(
                session,
                tenant_id=self.tenant,
                start=history.today_ist() - timedelta(days=6),
                end=history.today_ist(),
            )
        # Each of the three months rounds its own total to the paisa.
        assert abs(stated - charged) <= 2 * PAISA, (stated, charged)
        assert series.calls_inr + series.number_rental_inr == pytest.approx(charged, abs=PAISA)


@pytest.fixture(autouse=True)
def _expiring_credit_and_numbered_statements(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setattr(get_settings(), "credit_pack_expiry_months", 12)
    opened = _months_back(ist_billing_month(datetime.now(UTC)), 3)
    for module in (invoice, invoice_series):
        monkeypatch.setattr(module, "SERIES_START_MONTH", opened)


@pytest.mark.parametrize("seed", [1, 46, 72, 144])
async def test_whatever_happens_to_a_wallet_its_books_agree(seed: int) -> None:
    walk = _Walk(seed)
    await walk.open()
    try:
        for _ in range(45):
            step = walk.dice.choice(STEPS)
            walk.steps.append(f"{step}: {await getattr(walk, step)()}")
            await walk.check()
        await walk.hear_everything()
        await walk.each_payment_ended_where_the_provider_has_it()
        await walk.the_statements_name_every_charge_once()
    except Exception:
        print("\n".join(walk.steps))
        raise


async def test_a_wallet_everybody_moves_at_once_still_agrees() -> None:
    """Two tabs paying, a call ending, a refund, a rent and an expiry in the same moment."""
    walk = _Walk(7)
    await walk.open()
    for _ in range(4):
        await walk.pay()
        await walk.dashboard_refund()
        await walk.dispute()
        together = walk.dice.sample(["report"] * 5 + ["call", "call", "rent", "expire", "bank"], 7)
        await asyncio.gather(*(getattr(walk, step)() for step in together))
        await walk.check()
    await walk.hear_everything()
    await walk.each_payment_ended_where_the_provider_has_it()
