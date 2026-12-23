import { Receipt } from "lucide-react";

import { DrawnButton, Panel, Tag, Window } from "@/components/marketing/home/mockups/kit";

/**
 * The client billing console (`app/c/[slug]/billing/**`), re-drawn for `/pricing`.
 *
 * Labels are the console's own: the view names (`billing/tabs.ts`), "Calling credit" and
 * "Credit is running low" (`WalletHero.tsx`), "Low-credit email" (`LowBalanceAlertPanel.tsx`),
 * "Your credit, by purchase" and "Spent first" (`LotsPanel.tsx`), "Your spending limit" and
 * its three rows (`UsageTab.tsx::SpendingLimit`), "Credit history" and its columns
 * (`WalletLedgerPanel.tsx`).
 *
 * NO RUPEE FIGURE IS DRAWN, and that is a rule of this page rather than a style. Every ₹
 * figure on `/pricing` must be one the rate card sent (`marketingPages.test.tsx`, "invents
 * no figure"), so a sample balance would be an invented price however it was captioned.
 * Amounts are masked the way the sample phone numbers are; minutes, days and dates are
 * the illustrative data. The voice name is the one the card sent (`tierLabel`), never
 * typed here, and only the voice an agent can be put on today is drawn.
 */

/** A rupee amount the illustration does not state. Same idea as `MaskedPhone`. */
export function MaskedAmount({ className = "" }: { className?: string }) {
  return (
    <span className={`whitespace-nowrap tabular-nums tracking-wider text-ink-faint ${className}`}>₹ ••,•••</span>
  );
}

const VIEWS = ["Usage", "Transactions", "Statements"] as const;

/** The three views under the balance, as the console's segmented switch draws them. */
function BillingViews({ active }: { active: (typeof VIEWS)[number] }) {
  return (
    <span className="mx-4 flex w-fit gap-0.5 rounded-lg bg-surface-muted p-0.5 text-[12px] font-emphasis sm:mx-5">
      {VIEWS.map((view) => (
        <span
          key={view}
          className={`rounded-md px-2 py-1 sm:px-3 ${view === active ? "bg-surface text-ink" : "text-ink-muted"}`}
        >
          {view}
        </span>
      ))}
    </span>
  );
}

/** The balance and what it lasts, the low-credit email, and the purchases it is made of. */
export function CreditOverviewMock({ voiceLabel }: { voiceLabel: string | null }) {
  const lots = [
    { bought: "4 Aug", first: true },
    { bought: "2 Sep", first: false },
  ] as const;
  return (
    <Window title="Credits & billing" className="mk-rise mk-s1">
      <span className="grid gap-3 p-4 sm:grid-cols-2 sm:p-5">
        <Panel className="mk-rise mk-s2 p-4">
          <span className="block text-[13px] font-semibold text-ink">Calling credit</span>
          <MaskedAmount className="mt-2 block text-2xl font-bold" />
          <span className="mt-2 block text-[12px] text-ink">About 23 days left</span>
          {voiceLabel !== null && (
            <span className="mt-1 block text-[12px] text-ink-muted">
              about <span className="font-semibold tabular-nums text-ink">1,140 minutes</span> on{" "}
              {voiceLabel}
            </span>
          )}
        </Panel>
        <Panel className="mk-rise mk-s3 flex flex-col items-start p-4">
          <span className="block text-[13px] font-semibold text-ink">Low-credit email</span>
          <span className="mt-2 block text-[12px] text-ink-muted">
            Emails the owner when credit drops below this
          </span>
          <Tag tone="emerald" className="mt-2">Below ₹ •••</Tag>
        </Panel>
      </span>
      <BillingViews active="Usage" />
      <span className="mk-rise mk-s4 block px-4 pt-3 pb-4 sm:px-5">
        <span className="block text-[13px] font-semibold text-ink">Your credit, by purchase</span>
        <span className="mt-1 block text-[12px] text-ink-muted">
          Each keeps its own rates. Oldest is used first.
        </span>
        <span className="mt-3 flex items-center gap-3 border-b border-line pb-1.5 text-[12px] font-semibold text-ink-muted">
          <span className="flex-1">Credit left</span>
          <span className="shrink-0 text-right">Bought</span>
        </span>
        {lots.map((lot) => (
          <span
            key={lot.bought}
            className="flex items-center gap-3 border-b border-line/60 py-2.5 text-[12px] last:border-b-0"
          >
            <span className="flex min-w-0 flex-1 flex-wrap items-center gap-x-2 gap-y-1">
              <MaskedAmount className="font-emphasis" />
              {lot.first && <span className="text-ink-muted">Spent first</span>}
            </span>
            <span className="shrink-0 text-right text-ink-muted">{lot.bought}</span>
          </span>
        ))}
      </span>
    </Window>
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
      <span className="mt-3 flex flex-col gap-2 text-[12px]">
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
        <span className="flex min-w-26 flex-1 flex-col gap-1 whitespace-nowrap text-[12px] font-emphasis text-ink-muted">
          <span>Minutes a month</span>
          <span className="rounded-md bg-surface px-2 py-1.5 sm:px-2.5 text-[12px] tabular-nums text-ink ring-1 ring-brand/50">
            3000
          </span>
        </span>
        <span className="flex min-w-26 flex-1 flex-col gap-1 whitespace-nowrap text-[12px] font-emphasis text-ink-muted">
          <span>Spend a month</span>
          <span className="rounded-md bg-surface px-2 py-1.5 sm:px-2.5 text-[12px] text-ink-faint ring-1 ring-line">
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
    <span className="mk-rise mk-s3 block border-l-2 border-chart-warn bg-surface py-2 pl-3 text-[12px] text-ink">
      <span className="flex items-center gap-2 font-semibold">
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-chart-warn" />
        Credit is running low
      </span>
      <span className="mt-1 block pl-4 text-ink-muted">We email the account owner at this point too.</span>
    </span>
  );
}

/** Transactions: every movement of credit is a line of its own. */
export function CreditHistoryMock() {
  const entries = [
    { when: "29 Sep", what: "Calls on 28 Sep", sign: "−" },
    { when: "28 Sep", what: "Calls on 27 Sep", sign: "−" },
    { when: "2 Sep", what: "Credit added", sign: "+" },
    { when: "2 Sep", what: "Calls on 1 Sep", sign: "−" },
  ] as const;
  return (
    <Panel className="mk-rise mk-s2 p-3 sm:p-5">
      <span className="block text-[13px] font-semibold text-ink">Credit history</span>
      <span className="mt-3 flex items-center gap-2 sm:gap-3 border-b border-line pb-1.5 text-[12px] font-semibold text-ink-muted">
        <span className="w-12 shrink-0 whitespace-nowrap sm:w-14">When</span>
        <span className="min-w-0 flex-1">What</span>
        <span className="shrink-0 text-right sm:w-20">Amount</span>
        <span className="hidden w-20 shrink-0 text-right sm:block lg:hidden xl:block">Balance after</span>
        <span className="hidden w-4 shrink-0 sm:block lg:hidden xl:block" />
      </span>
      {entries.map((entry, i) => (
        <span
          key={`${entry.when}-${i}`}
          className="flex items-center gap-2 border-b border-line/60 py-2.5 text-[12px] last:border-b-0 sm:gap-3"
        >
          <span className="w-12 shrink-0 whitespace-nowrap sm:w-14 text-ink-muted">{entry.when}</span>
          <span className="min-w-0 flex-1 text-ink">{entry.what}</span>
          <span className="flex shrink-0 items-baseline sm:w-20 justify-end gap-0.5 text-ink">
            {entry.sign}
            <MaskedAmount />
          </span>
          <span className="hidden w-20 shrink-0 justify-end sm:flex lg:hidden xl:flex">
            <MaskedAmount />
          </span>
          <span className="hidden w-4 shrink-0 justify-end text-ink-faint sm:flex lg:hidden xl:flex">
            {entry.what === "Credit added" && <Receipt aria-hidden className="h-3.5 w-3.5" />}
          </span>
        </span>
      ))}
    </Panel>
  );
}
