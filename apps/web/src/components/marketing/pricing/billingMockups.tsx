import { ChevronDown, Gauge } from "lucide-react";
import type { ReactNode } from "react";

import { Panel } from "@/components/marketing/home/mockups/kit";

/**
 * The client billing console (`app/c/[slug]/billing/**`), re-drawn for `/pricing`.
 *
 * Labels are the console's own: "Credit is running low" (`WalletHero.tsx`) and the
 * spending limit's own sentence (`SpendLimit.tsx`).
 *
 * NO RUPEE FIGURE IS DRAWN, and that is a rule of this page rather than a style. Every ₹
 * figure on `/pricing` must be one the rate card sent (`marketingPages.test.tsx`, "invents
 * no figure"), so a sample balance would be an invented price however it was captioned.
 * Amounts are masked the way the sample phone numbers are; minutes are the illustrative data.
 */

/** A rupee amount the illustration does not state. Same idea as `MaskedPhone`. */
function MaskedAmount() {
  return (
    <span className="whitespace-nowrap tabular-nums tracking-wider text-ink-faint dark:text-brand-bright">
      ₹ ••,•••
    </span>
  );
}

/** A value of a sentence, which the console opens to change. */
function Value({ children }: { children: ReactNode }) {
  return (
    <span className="mx-0.5 inline-flex items-center gap-1 rounded-md bg-brand-soft px-2 py-0.5 font-semibold whitespace-nowrap text-brand-strong dark:text-brand-bright">
      {children}
      <ChevronDown aria-hidden className="h-3 w-3 shrink-0 opacity-70" strokeWidth={3} />
    </span>
  );
}

/** The client's own limit as the sentence that sets it, over how much of it is used. */
export function SpendingLimitMock() {
  return (
    <Panel className="mk-rise mk-s2 p-3 sm:p-5">
      <span className="block text-[13px] font-semibold text-ink">Spending limit</span>
      <span className="mt-3 flex items-center gap-3 text-[13px] text-ink">
        <span
          aria-hidden
          data-place="sunrise"
          className="flex size-9 shrink-0 items-center justify-center rounded-[0.6875rem] bg-(--place-tint) text-(--place)"
        >
          <Gauge className="size-4.5" />
        </span>
        <span className="min-w-0 leading-7">
          Pause outgoing calls after <Value>3,000 minutes</Value> or{" "}
          <Value>
            <MaskedAmount />
          </Value>{" "}
          in a month
          <span className="block leading-snug text-ink-muted">Incoming calls still work.</span>
        </span>
      </span>
      <span className="mt-4 block border-t border-line pt-4 text-[13px] font-semibold tabular-nums text-ink">
        1,284 of 3,000 minutes used
        <span aria-hidden className="mt-2 block h-2 overflow-hidden rounded-full bg-ink/[0.08]">
          <span className="block h-full w-[43%] rounded-full bg-brand" />
        </span>
      </span>
    </Panel>
  );
}

/** The notice over the page on the morning the balance crosses the warning line. */
export function LowCreditNoticeMock() {
  return (
    <span className="mk-rise mk-s3 block rounded-xl border border-line bg-surface p-3 text-[13px] text-ink">
      <span className="flex items-center gap-2 font-semibold">
        <span aria-hidden className="h-2 w-2 shrink-0 rounded-full bg-chart-warn" />
        Credit is running low
      </span>
      <span className="mt-1 block pl-4 text-ink-muted">We email the account owner at this point too.</span>
    </span>
  );
}
