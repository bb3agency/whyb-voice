"use client";

import { useState } from "react";

import { DonutChart } from "@/components/arc/donut-chart";
import { PeriodToggle, type Period } from "@/components/arc/period-toggle";
import { EmptySketch } from "@/components/console/emptySketch";
import { EmptyState } from "@/components/console/emptyState";
import { Section } from "@/components/console/section";
import { ProblemNotice, Skeleton, formatINR, hasNonZeroDigit } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { formatBillingMonth } from "@/lib/billingMonth";
import { useCreditUsage, type CreditUsagePeriod } from "@/lib/api/voiceTiers";
import { say, sayWith } from "@/lib/words/say";

/**
 * Where the credit went, this IST month or over the wallet's whole life
 * (`/v1/billing/credit-usage`, owner-only like every spend figure).
 *
 * **THERE ARE EXACTLY FOUR OUTGOING PARTS AND MESSAGING IS NOT ONE.** Calls, phone number
 * rental (D-665), extra AI help and corrections are what debit the wallet; nothing debits
 * it for a WhatsApp message or an SMS, so a "Messaging" part would be a category invented
 * to look complete. A zero part is left out; the total always shows, because "nothing
 * spent" is itself an answer.
 *
 * Credit that lapsed unused is not spend: it is its own "Credit expired" line beside the
 * credit added, never a part of the donut or of `spent_inr`. Money refunded to the client's card
 * or bank is a line of its own the same way.
 *
 * **NO ARITHMETIC ON MONEY HAPPENS HERE.** `spent_inr` is the server's sum of the four
 * parts; every figure a reader sees is its string through `formatINR`. `Number()` is used
 * only to size the arcs.
 */
const PARTS: { key: keyof CreditUsagePeriod; label: string }[] = [
  { key: "calls_inr", get label() { return say("Calls"); } },
  { key: "number_rental_inr", get label() { return say("Phone number rental"); } },
  { key: "ai_assist_inr", get label() { return say("Extra AI help"); } },
  { key: "adjustments_inr", get label() { return say("Corrections"); } },
];

/** The parts of this month in a few words, for the folded row. */
export function whereItWentSoFar(month: CreditUsagePeriod): string {
  const parts = PARTS.filter((part) => hasNonZeroDigit(String(month[part.key])));
  if (parts.length === 0) return say("Nothing spent this month");
  return parts
    .map((part, at) => {
      const name = at === 0 ? part.label : part.label.charAt(0).toLowerCase() + part.label.slice(1);
      return `${name} ${formatINR(String(month[part.key]))}`;
    })
    .join(", ");
}

export function WhereItWent({ session }: { session: Session }) {
  const usage = useCreditUsage(session);
  const [period, setPeriod] = useState<Period>("month");
  const data = usage.data;
  const figures = data ? (period === "month" ? data.this_month : data.all_time) : undefined;
  const scope = data && period === "month" ? say("in {month}", { month: formatBillingMonth(data.month) }) : say("since you started");

  return (
    <Section
      headingLevel={3}
      title={say("Where your credit went")}
      action={<PeriodToggle value={period} onChange={setPeriod} />}
    >
      {usage.error ? (
        <ProblemNotice what={say("Where your credit went did not load.")} error={usage.error} onRetry={() => void usage.refetch()} />
      ) : !figures ? (
        <Skeleton rows={4} label={say("Loading where your credit went")} />
      ) : !hasNonZeroDigit(figures.spent_inr) &&
        !hasNonZeroDigit(figures.added_inr) &&
        !hasNonZeroDigit(figures.expired_inr) &&
        !hasNonZeroDigit(figures.refunded_inr) &&
        !hasNonZeroDigit(figures.disputed_inr) ? (
        <EmptyState
          illustration={<EmptySketch kind="deliveries" />}
          message={period === "month" ? say("Nothing has moved on your credit this month.") : say("Nothing has moved on your credit yet.")}
          hint={say("What each part costs will show here.")}
        />
      ) : (
        <div className="space-y-4">
          <DonutChart
            title={say("Where your credit went {scope}", { scope })}
            hideTitle
            description={say("Spent {scope}", { scope })}
            labelColumn={say("Part")}
            // In a narrow column the list goes under the ring, or its words break letter by letter.
            className="sm:max-w-xl [&_ul]:basis-56"
            segments={PARTS.filter((part) => hasNonZeroDigit(String(figures[part.key]))).map((part) => {
              const value = String(figures[part.key]);
              return { label: part.label, value: Math.max(0, Number(value)), display: formatINR(value) };
            })}
            centerValue={formatINR(figures.spent_inr)}
            centerLabel={say("spent")}
            empty={say("Nothing spent {scope}.", { scope })}
          />
          {hasNonZeroDigit(figures.added_inr) ? (
            <p className="text-body text-ink-muted">
              {sayWith("Credit added {scope}: {part}", { scope: scope, part: <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{formatINR(figures.added_inr)}</span> })}
            </p>
          ) : null}
          {hasNonZeroDigit(figures.expired_inr) ? (
            <p className="text-body text-ink-muted">
              {sayWith("Credit expired {scope}: {part}", { scope: scope, part: <span className="whitespace-nowrap font-semibold tabular-nums text-ink">{formatINR(figures.expired_inr)}</span> })}
            </p>
          ) : null}
          {hasNonZeroDigit(figures.refunded_inr) ? (
            <p className="text-body text-ink-muted">
              {/* Below zero when a refund set aside earlier did not go through and came back. */}
              {figures.refunded_inr.startsWith("-")
                ? say("Refund put back in your credit {scope}:", { scope })
                : say("Refunded to you {scope}:", { scope })}{" "}
              <span className="whitespace-nowrap font-semibold tabular-nums text-ink">
                {formatINR(figures.refunded_inr.replace("-", ""))}
              </span>
            </p>
          ) : null}
          {hasNonZeroDigit(figures.disputed_inr) ? (
            <p className="text-body text-ink-muted">
              {/* Below zero when a dispute was settled in the client's favour and the credit came back. */}
              {figures.disputed_inr.startsWith("-")
                ? say("Back in your credit after a payment dispute {scope}:", { scope })
                : say("Held for a payment dispute {scope}:", { scope })}{" "}
              <span className="whitespace-nowrap font-semibold tabular-nums text-ink">
                {formatINR(figures.disputed_inr.replace("-", ""))}
              </span>
            </p>
          ) : null}
        </div>
      )}
    </Section>
  );
}
