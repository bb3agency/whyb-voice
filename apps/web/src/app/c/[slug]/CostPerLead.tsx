"use client";

import Link from "next/link";
import { IndianRupee } from "lucide-react";

import { ProblemNotice, Skeleton, formatCount, formatINR } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useMe } from "@/lib/api/hooks";
import { useCostPerResult, type CostWindow } from "@/lib/api/proof";
import { useAccountCapabilities, type BusinessCapabilities } from "@/lib/businessCapabilities";
import { say } from "@/lib/words/say";

import { FoldSection, NOT_LOADED } from "./campaigns/FoldSection";

const LEAD_LABEL = () => say("Cost per lead, 7 days");

/** One figure from the 7-day window: its label, value and the count line under it. */
interface Figure {
  label: string;
  value: string;
  count: string;
  /** After the value on one line: "per lead". */
  each: string;
  /** False when there was no such result, so `value` is words and `each` does not follow it. */
  priced: boolean;
}

/**
 * Which result the home screen prices. A business that sells nothing has no leads to buy
 * (its callers are users being helped), so it is priced by its own goal (`goal_labels`, the
 * outcomes the owner chose, as on Billing) or, with none chosen, by answered call. Every
 * other business, and one not yet judged, keeps cost per lead (D-944).
 */
export function costFigure(
  week: CostWindow,
  goalLabels: readonly string[],
  caps: Pick<BusinessCapabilities, "sells">,
): Figure {
  const count = (n: number, one: string, many: string) => `${formatCount(n)} ${n === 1 ? one : many}`;
  if (caps.sells === false && goalLabels.length > 0) {
    return {
      label: goalLabels.length === 1 ? say("Cost per {goalLabels}, 7 days", { goalLabels: goalLabels[0] }) : say("Cost per goal reached, 7 days"),
      value: week.per_goal_inr == null ? say("None yet") : formatINR(week.per_goal_inr),
      count: count(week.goals_reached, "call", "calls"),
      each: goalLabels.length === 1 ? say("per {goalLabels}", { goalLabels: goalLabels[0] }) : say("per goal reached"),
      priced: week.per_goal_inr != null,
    };
  }
  if (caps.sells === false) {
    return {
      label: say("Cost per answered call, 7 days"),
      value: week.per_answered_call_inr == null ? say("None yet") : formatINR(week.per_answered_call_inr),
      count: count(week.answered_calls, say("answered call"), say("answered calls")),
      each: say("per answered call"),
      priced: week.per_answered_call_inr != null,
    };
  }
  return {
    label: LEAD_LABEL(),
    value: week.per_lead_inr == null ? say("No leads yet") : formatINR(week.per_lead_inr),
    count: count(week.leads, "lead", "leads"),
    each: say("per lead"),
    priced: week.per_lead_inr != null,
  };
}

/** The row's name is short and the same for every business; what is priced is named inside it. */
const ROW = { id: "cost-per-result", get title() { return say("Cost per result"); }, tone: "settings", icon: IndianRupee } as const;

/**
 * Rupees per result over the last 7 days (D-944), as one of the home screen's rows. A
 * lead is a person who showed interest, not everyone called (`crm/lead_definition` on the
 * server). Owner-only like every spend figure: a session without `billing:read` renders
 * nothing and never sends the read. The full card (7 or 30 days, per call and per goal
 * reached) is on the Billing screen the link opens.
 */
export function CostPerLead({ session, href }: { session: Session; href: string }) {
  const me = useMe(session);
  const allowed = me.data?.permissions.includes("billing:read") === true;
  const cost = useCostPerResult(session, { enabled: allowed });
  const caps = useAccountCapabilities();
  if (!allowed) return null;
  // Only with nothing to show: a failed refresh keeps the figure it had, under the notice.
  if (cost.error && !cost.data) {
    return (
      <FoldSection {...ROW} value={NOT_LOADED()}>
        <ProblemNotice what={say("What each result cost did not load.")} error={cost.error} onRetry={() => void cost.refetch()} />
      </FoldSection>
    );
  }
  if (!cost.data) {
    return (
      <FoldSection {...ROW}>
        <Skeleton rows={2} label={say("Working out what each result cost")} />
      </FoldSection>
    );
  }
  // An answer without the 7-day window has nothing to show here; a skeleton would spin forever.
  const week = cost.data.windows.find((w) => w.days === 7);
  if (!week) return null;
  const figure = costFigure(week, cost.data.goal_labels, caps);
  const said = figure.priced ? `${figure.value} ${figure.each}` : figure.value;
  return (
    // The notice is inside, so the folded row says there is one.
    <FoldSection {...ROW} value={cost.error ? `Did not refresh. ${said}` : said}>
      {cost.error ? (
        <div className="mb-3">
          <ProblemNotice what={say("What each result cost did not refresh.")} error={cost.error} onRetry={() => void cost.refetch()} />
        </div>
      ) : null}
      <p className="text-body text-ink-muted">{figure.label}</p>
      <p className="text-title tabular-nums text-ink">{figure.value}</p>
      <Link
        href={href}
        className="text-meta text-ink-muted underline decoration-ink/30 underline-offset-2 hover:text-ink touch:inline-flex touch:min-h-11 touch:items-center"
      >
        {say("{count} for {spent}", { count: figure.count, spent: formatINR(week.spent_inr) })}
      </Link>
    </FoldSection>
  );
}
