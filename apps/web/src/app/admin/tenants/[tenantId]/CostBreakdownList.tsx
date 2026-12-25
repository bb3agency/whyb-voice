import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { formatCountOf, formatINRExact, hasNonZeroDigit } from "@/components/ui";
import type { CostBreakdown } from "@/lib/api/spend";

/** Our cost as far as it is known: a figure that leaves out usage nobody recorded a rate for is a
 *  floor, and one made of nothing else is not known, never ₹0. */
export function costSoFar(amount: string, unpricedRows: number): string {
  if (!(unpricedRows > 0)) return formatINRExact(amount);
  return hasNonZeroDigit(amount) ? `At least ${formatINRExact(amount)}` : "Not known yet";
}

/** What `costSoFar` leaves out, in one sentence; nothing when every cost has its price. */
export function unpricedLine(unpricedRows: number): string | null {
  if (!(unpricedRows > 0)) return null;
  return `${formatCountOf(unpricedRows, "cost has", "costs have")} no price, because a rate was not recorded. The real cost is higher.`;
}

/**
 * WHAT A CLIENT COST US, SPLIT BY WHAT IT BOUGHT — one rendering for the three screens that
 * report it (Overview, Spend, the trial panel). The figures are the server's
 * `CostBreakdownOut`, read by one function (`billing/cost_breakdown.py`), so the screens
 * differ only in the window: the IST month, or the trial's own days.
 *
 * Admin realm only: every figure is our supplier cost. Nothing is added up here; the total
 * is the server's.
 */
export function CostBreakdownList({
  breakdown,
  unpricedRows,
  total = true,
}: {
  breakdown: CostBreakdown;
  /** Usage rows these figures leave out because nobody recorded a rate for them. */
  unpricedRows: number;
  /** Off where the total already stands above the list as the screen's figure. */
  total?: boolean;
}) {
  const rows: { label: string; value: string; detail: string | null; unknown?: boolean }[] = [
    {
      label: `${ASSISTANT_NAME} and other AI help`,
      value: breakdown.assistant_inr,
      detail: formatCountOf(breakdown.assistant_requests, "action"),
    },
    {
      label: "Preparing their knowledge",
      value: breakdown.knowledge_inr,
      detail: formatCountOf(breakdown.knowledge_requests, "job"),
    },
    {
      label: "Calls",
      value: breakdown.calls_inr,
      detail: formatCountOf(breakdown.calls, "call"),
      // Calls that cost nothing do not exist: with a rate missing, theirs is the missing one.
      unknown: unpricedRows > 0 && breakdown.calls > 0 && !hasNonZeroDigit(breakdown.calls_inr),
    },
    { label: "Phone number rental", value: breakdown.other_inr, detail: null },
    {
      label: "Forwarding checks, WhatsApp and voice notes",
      value: breakdown.absorbed_other_inr,
      detail: null,
    },
  ];
  return (
    <dl className="divide-y divide-line">
      {rows.map((row) => (
        <div key={row.label} className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-0.5 py-1.5">
          <dt className="text-meta text-ink-muted">{row.label}</dt>
          <dd className="ml-auto text-right text-body tabular-nums text-ink">
            {row.unknown ? "Not known yet" : formatINRExact(row.value)}
            {/* Under the amount: beside it, the amounts ended at three different places. */}
            {row.detail && <span className="block text-meta text-ink-muted">{row.detail}</span>}
          </dd>
        </div>
      ))}
      {total && (
        <div className="flex flex-wrap items-baseline justify-between gap-x-4 py-1.5">
          <dt className="text-meta font-semibold text-ink">Total cost to us</dt>
          <dd className="ml-auto text-right text-body font-semibold tabular-nums text-ink">
            {costSoFar(breakdown.total_inr, unpricedRows)}
          </dd>
        </div>
      )}
    </dl>
  );
}

/** The same breakdown as copilot facts, so the assistant quotes the screen's own numbers. */
export function costBreakdownFacts(
  prefix: string,
  scope: string,
  breakdown: CostBreakdown,
  unpricedRows: number,
): { key: string; label: string; value: string }[] {
  const unpriced = unpricedLine(unpricedRows);
  return [
    ...(unpriced ? [{ key: `${prefix}_unpriced`, label: `Costs with no price, ${scope}`, value: unpriced }] : []),
    { key: `${prefix}_total_inr`, label: `Cost to us, all in, ${scope} (₹)`, value: breakdown.total_inr },
    {
      key: `${prefix}_assistant`,
      label: `${ASSISTANT_NAME} and other AI help, ${scope} (₹, actions)`,
      value: `${breakdown.assistant_inr} across ${formatCountOf(breakdown.assistant_requests, "action")}`,
    },
    {
      key: `${prefix}_knowledge`,
      label: `Preparing their knowledge, ${scope} (₹, jobs)`,
      value: `${breakdown.knowledge_inr} across ${formatCountOf(breakdown.knowledge_requests, "job")}`,
    },
    {
      key: `${prefix}_calls`,
      label: `Calls, ${scope} (₹, count)`,
      value: `${breakdown.calls_inr} across ${formatCountOf(breakdown.calls, "call")}`,
    },
    { key: `${prefix}_rental`, label: `Phone number rental, ${scope} (₹)`, value: breakdown.other_inr },
    {
      key: `${prefix}_absorbed_other`,
      label: `Forwarding checks, WhatsApp messages and voice notes we absorb, ${scope} (₹)`,
      value: breakdown.absorbed_other_inr,
    },
  ];
}
