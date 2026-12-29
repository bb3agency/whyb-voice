"use client";

import Link from "next/link";
import { useState } from "react";
import { Target } from "lucide-react";

import { Metric, MetricRow } from "@/components/console/metric";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { ProblemNotice, Skeleton, formatCount, formatINR, hasNonZeroDigit } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useCostPerResult, type CostWindow } from "@/lib/api/proof";
import { useStageLabel } from "@/lib/api/leadStages";
import { useOwnWords } from "@/lib/api/ownWords";
import { capitalised, leadWords, type LeadWords } from "@/lib/ownWords";

import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";
import { RowValue } from "@/components/console/rowValue";
import { say } from "@/lib/words/say";

/**
 * WHAT EACH RESULT COST (D-944): rupees per answered call, per lead and per goal reached,
 * over the last 7 or 30 IST days. A lead is a person who showed interest, not everyone
 * called, as an ad platform counts cost per lead. The goal is named by the owner's own call
 * outcomes (`goal_labels`); this screen never names it for them, and with none set it
 * links to where they are chosen. The server divides and rounds; a figure with nothing to
 * divide by says so instead of showing ₹0. Owner-only like every spend figure.
 */
export function CostPerResult({
  session,
  allowed,
  goalsHref,
}: {
  session: Session;
  allowed: boolean | null;
  /** The screen where the owner chooses which call results count as the goal. */
  goalsHref: string;
}) {
  const stageLabel = useStageLabel();
  const words = leadWords(useOwnWords());
  const [days, setDays] = useState<7 | 30>(30);
  const cost = useCostPerResult(session, { enabled: allowed === true });
  if (allowed !== true) return null;

  const window = cost.data?.windows.find((w) => w.days === days);
  const labels = cost.data?.goal_labels ?? [];
  return (
    <FoldSection
      id="cost-per-result"
      title={say("Cost per result")}
      tone="test"
      icon={Target}
      value={<RowValue>{window ? inOneLine(window, labels, words) : cost.error ? NOT_LOADED() : null}</RowValue>}
      hint={cost.data ? say("Calls billed in {billingStepSeconds}-second steps.", { billingStepSeconds: cost.data.billing_step_seconds }) : undefined}
      info={
        <>
          <p>{say("All credit used in these days (calls, number rental, AI help), divided by results.")}</p>
          <p>
            {say("{Lead}: a person who reached {stageLabel}, {stageLabel2} or {stageLabel3}, counted once. Everyone else your agent spoke to is not counted.", { Lead: capitalised(words.lead), stageLabel: stageLabel("interested"), stageLabel2: stageLabel("hot"), stageLabel3: stageLabel("won") })}
          </p>
          {labels.length > 0 && <p>{goalSentence(labels)}</p>}
        </>
      }
    >
      <div className="mb-4 flex">
        <SegmentedControl
          label={say("Period")}
          value={String(days)}
          onValueChange={(next) => setDays(next === "7" ? 7 : 30)}
          options={[
            { value: "7", label: say("7 days") },
            { value: "30", label: say("30 days") },
          ]}
        />
      </div>
      {cost.error ? (
        <ProblemNotice what={say("What each result cost did not load.")} error={cost.error} onRetry={() => void cost.refetch()} />
      ) : !window ? (
        <Skeleton rows={2} label={say("Working out what each result cost")} />
      ) : (
        <CostFigures window={window} labels={labels} words={words} goalsHref={goalsHref} />
      )}
    </FoldSection>
  );
}

/** The figures below in the folded row's few words: only those with something to divide by. */
function inOneLine(window: CostWindow, labels: readonly string[], words: LeadWords): string {
  if (!hasNonZeroDigit(window.spent_inr)) return NOTHING_CHARGED.hint;
  const figures = [
    window.per_answered_call_inr != null ? say("{cost} an answered call", { cost: formatINR(window.per_answered_call_inr) }) : null,
    window.per_lead_inr != null ? say("{cost} per {goal}", { cost: formatINR(window.per_lead_inr), goal: words.lead }) : null,
    labels.length > 0 && window.per_goal_inr != null
      ? labels.length === 1
        ? say("{cost} per {goal}", { cost: formatINR(window.per_goal_inr), goal: midSentence(labels[0]!) })
        : say("{cost} a goal reached", { cost: formatINR(window.per_goal_inr) })
      : null,
  ].filter((figure) => figure !== null);
  return figures.length > 0 ? figures.join(", ") : say("{spent} spent, no results yet", { spent: formatINR(window.spent_inr) });
}

function goalSentence(labels: readonly string[]): string {
  return say("A goal is a call that ended as {join}.", { join: labels.map((l) => `"${l}"`).join(say(" or ")) });
}

/** Said in place of a per-result rupee figure when nothing was charged: "₹0 per lead" read
 *  as "leads are free" (e2e audit OB-14). */
export const NOTHING_CHARGED = { value: "—", get hint() { return say("No charges in this period"); } } as const;

function each(value: string | null | undefined, count: number, one: string, many: string, charged: boolean, none = say("No {many} in this period", { many })) {
  if (value == null) return { value: say("None yet"), hint: none };
  if (!charged) return NOTHING_CHARGED;
  return { value: formatINR(value), hint: `${formatCount(count)} ${count === 1 ? one : many}` };
}

function CostFigures({
  window,
  labels,
  words,
  goalsHref,
}: {
  window: CostWindow;
  labels: readonly string[];
  words: LeadWords;
  goalsHref: string;
}) {
  const charged = hasNonZeroDigit(window.spent_inr);
  const call = each(window.per_answered_call_inr, window.answered_calls, say("answered call"), say("answered calls"), charged);
  const lead = each(window.per_lead_inr, window.leads, words.lead, words.leads, charged);
  return (
    <MetricRow className="gap-y-4">
      <Metric label={say("Spent")} value={formatINR(window.spent_inr)} hint={say("Last {days} days", { days: window.days })} />
      <Metric label={say("Per answered call")} value={call.value} hint={call.hint} />
      <Metric label={say("Per {goal}", { goal: words.lead })} value={lead.value} hint={lead.hint} />
      {labels.length === 0 ? (
        <Metric
          label={say("Per goal reached")}
          value={say("No goal set")}
          hint={
            <Link
              href={goalsHref}
              className="underline decoration-ink/30 underline-offset-2 hover:text-ink touch:inline-flex touch:min-h-11 touch:items-center"
            >
              {say("Choose your goal")}
            </Link>
          }
        />
      ) : (
        <GoalFigure window={window} labels={labels} />
      )}
    </MetricRow>
  );
}

/** "Visit booked" inside a sentence: "visit booked". A word in capitals (an "EMI") stays as it is. */
function midSentence(label: string): string {
  return /^\p{Lu}\p{Ll}/u.test(label) ? label.charAt(0).toLowerCase() + label.slice(1) : label;
}

function GoalFigure({ window, labels }: { window: CostWindow; labels: readonly string[] }) {
  const goal = each(window.per_goal_inr, window.goals_reached, "call", "calls", hasNonZeroDigit(window.spent_inr), say("None in this period"));
  const label = labels.length === 1 ? say("Per {labels}", { labels: midSentence(labels[0]!) }) : say("Per goal reached");
  return <Metric label={label} value={goal.value} hint={goal.hint} />;
}
