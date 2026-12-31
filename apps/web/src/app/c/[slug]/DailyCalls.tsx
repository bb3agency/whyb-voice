"use client";

import { BarChart } from "@/components/arc/bar-chart";
import { formatDateRange } from "@/components/arc/ist-dates";
import type { DateRange } from "@/components/arc/calendar";
import { formatCount } from "@/components/ui";
import type { TimelineDay } from "@/lib/api/analytics";
import { formatDayShort } from "@/lib/istTime";
import { RESULT_FILL } from "@/lib/resultTone";
import { say } from "@/lib/words/say";

/** Calls each day of the dates chosen: picked up, and not. A day with none stays in the list. */
export function DailyCalls({ days, range, today, loading }: { days: TimelineDay[]; range: DateRange; today: number; loading: boolean }) {
  return (
    <BarChart
      title={say("Calls each day")}
      heading={2}
      compact
      loading={loading}
      description={`${formatDateRange(range.start, range.end)}${today > 0 ? `, ${say("{today} today", { today: formatCount(today) })}` : ""}`}
      labelColumn={say("Day")}
      categories={days.map((day) => formatDayShort(day.ist_date))}
      series={[
        { label: "Picked up", color: RESULT_FILL.won, values: days.map((day) => day.answered) },
        { label: "Not picked up", color: RESULT_FILL.lost, values: days.map((day) => day.calls - day.answered) },
      ]}
      stacked
      height={210}
      maxBarWidth={80}
      empty="No calls on these dates."
    />
  );
}
