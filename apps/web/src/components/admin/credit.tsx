import { Fragment } from "react";

import { formatCount, formatINRExact } from "@/components/ui";
import { formatPayableINR } from "@/lib/numberDisplay";
import type { TenantSummary } from "@/lib/api/admin";

export type TenantCredit = Pick<TenantSummary, "plan_tier" | "credit_inr" | "minutes_left"> &
  Partial<Pick<TenantSummary, "credit_unpacked_inr">>;

/**
 * "Clear 240 min · Studio 80 min" — a client's minutes, one per voice quality, in the
 * catalogue order the server sends. Null when the server quotes none (an invoiced client,
 * or calling funded by a trial).
 */
export function minutesLine(credit: TenantCredit): string | null {
  const tiers = credit.minutes_left;
  if (!tiers || tiers.length === 0) return null;
  return tiers.map((tier) => `${tier.label} ${formatCount(tier.minutes)} min`).join(" · ");
}

/**
 * CREDIT LEFT, MINUTES FIRST AND RUPEES SECOND (founder, 10 Oct 2026): minutes are what an
 * operator quotes to a client on the phone, the balance is the ledger fact behind them.
 *
 * - An account still on the retired invoiced motion (D-707) has no wallet yet: "Moving to
 *   credits", never "₹0".
 * - A prepaid client on a trial has a balance and no minutes figure (D-536): "On trial".
 * - A row the server sent no credit for (an older API, or a surface that does not read the
 *   wallet) says nothing rather than a zero.
 */
export function CreditLeft({ credit, compact = false }: { credit: TenantCredit; compact?: boolean }) {
  if (credit.credit_inr === undefined || (credit.credit_inr === null && credit.minutes_left == null)) {
    if (credit.plan_tier === "managed") return <span className="text-ink-muted">Moving to credits</span>;
    return <span className="text-ink-muted">—</span>;
  }
  const tiers = credit.minutes_left && credit.minutes_left.length > 0 ? credit.minutes_left : null;
  const rupees = credit.credit_inr === null ? null : formatINRExact(credit.credit_inr);
  const overdrawn = credit.credit_inr !== null && credit.credit_inr.trim().startsWith("-");
  // Every quality at zero minutes: the client cannot place a call, which is the fact an
  // operator scanning the roster is looking for, so it takes the warn tone.
  const empty = tiers !== null && tiers.every((tier) => tier.minutes <= 0);
  return (
    <span className={compact ? "inline" : "block"}>
      <span className={`tabular-nums ${compact ? "mr-2" : ""} ${empty ? "font-semibold text-warn" : "text-ink"}`}>
        {tiers
          ? tiers.map((tier, index) => (
              // One quality to a line in the list, where a dot between two was left alone at the
              // end of a line; one sentence in a client's header.
              <Fragment key={tier.voice_tier}>
                {/* The balance buys one or the other: joined by a comma they read as a sum. */}
                {compact && index > 0 ? " or " : ""}
                <span className={compact ? "whitespace-nowrap" : "block whitespace-nowrap"}>
                  {tier.label} {formatCount(tier.minutes)} min
                </span>
              </Fragment>
            ))
          : "On trial"}
      </span>
      {rupees && (
        <span
          // In a header an amount and its words move to the next line together: split, "balance"
          // stood in front of the amount after it.
          className={`tabular-nums ${compact ? "mr-2 inline-block whitespace-nowrap" : "block"} text-meta ${overdrawn ? "font-semibold text-danger" : "text-ink-muted"}`}
        >
          {/* Visible, not screen-reader only: red alone is not a state a sighted
              colour-blind operator can read (WCAG 1.4.1). */}
          {overdrawn && "Overdrawn: "}
          {/* The minus never ends one line with its amount on the next: a debt would then read
              as money left. */}
          <span className={compact ? undefined : "whitespace-nowrap"}>{rupees}</span>
          {compact && !overdrawn && " balance"}
        </span>
      )}
      {/* Minutes are priced pack by pack, so rupees in no pack show no minutes. Saying so
          keeps "0 min" and a positive balance from reading as a contradiction. */}
      {credit.credit_unpacked_inr && /[1-9]/.test(credit.credit_unpacked_inr) && (
        <span
          className={`tabular-nums ${compact ? "inline-block whitespace-nowrap" : "block"} text-meta text-ink-muted`}
        >
          <span className={compact ? undefined : "whitespace-nowrap"}>{formatINRExact(credit.credit_unpacked_inr)}</span> not in a pack yet
        </span>
      )}
    </span>
  );
}

/**
 * The same credit as one amount, for the list of clients: the minutes on each voice are a press away
 * (`creditLine` in the row's menu, `CreditLeft` in the client's own header). What an operator scans the list for is said in words beside
 * the amount: overdrawn, and money that buys no minute.
 */
export function CreditAmount({ credit }: { credit: TenantCredit }) {
  if (credit.credit_inr === undefined || (credit.credit_inr === null && credit.minutes_left == null)) {
    return <span className="text-ink-muted">{credit.plan_tier === "managed" ? "Moving to credits" : "—"}</span>;
  }
  const { credit_inr: balance, minutes_left: tiers } = credit;
  const quoted = tiers && tiers.length > 0 ? tiers : null;
  const amount = balance === null ? null : formatPayableINR(balance);
  if (balance?.trim().startsWith("-")) {
    return <span className="font-semibold tabular-nums text-danger">Overdrawn: {amount}</span>;
  }
  if (!quoted) return <span className="tabular-nums text-ink">On trial{amount && balance && /[1-9]/.test(balance) ? `, ${amount}` : ""}</span>;
  const empty = quoted.every((tier) => tier.minutes <= 0);
  return (
    <span className={`tabular-nums ${empty ? "font-semibold text-warn" : "text-ink"}`}>
      {amount ?? `${quoted[0]?.label} ${formatCount(quoted[0]?.minutes)} min`}
      {empty && balance && /[1-9]/.test(balance) ? ", no minutes" : ""}
    </span>
  );
}

/** "Clear 720 min or Studio 540 min": what the balance buys, one or the other. Null when nothing is quoted. */
export function creditLine(credit: TenantCredit): string | null {
  const loose = credit.credit_unpacked_inr;
  const parts = [
    credit.minutes_left?.map((tier) => `${tier.label} ${formatCount(tier.minutes)} min`).join(" or "),
    // Rupees in no pack buy no minute yet, which is why a balance can stand beside none.
    loose && /[1-9]/.test(loose) ? `${formatINRExact(loose)} not in a pack yet` : null,
  ].filter(Boolean);
  return parts.length > 0 ? parts.join(", ") : null;
}
