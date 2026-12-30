"use client";

import { BarChart } from "@/components/arc/bar-chart";
import { formatCount } from "@/components/ui";
import type { Dashboard } from "@/lib/api/client";
import { RESULT_FILL } from "@/lib/resultTone";
import { say } from "@/lib/words/say";

import { HOME } from "./_ui/copy";
import { formatDayShort } from "@/lib/istTime";

/**
 * Calls each day for the last 7 days, stacked by how they ended, from `daily_7d`.
 *
 * The four classes PARTITION `calls.status` — the API guarantees
 * `completed + no_answer + failed + in_flight === total` on every bucket — so a column's
 * stack adds up to that day's calls. A day with no calls stays in the list: the API
 * zero-fills it because a quiet day is a fact about that day.
 *
 * Today's count stands beside the title, because it is the one a person opens the page for.
 */
const DAY_CLASSES = [
  { key: "completed", get label() { return say("Completed"); }, color: RESULT_FILL.won },
  { key: "no_answer", get label() { return say("No answer"); }, color: RESULT_FILL.lost },
  // The same family as a call nobody answered, a shade down so the two can be told apart.
  { key: "failed", get label() { return say("Failed"); }, color: "var(--danger)" },
  { key: "in_flight", get label() { return say("Still running"); }, color: RESULT_FILL.other },
] as const;

export function DailyCalls({ days, today }: { days: Dashboard["daily_7d"]; today: number }) {
  // A class with no calls all week adds a legend entry that names nothing on the plot.
  const shown = DAY_CLASSES.filter((cls) => days.some((day) => day[cls.key] > 0));
  return (
    <BarChart
      title={say("Calls each day")}
      heading={2}
      compact
      // A week with none says so once, in the chart's place.
      description={shown.length === 0 ? undefined : today > 0 ? say("{today} today", { today: formatCount(today) }) : HOME.noCallsToday}
      info={say("The last 7 days, in India time.")}
      labelColumn={say("Day")}
      // `ist_date` is already an IST calendar day; it is read, never re-parsed as an instant.
      categories={days.map((day) => formatDayShort(day.ist_date))}
      series={shown.map((cls) => ({ label: cls.label, color: cls.color, values: days.map((day) => day[cls.key]) }))}
      stacked
      height={210}
      maxBarWidth={80}
      empty={say("No calls in the last 7 days.")}
    />
  );
}
