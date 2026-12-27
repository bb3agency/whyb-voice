"""Holding credit that may be leaving, and giving it back if it does not leave.

A hold is an `adjustment` debit keyed by its caller (`<kind>:<id>`) that takes the credit
off the lots as well as the balance, so everything that reads either — the outbound and
inbound credit gates, the runway, the balance a client sees — treats it as gone at once.
A release is the compensating `adjustment` credit (hard rule 4), put back on the lots the
hold took it from. Disputes hold a disputed payment (`disputes`); refunds hold the credit
of a refund that has been asked for and not yet processed (`refund_hold`).

Both functions run inside the caller's transaction under `lock_tenant_credits`, which
`record_entry` and the caller's idempotency lookup take.
"""

from __future__ import annotations

from datetime import UTC, datetime
from decimal import Decimal
from typing import Any, Final
from uuid import UUID

from sqlalchemy import text
from sqlalchemy.ext.asyncio import AsyncSession

from apps.api.billing.credit_expiry import CREDIT_EXPIRY_META_KIND, credit_expiry_ref
from apps.api.billing.lots import LotSplit, read_lot, return_credits, split_meta
from apps.api.billing.service import (
    CREDIT_EXPIRY_RESTATED_META_KIND,
    DISPUTE_HOLD_KIND,
    DISPUTE_RELEASE_KIND,
    REFUND_HOLD_KIND,
    REFUND_HOLD_RELEASED_KIND,
    EntryLot,
    LotRates,
    apply_credit_to_lots,
    find_entry_by_ref,
    find_topup,
    purchase_lot_of_entry,
    rate_card_at,
    record_entry,
    remove_credit_from_lots,
    still_lapsed_inr,
)


async def hold_credit(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    amount_inr: Decimal,
    ref: str,
    paid_entry_id: UUID | None,
    meta: dict[str, Any],
) -> list[LotSplit]:
    """Write the hold: credit off the lots (the purchase's own lot first when
    `paid_entry_id` names it), then the keyed debit carrying what the lots gave up.
    Returns the splits. `allow_negative`: the money is leaving whether or not the client
    has already spent it."""
    removal = await remove_credit_from_lots(
        session, tenant_id=tenant_id, corrected_entry_id=paid_entry_id, amount_inr=amount_inr
    )
    row_meta = dict(meta)
    if removal.splits:
        row_meta["lots"] = split_meta(removal.splits)
    if removal.expiry_restated_inr > 0:
        # The part of the hold met from credit that had lapsed: given back by a
        # compensating row, so a release must not credit it a second time.
        row_meta["expiry_restated_inr"] = str(removal.expiry_restated_inr)
    # How far the hold restated the purchase's lot down, always written (zero included) so a
    # release can tell this hold from one written before the key existed.
    row_meta["lot_restated_inr"] = str(removal.lot_restated_inr)
    await record_entry(
        session,
        tenant_id=tenant_id,
        delta=-amount_inr,
        reason="adjustment",
        ref=ref,
        meta=row_meta,
        allow_negative=True,
        paired_with_inr=removal.expiry_restated_inr,
    )
    return removal.splits


async def _return_to_held_lots(
    session: AsyncSession,
    *,
    lot: EntryLot | None,
    lot_restated: Decimal,
    taken: Any,
    amount: Decimal,
    balance_after: Decimal,
) -> Decimal:
    """Give a released hold's credit back where the hold took it, after the release has
    repaid any overdraft (plan §0 Q5); return how much credit went back.

    First the purchase's own lot, if the hold restated it down (`lot_restated`): its
    `credits_total` back in full, its `credits_remaining` by what the restatement took off
    it (the restatement less the splits that met its shortfall). Then each `meta.lots`
    split to its lot, in the order taken. A lot that can no longer take credit back
    (lapsed, re-priced) is skipped and its share is left for the caller to place."""
    overdraft_before = max(-(balance_after - amount), Decimal("0"))
    budget = amount - min(amount, overdraft_before)
    returned = Decimal("0")
    if lot is not None and lot_restated > 0:
        shortfall = sum((Decimal(str(s["credits"])) for s in taken or []), Decimal("0"))
        give = min(max(lot_restated - shortfall, Decimal("0")), budget)
        if await return_credits(session, lot_id=lot.lot_id, credits_inr=give, sold=lot_restated):
            returned += give
    for split in taken or []:
        lot_id = split.get("lot_id")
        give = min(Decimal(str(split["credits"])), budget - returned)
        if lot_id is None or give <= 0:
            continue
        if await return_credits(session, lot_id=UUID(lot_id), credits_inr=give):
            returned += give
    return returned


#: Of one purchase whose lot expired: what expired and nobody gave back by hand, and what else of
#: its payment has gone back since (this hold apart). A hold made before the expiry is not among
#: it, so its release is not either.
_EXPIRED_AND_RETURNED_SQL: Final = f"""
WITH expiry AS (
  SELECT -delta AS amount, occurred_at AS at FROM credit_ledger
   WHERE tenant_id = :tid AND reason = 'adjustment' AND ref = :ref
), by_hand AS (
  SELECT COALESCE(SUM(g.delta), 0) AS amount FROM credit_ledger g
   WHERE g.tenant_id = :tid AND g.reason = 'adjustment' AND g.delta > 0
     AND g.meta->>'kind' IS DISTINCT FROM '{CREDIT_EXPIRY_RESTATED_META_KIND}'
     AND g.meta->>'corrects_entry_id' IN (
         SELECT CAST(x.id AS text) FROM credit_ledger x WHERE x.tenant_id = :tid
          AND x.reason = 'adjustment' AND x.meta->>'kind' = '{CREDIT_EXPIRY_META_KIND}'
          AND x.meta->>'lot_id' = :lot)
)
SELECT expiry.amount - by_hand.amount, COALESCE((
  SELECT -SUM(r.delta) FROM credit_ledger r
   WHERE r.tenant_id = :tid AND r.reason IN ('refund', 'adjustment') AND r.id <> :hold
     AND (r.meta->>'payment_ref' = :pid OR r.meta->>'corrects_entry_id' = :paid)
     AND r.occurred_at > expiry.at
     AND NOT EXISTS (
       SELECT 1 FROM credit_ledger h
        WHERE h.tenant_id = :tid AND h.reason = 'adjustment' AND h.occurred_at < expiry.at
          AND h.ref = CASE r.meta->>'kind'
            WHEN '{REFUND_HOLD_RELEASED_KIND}' THEN '{REFUND_HOLD_KIND}:' || (r.meta->>'hold_key')
            WHEN '{DISPUTE_RELEASE_KIND}' THEN
              '{DISPUTE_HOLD_KIND}:' || substr(r.ref, length('{DISPUTE_RELEASE_KIND}:') + 1) END)
), 0)
FROM expiry, by_hand
"""


async def _expires_again(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    lot_id: UUID,
    payment_id: str,
    paid_entry_id: UUID,
    hold_entry_id: UUID,
    hold: Decimal,
) -> Decimal:
    """How much of a hold given back is credit that had expired, and so expires again: what
    expired, less what the purchase's other returns use, less what is expired already.

    Not simply what this hold took from the expiry. While two returns of one purchase are open
    (a refund on its way and a dispute), the first uses the expired credit and the second takes
    live credit in its place; whichever is given back, the client must end where it would have
    been had only the other been made."""
    row = (
        await session.execute(
            text(_EXPIRED_AND_RETURNED_SQL),
            {
                "tid": tenant_id,
                "ref": credit_expiry_ref(lot_id),
                "lot": str(lot_id),
                "pid": payment_id,
                "paid": str(paid_entry_id),
                "hold": hold_entry_id,
            },
        )
    ).first()
    if row is None:
        return Decimal("0")
    expired, returned = Decimal(str(row[0])), Decimal(str(row[1]))
    already, _rows = await still_lapsed_inr(session, tenant_id=tenant_id, lot_id=lot_id)
    return min(max(expired - returned - already, Decimal("0")), hold)


async def release_credit_hold(
    session: AsyncSession,
    *,
    tenant_id: UUID,
    hold_entry_id: UUID,
    hold_amount_inr: Decimal,
    ref: str,
    meta: dict[str, Any],
    payment_id: str,
) -> None:
    """Write the release of one hold: the compensating credit under `ref`, then the credit
    back onto the lots the hold took it from. The caller has checked, under the credit
    lock, that this hold is not already released."""
    # What the hold actually took: its own row, less any lapsed credit the hold was met
    # from and that a compensating row already gave back.
    taken, lot_restated = (
        await session.execute(
            text(
                "SELECT meta->'lots', meta->>'lot_restated_inr' FROM credit_ledger WHERE id = :id"
            ),
            {"id": hold_entry_id},
        )
    ).one()
    paid = await find_topup(session, tenant_id=tenant_id, ref=payment_id)
    lot = (
        None
        if paid is None
        else await purchase_lot_of_entry(
            session, tenant_id=tenant_id, ledger_entry_id=paid.entry_id
        )
    )
    from_lapse = (
        Decimal("0")
        if lot is None or paid is None
        else await _expires_again(
            session,
            tenant_id=tenant_id,
            lot_id=lot.lot_id,
            payment_id=payment_id,
            paid_entry_id=paid.entry_id,
            hold_entry_id=hold_entry_id,
            hold=abs(hold_amount_inr),
        )
    )
    amount = abs(hold_amount_inr) - from_lapse
    if from_lapse > 0 and lot is not None:
        # That credit lapses again, by a row of its own: the hold was met from it by a row that
        # put it back (`service._restate_lapsed_credit`), and the release below gives back the
        # whole hold. Netting the two into one smaller release left the wallet saying for good
        # that money was refunded or disputed when it was not.
        await record_entry(
            session,
            tenant_id=tenant_id,
            delta=-from_lapse,
            reason="adjustment",
            ref=f"{credit_expiry_ref(lot.lot_id)}:{ref}",
            meta={
                "kind": CREDIT_EXPIRY_META_KIND,
                "lot_id": str(lot.lot_id),
                "credits_inr": str(from_lapse),
            },
            allow_negative=True,
            paired_with_inr=from_lapse,
        )
    balance = await record_entry(
        session,
        tenant_id=tenant_id,
        delta=abs(hold_amount_inr),
        reason="adjustment",
        ref=ref,
        meta=meta,
        paired_with_inr=-from_lapse,
    )
    released = await find_entry_by_ref(session, tenant_id=tenant_id, reason="adjustment", ref=ref)
    assert released is not None
    # THE CREDIT GOES BACK WHERE THE HOLD TOOK IT FROM. A hold larger than what was left on
    # the purchase's lot was met from later lots too (`meta.lots`), and restating the whole
    # release onto the one lot moved that credit to that purchase's rates and left its lot
    # claiming a purchase larger than the one made. A hold written before
    # `lot_restated_inr` existed records too little to undo it, and keeps the restatement.
    legacy = lot_restated is None
    returned = (
        Decimal("0")
        if legacy
        else await _return_to_held_lots(
            session,
            lot=lot,
            lot_restated=Decimal(str(lot_restated)),
            taken=taken,
            amount=amount,
            balance_after=balance.amount_inr,
        )
    )
    if returned >= amount:
        return
    # What is left: the overdraft the release repays, the part of the hold that reached no
    # lot, and the share of a lot that could no longer take it back. It opens its own lot,
    # at the purchase's rates when there is one.
    purchase = None if lot is None else await read_lot(session, lot_id=lot.lot_id)
    await apply_credit_to_lots(
        session,
        tenant_id=tenant_id,
        credits_inr=amount - returned,
        balance_after=balance.amount_inr - returned,
        rates=(
            LotRates(
                clear_inr_per_min=purchase.clear_inr_per_min,
                studio_inr_per_min=purchase.studio_inr_per_min,
            )
            if purchase is not None
            else (
                await rate_card_at(session, tenant_id=tenant_id, at=datetime.now(UTC))
            ).for_purchase(pack_id=None, amount_inr=amount)
        ),
        source="topup",
        pack_id=None,
        ledger_entry_id=released.entry_id,
        restate_lot_id=lot.lot_id if legacy and lot is not None else None,
    )


__all__ = ["hold_credit", "release_credit_hold"]
