"use client";

import { formatMonth } from "@/components/arc/ist-dates";
import { Section } from "@/components/console/section";
import { formatCount, formatINR } from "@/components/ui";
import type { Forecast } from "@/lib/api/analytics";
import { useOwnWords } from "@/lib/api/ownWords";
import { say } from "@/lib/words/say";

import { metricLabel } from "./analyticsFigures";

/**
 * What the next month comes to if it goes on as the last whole weeks did (`/v1/analytics/forecast`),
 * as a span and never one figure. A line the server would not stand behind is left out, and without
 * the calls there is no box: too new an account, or weeks too uneven to plan by.
 */
export function NextMonth({ forecast }: { forecast: Forecast | undefined }) {
  const people = metricLabel("leads", useOwnWords());
  if (!forecast?.calls) return null;
  const span = <T extends number | string>({ low, high }: { low: T; high: T }, shown: (value: T) => string) =>
    low === high ? shown(low) : say("{low} to {high}", { low: shown(low), high: shown(high) });
  const { calls, leads, spent_inr: spent } = forecast;
  const rows: [string, string][] = [
    [say("Calls"), span(calls, formatCount)],
    ...(leads ? ([[people, span(leads, formatCount)]] as [string, string][]) : []),
    ...(spent ? ([[say("Credit you will need"), span(spent, formatINR)]] as [string, string][]) : []),
  ];
  return (
    <Section
      panel
      title={say("{month}, if it goes on like this", { month: formatMonth(forecast.month).split(" ")[0] })}
      info={
        <>
          <p>{say("Worked out from your own calls of the last {weeks} whole weeks. Your test calls are not counted.", { weeks: forecast.weeks })}</p>
          <p>{say("If the coming weeks are like these, about {sure} months in 100 end between the two figures. If your calls keep growing or falling, it will be more or less.", { sure: forecast.sure_pct })}</p>
          {spent ? <p>{say("Credit is everything taken from it: calls, number rent and AI help.")}</p> : null}
        </>
      }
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
