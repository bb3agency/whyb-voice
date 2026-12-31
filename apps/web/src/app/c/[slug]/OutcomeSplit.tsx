"use client";

import type { UseQueryResult } from "@tanstack/react-query";
import { PieChart } from "lucide-react";

import { BarChart } from "@/components/arc/bar-chart";
import { formatCount } from "@/components/ui";
import type { CallResults } from "@/lib/api/analytics";
import { OUTCOME_ORDER, endingLabel } from "@/lib/callReview";
import { callResult, type ResultFamily } from "@/lib/resultTone";
import { say } from "@/lib/words/say";

import { ResultsRow } from "./ResultsRow";

const TITLE = () => say("How calls ended");

/** Full class names, so the build keeps them. */
const FILL: Record<ResultFamily, string> = {
  won: "bg-(--result-won)",
  interested: "bg-(--result-interested)",
  callback: "bg-(--result-callback)",
  lost: "bg-(--result-lost)",
  other: "bg-(--result-other)",
};

/**
 * The result colour of a call that ended with this key (`lib/resultTone`), as its chip has in
 * "Latest calls". A key that is not an outcome tag is a call status (`COALESCE(outcome_tag, status)`).
 */
export function outcomeFill(key: string): string {
  const tag = OUTCOME_ORDER.find((known) => known === key);
  const call: Parameters<typeof callResult>[0] = tag
    ? { status: "completed", outcome_tag: tag, summary_state: "ready" }
    : { status: key, outcome_tag: null, summary_state: "ready" };
  return FILL[callResult(call).family];
}

/**
 * HOW CALLS ENDED on the dates chosen — the dashboard's split (founder, REDESIGN-2: one
 * calls-per-day chart and one outcome split). A ranked horizontal bar list, longest first,
 * each bar with its count at the tip, so it reads without a legend. The keys are the
 * server's tags (`call_back_booked`, `missed` …), named as the call log names them.
 *
 * A row until opened, which says how many people we spoke to and how many calls were missed: the
 * server's own two counts of the same days, not a sum of the bars.
 */
export function OutcomeSplit({ results, dates }: { results: UseQueryResult<CallResults>; dates: string }) {
  return (
    <ResultsRow
      id="how-calls-ended"
      title={TITLE()}
      tone="people"
      icon={PieChart}
      results={results}
      row={({ calls, spoke, missed, outcome_split }) => {
        const rows = Object.entries(outcome_split)
          .filter(([, count]) => count > 0)
          .sort((a, b) => b[1] - a[1]);
        const none = calls === 0 ? say("No calls on these dates") : say("None yet");
        return {
          value: spoke + missed > 0 ? say("{spoke} spoke, {missed} missed", { spoke: formatCount(spoke), missed: formatCount(missed) }) : none,
          inside: (
            <BarChart
              title={TITLE()}
              hideTitle
              description={dates}
              orientation="horizontal"
              showValues
              labelColumn={say("Outcome")}
              categories={rows.map(([outcome]) => endingLabel(outcome))}
              categoryFills={rows.map(([outcome]) => outcomeFill(outcome))}
              series={[
                { label: say("Calls"), values: rows.map(([, count]) => count), display: rows.map(([, count]) => formatCount(count)) },
              ]}
              empty={none}
            />
          ),
        };
      }}
    />
  );
}
