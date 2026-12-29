"use client";

import Link from "next/link";

import { ProblemNotice, Skeleton, formatCount, formatDecimal, formatINR } from "@/components/ui";
import { FlashValue } from "@/components/console/valueFlash";
import { isPrepaid } from "@/lib/api/billing";
import type { UsagePanel, useUsage } from "@/lib/api/hooks";
import { say } from "@/lib/words/say";

import { MoneyRowPending } from "./moneyRow";
import { HOME } from "./_ui/copy";

/**
 * What this month has cost so far — `month_charges_inr`, the SERVER's total of retainer,
 * extra minutes and any model upgrade (D-455). It is the same field the usage screen
 * prints as "Total so far" and the invoice books, so the three cannot disagree; nothing
 * here adds rupees. Loading is a skeleton and a failed read a refusal, never a "—" that
 * reads like "nothing spent".
 */
export function SpendThisMonth({
  usage,
  href,
}: {
  usage: ReturnType<typeof useUsage>;
  href: string;
}) {
  if (usage.isLoading) {
    return (
      <MoneyRowPending label={say("Spend this month")}>
        <Skeleton rows={2} />
      </MoneyRowPending>
    );
  }
  if (!usage.data) {
    return (
      <MoneyRowPending label={say("Spend this month")}>
        <ProblemNotice
          what={say("Your spend did not load.")}
          error={usage.error ?? new Error(HOME.offline)}
          onRetry={() => void usage.refetch()}
        />
      </MoneyRowPending>
    );
  }
  const metric = (
    <div>
      <p className="flex flex-wrap items-baseline justify-between gap-x-3 text-body">
        {/* On credit this is the calls alone: a number's rent leaves the same credit and is not in it,
            so "spend" beside the credit left would not add up. */}
        <span className="text-ink-muted">{isPrepaid(usage.data.plan_tier) ? say("Spent on calls this month") : say("Spend this month")}</span>
        <span className="font-semibold tabular-nums text-ink">
          <FlashValue value={usage.data.month_charges_inr}>{formatINR(usage.data.month_charges_inr)}</FlashValue>
        </span>
      </p>
      <p className="text-meta text-ink-muted">
        <Link href={href} className="underline decoration-ink/30 underline-offset-2 hover:text-ink touch:-my-3 touch:inline-flex touch:min-h-11 touch:items-center">
          {minutesHint(usage.data)}
        </Link>
      </p>
    </div>
  );
  // A re-read that failed after the figure arrived keeps it, under the notice.
  return usage.error ? (
    <div>
      {metric}
      <ProblemNotice what={say("Your spend did not refresh.")} error={usage.error} onRetry={() => void usage.refetch()} />
    </div>
  ) : (
    metric
  );
}

/**
 * The line under the figure. During a trial the figure is ₹0.00 because the period is on
 * us, so the line says that and what the calling was worth at the client's own rate
 * (`trial_absorbed_inr`, never our cost). "of 0 included" is dropped for a plan that
 * includes no minutes, where it reads as a limit already used up.
 */
function minutesHint(usage: UsagePanel): string {
  // Before the first call "0 min free in trial" would read as no free minutes left.
  if (usage.trial.active && Number(usage.minutes_used) > 0) {
    return say("{minutesUsed} min free in trial (worth {trialAbsorbed})", { minutesUsed: formatDecimal(usage.minutes_used), trialAbsorbed: formatINR(usage.trial_absorbed_inr) });
  }
  if (usage.included_minutes === 0) return say("{minutesUsed} min used", { minutesUsed: formatDecimal(usage.minutes_used) });
  return say("{minutesUsed} min used of {includedMinutes} included", { minutesUsed: formatDecimal(usage.minutes_used), includedMinutes: formatCount(usage.included_minutes) });
}
