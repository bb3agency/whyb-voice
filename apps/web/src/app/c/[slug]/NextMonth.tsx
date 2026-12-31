"use client";

import { formatMonth } from "@/components/arc/ist-dates";
import { Section } from "@/components/console/section";
import { formatCount, formatINR } from "@/components/ui";
import { useOwnWords } from "@/lib/api/ownWords";

import { metricLabel } from "./analyticsFigures";

export type Forecast = { month: string; from_days: number; calls: [number, number]; leads: [number, number]; spent_inr: [string, string] | null };

/** What the next month comes to if it goes on as the last ones did, as a span and never one figure. */
export function NextMonth({ forecast }: { forecast: Forecast | undefined }) {
  const people = metricLabel("leads", useOwnWords());
  if (!forecast) return null;
  const rows: [string, string][] = [
    ["Calls", `${formatCount(forecast.calls[0])} to ${formatCount(forecast.calls[1])}`],
    [people, `${formatCount(forecast.leads[0])} to ${formatCount(forecast.leads[1])}`],
    ...(forecast.spent_inr ? ([["Credit you will need", `${formatINR(forecast.spent_inr[0])} to ${formatINR(forecast.spent_inr[1])}`]] as [string, string][]) : []),
  ];
  return (
    <Section
      panel
      title={`${formatMonth(forecast.month).split(" ")[0]}, if it goes on like this`}
      info={<p>Worked out from your own calls of the last {forecast.from_days} days. Your test calls are not counted.</p>}
    >
      <dl className="divide-y divide-line">
        {rows.map(([name, value]) => (
          <div key={name} className="flex flex-wrap items-baseline justify-between gap-x-3 py-2.5 first:pt-0 last:pb-0">
            <dt className="text-body text-ink-muted">{name}</dt>
            <dd className="text-body font-semibold tabular-nums text-ink">{value}</dd>
          </div>
        ))}
      </dl>
    </Section>
  );
}
