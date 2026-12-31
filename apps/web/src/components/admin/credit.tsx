import { formatCount, formatINRExact } from "@/components/ui";
import { formatPayableINR } from "@/lib/numberDisplay";
import type { TenantSummary } from "@/lib/api/admin";

export type TenantCredit = Pick<TenantSummary, "plan_tier" | "credit_inr" | "minutes_left"> &
  Partial<Pick<TenantSummary, "credit_unpacked_inr">>;

/**
 * A client's credit as one amount, for the list of clients: the minutes on each voice are a press away
 * (`creditLine` in the row's menu). What an operator scans the list for is said in words beside the
 * amount: overdrawn, and money that buys no minute. An account still on the retired invoiced motion
 * (D-707) has no wallet yet: "Moving to credits", never "₹0".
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
