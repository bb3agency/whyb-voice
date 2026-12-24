import { DrawnButton, Panel } from "@/components/marketing/home/mockups/kit";

/**
 * The client billing console (`app/c/[slug]/billing/**`), re-drawn for `/pricing`.
 *
 * Labels are the console's own: "Credit is running low" (`WalletHero.tsx`) and "Your spending
 * limit" with its three rows (`UsageTab.tsx::SpendingLimit`).
 *
 * NO RUPEE FIGURE IS DRAWN, and that is a rule of this page rather than a style. Every ₹
 * figure on `/pricing` must be one the rate card sent (`marketingPages.test.tsx`, "invents
 * no figure"), so a sample balance would be an invented price however it was captioned.
 * Amounts are masked the way the sample phone numbers are; minutes are the illustrative data.
 */

/** A rupee amount the illustration does not state. Same idea as `MaskedPhone`. */
function MaskedAmount({ className = "" }: { className?: string }) {
  return (
    <span className={`whitespace-nowrap tabular-nums tracking-wider text-ink-faint ${className}`}>₹ ••,•••</span>
  );
}

/** The client's own limit beside the one in their arrangement. */
export function SpendingLimitMock() {
  const rows = [
    { label: "In force this month", value: "3,000 minutes", strong: true },
    { label: "Limit on your plan", value: "5,000 minutes", strong: false },
  ] as const;
  return (
    <Panel className="mk-rise mk-s2 p-3 sm:p-5">
      <span className="block text-[13px] font-semibold text-ink">Your spending limit</span>
      <span className="mt-3 flex flex-col gap-2 text-[13px]">
        {rows.map((row) => (
          <span key={row.label} className="flex items-baseline justify-between gap-3">
            <span className="text-ink-muted">{row.label}</span>
            <span className={`shrink-0 tabular-nums ${row.strong ? "font-semibold text-ink" : "text-ink"}`}>
              {row.value}
            </span>
          </span>
        ))}
        <span className="flex items-baseline justify-between gap-3">
          <span className="text-ink-muted">Used so far</span>
          <span className="flex shrink-0 items-baseline gap-1 tabular-nums text-ink">
            1,284 min · <MaskedAmount />
          </span>
        </span>
      </span>
      <span className="mt-4 flex flex-wrap items-end gap-2 border-t border-line pt-4">
        <span className="flex min-w-26 flex-1 flex-col gap-1 whitespace-nowrap text-[13px] font-emphasis text-ink-muted">
          <span>Minutes a month</span>
          <span className="rounded-md bg-surface px-2 py-1.5 sm:px-2.5 text-[13px] tabular-nums text-ink ring-1 ring-brand/50">
            3000
          </span>
        </span>
        <span className="flex min-w-26 flex-1 flex-col gap-1 whitespace-nowrap text-[13px] font-emphasis text-ink-muted">
          <span>Spend a month</span>
          <span className="rounded-md bg-surface px-2 py-1.5 sm:px-2.5 text-[13px] text-ink-faint ring-1 ring-line">
            ₹
          </span>
        </span>
        <DrawnButton>
          Save limit
        </DrawnButton>
      </span>
    </Panel>
  );
}

/** The notice over the page on the morning the balance crosses the warning line. */
export function LowCreditNoticeMock() {
  return (
    <span className="mk-rise mk-s3 block border-l-2 border-chart-warn bg-surface py-2 pl-3 text-[13px] text-ink">
      <span className="flex items-center gap-2 font-semibold">
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-chart-warn" />
        Credit is running low
      </span>
      <span className="mt-1 block pl-4 text-ink-muted">We email the account owner at this point too.</span>
    </span>
  );
}
