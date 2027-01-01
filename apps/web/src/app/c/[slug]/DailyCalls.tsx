"use client";

import type { UseQueryResult } from "@tanstack/react-query";

import { BarChart } from "@/components/arc/bar-chart";
import { endOfMonth, formatDateRange, formatMonth } from "@/components/arc/ist-dates";
import { formatCount } from "@/components/ui";
import type { Summary, SummaryBucket, SummaryRow } from "@/lib/api/analytics";
import { formatDayOfAxis, formatDayShort } from "@/lib/istTime";
import { RESULT_FILL } from "@/lib/resultTone";
import { say } from "@/lib/words/say";

import { chartError } from "./ChartRetry";

/** Which stretch a column is stands in the chart's own name. */
const BY: Record<SummaryBucket, { title: () => string; column: () => string; whole: (row: SummaryRow) => string; short: (row: SummaryRow) => string }> = {
  day: { title: () => say("Calls each day"), column: () => say("Day"), whole: (row) => formatDayShort(row.from_date), short: (row) => formatDayOfAxis(row.from_date) },
  week: { title: () => say("Calls each week"), column: () => say("Week"), whole: (row) => formatDateRange(row.from_date, row.to_date), short: (row) => formatDayOfAxis(row.from_date) },
  month: { title: () => say("Calls each month"), column: () => say("Month"), whole: monthWords, short: (row) => formatMonth(row.from_date).slice(0, 3) },
};

function monthWords(row: SummaryRow): string {
  const whole = row.from_date.endsWith("-01") && row.to_date === endOfMonth(row.from_date);
  return whole ? formatMonth(row.from_date) : formatDateRange(row.from_date, row.to_date);
}

/**
 * Calls over the dates chosen, a column a day, a week or a month: picked up, not picked up, and
 * still running while there are any, because those are neither yet. A day with none stays in the
 * list. Today's count stands beside the title, because it is the one a person opens the page for.
 */
export function DailyCalls({ summary, bucket, dates, today }: { summary: UseQueryResult<Summary>; bucket: SummaryBucket; dates: string; today: number }) {
  const { title, column, whole, short } = BY[bucket];
  const rows = summary.data?.rows ?? [];
  return (
    <BarChart
      title={title()}
      heading={2}
      compact
      loading={!summary.data && !summary.error}
      error={summary.data ? undefined : chartError(summary.error, say("This did not load."), () => void summary.refetch())}
      description={today > 0 ? `${dates}, ${say("{today} today", { today: formatCount(today) })}` : dates}
      labelColumn={column()}
      categories={rows.map(whole)}
      shortCategories={rows.map(short)}
      series={[
        { label: say("Picked up"), color: RESULT_FILL.won, values: rows.map((row) => row.answered) },
        { label: say("Not picked up"), color: RESULT_FILL.lost, values: rows.map((row) => row.calls - row.answered - row.running) },
        ...(summary.data?.running ? [{ label: say("Still running"), color: RESULT_FILL.other, values: rows.map((row) => row.running) }] : []),
      ]}
      stacked
      height={210}
      maxBarWidth={80}
      empty={say("No calls on these dates")}
    />
  );
}
