"use client";

import { CopyButton } from "@/components/interior/copy-button";
import { formatINRExact, formatIST } from "@/components/ui";
import { Why } from "@/components/why";
import type { RestatementResult } from "@/lib/api/credits";
import type { CreditLot } from "@/lib/api/creditLots";
import { lookup } from "@/lib/lookup";
import { wordsFor } from "@/lib/plainWords";

/**
 * One lot, as the rows of the wallet's Lots view and the receipts of the writes that open
 * or restate one.
 *
 * Named by RUNG (the label the client reads), not by vendor. Which company speaks a rung
 * depends on the engine (D-687) and can change under a lot while its frozen rate does not:
 * the rate is the RUNG's, never the vendor's. An operator reconciling an invoice reads the
 * vendor on the model-pricing panel.
 */
export function LotRates({ lot }: { lot: CreditLot }) {
  return (
    <>
      <span className="block whitespace-nowrap">
        {lot.clear_label} {formatINRExact(lot.clear_inr_per_min)}
      </span>
      <span className="block whitespace-nowrap">
        {lot.studio_label} {formatINRExact(lot.studio_inr_per_min)}
      </span>
    </>
  );
}

/** The lot's id as a line of a receipt's details, or nothing when the write opened none. */
export function lotIds(lot: CreditLot | null): { label: string; value: string }[] {
  return lot === null ? [] : [{ label: "Lot", value: lot.lot_id }];
}

/**
 * THE LOT A WRITE OPENED, on the receipt for that write.
 *
 * Rendered from the write's OWN answer, never from the wallet re-read: the point is to name
 * the object this click created, and a list read a moment later cannot say which of five
 * lots that was. `null` is the wire's own answer for a write that restated an existing lot
 * rather than opening one, so nothing is claimed.
 */
export function LotReceipt({ lot, lead }: { lot: CreditLot | null; lead: string }) {
  if (lot === null) return null;
  return (
    <p>
      {lead} of {formatINRExact(lot.credits_total)} at{" "}
      {lot.clear_label} {formatINRExact(lot.clear_inr_per_min)} and {lot.studio_label}{" "}
      {formatINRExact(lot.studio_inr_per_min)} a minute. Those rates are frozen on it: a later change to the rate
      card does not move them.
    </p>
  );
}

/**
 * WHAT A RESTATEMENT DID TO THE LOT — totals moved, rates untouched, and the shortfall.
 *
 * A restatement is the one write on this screen that touches an existing lot, so it is the
 * one an operator would reasonably fear had re-priced a client's credit; saying it did not,
 * at the moment it did not, is what makes the promise checkable rather than merely true.
 */
export function LotRestatementReceipt({ result }: { result: RestatementResult }) {
  const lot = result.lot;
  if (lot === null) return null;
  const shortfall_inr = result.lot_shortfall_inr;
  return (
    <>
      <p className="mt-1">
        Its lot now holds {formatINRExact(lot.credits_remaining)} of {formatINRExact(lot.credits_total)}. Its rates are
        unchanged at {lot.clear_label} {formatINRExact(lot.clear_inr_per_min)} and{" "}
        {lot.studio_label} {formatINRExact(lot.studio_inr_per_min)} a minute:{" "}
        <span className="font-semibold">a restatement moves totals, never rates.</span>
      </p>
      {shortfall_inr && (
        <p className="mt-1">
          {formatINRExact(shortfall_inr)} of the correction was more than the lot had left, so it
          became overdraft on the wallet. The next payment repays that before it opens a new
          lot.
        </p>
      )}
    </>
  );
}

/** `credit_lots.source` (`billing/lots.LotSource`) as an operator reads it; a source this
 * build does not know is shown as itself. */
const LOT_SOURCE: Readonly<Record<string, string>> = {
  topup: "from a top-up",
  grant: "from a grant",
  bonus_legacy: "from an old bonus",
  migration: "moved from the old balance",
  override: "at a price we lowered",
};

/** When the credit was bought and how; the id support may ask for is behind "Details". */
export function LotOrigin({ lot }: { lot: CreditLot }) {
  return (
    <>
      {formatIST(lot.opened_at, { year: true })}, {wordsFor(LOT_SOURCE, lot.source)}
      <Why label="Details">
        <span className="flex items-center gap-1">
          Id for support
          <CopyButton value={lot.lot_id} label="Copy this credit's id" />
        </span>
      </Why>
    </>
  );
}
