import type { StatItem } from "@/components/arc/stats-band";
import type { MetricDelta } from "@/components/console/metric";
import { formatDateShort } from "@/components/arc/ist-dates";
import { formatCount, formatDecimal, formatDuration, formatINR, formatPercent } from "@/components/ui";
import type { Stats, StatsMetric } from "@/lib/api/analytics";
import { leadWords, type BusinessCapabilities } from "@/lib/businessCapabilities";
import { say, sayCount } from "@/lib/words/say";

type MetricKey = StatsMetric["key"];

const LABELS: Record<MetricKey, string> = {
  get calls() { return say("Calls"); },
  get answered() { return say("Answered"); },
  get answer_rate_pct() { return say("Answer rate"); },
  get leads() { return say("New leads"); },
  get hot_leads() { return say("Reached a goal"); },
  get avg_duration_s() { return say("Average call length"); },
  get talk_minutes() { return say("Talk time"); },
  get interested_rate_pct() { return say("Interested rate"); },
  get spent_inr() { return say("Spent"); },
};

/**
 * The labels a business's own words change: "New leads" only for a business judged to sell,
 * else its interested callers (`leadWords`, the twin of `tenancy/caller_words`).
 */
export function businessLabels(caps: BusinessCapabilities): Partial<Record<MetricKey, string>> {
  if (caps.sells === true) return {};
  const words = leadWords(caps).leads;
  return { leads: words.charAt(0).toUpperCase() + words.slice(1) };
}

/**
 * A figure's label as the stats band shows it, for every other reader of the same figure
 * (Pip's view of the screen), so nobody is told "hot leads" where the band says "Reached a goal".
 */
export function metricLabel(key: MetricKey, caps?: BusinessCapabilities): string {
  return (caps ? businessLabels(caps)[key] : undefined) ?? LABELS[key];
}

/** Hints that say what a figure counts, where the label alone could be misread. */
const HINTS: Partial<Record<MetricKey, string>> = {
  get answer_rate_pct() { return say("Calls someone picked up"); },
  get leads() { return say("People who showed interest"); },
  get hot_leads() { return say("People whose call ended on a goal you set"); },
  get avg_duration_s() { return say("Completed calls"); },
  get talk_minutes() { return say("Minutes spent talking on answered calls"); },
  get interested_rate_pct() { return say("Of the people who answered"); },
  get spent_inr() { return say("Taken from your credit"); },
};

/** "24 Oct" from an IST calendar day "2026-10-24", read and never re-parsed as an instant. */
export function istDayLabel(istDate: string): string {
  return formatDateShort(istDate).replace(/ \d{4}$/, "");
}

/** The server's decimal string as the figure a reader sees; "—" when nothing was measured. */
export function statValue(metric: StatsMetric): string {
  if (metric.value === null) return "—";
  switch (metric.key) {
    case "answer_rate_pct":
    case "interested_rate_pct":
      return formatPercent(metric.value);
    case "spent_inr":
      return formatINR(metric.value);
    case "avg_duration_s":
      return formatDuration(Math.round(Number(metric.value)));
    case "talk_minutes":
      return say("{value} min", { value: formatDecimal(metric.value) });
    default:
      return formatCount(Number(metric.value));
  }
}

/**
 * The change against the previous window. A rate moves in percentage points ("4.5 points"),
 * because "+10%" of a 40% answer rate reads as 50%; everything else moves by the server's
 * own `change_pct`. Colour follows `higher_is_better`, never the sign alone.
 */
export function statDelta(metric: StatsMetric): MetricDelta | undefined {
  if (metric.key === "answer_rate_pct" || metric.key === "interested_rate_pct") {
    if (metric.value === null || metric.previous === null) return undefined;
    const points = Math.round((Number(metric.value) - Number(metric.previous)) * 10) / 10;
    return delta(points, sayCount(Math.abs(points), "{points} point", "{points} points", { points: formatDecimal(Math.abs(points)) }), metric);
  }
  if (metric.change_pct === null) return undefined;
  const change = Number(metric.change_pct);
  return delta(change, formatPercent(metric.change_pct.replace(/^[-+]/, "")), metric);
}

function delta(change: number, magnitude: string, metric: StatsMetric): MetricDelta {
  const direction = change > 0 ? "up" : change < 0 ? "down" : "flat";
  return {
    text: direction === "flat" ? say("No change") : `${direction === "up" ? "+" : "−"}${magnitude}`,
    direction,
    // Spend is neither good nor bad news on its own (more calls cost more), so it is not
    // coloured; the server marks it `higher_is_better: false` only to say a rise is no win.
    good:
      direction === "flat" || metric.key === "spent_inr"
        ? undefined
        : (direction === "up") === metric.higher_is_better,
  };
}

/**
 * The stats band's items, in the order `keys` names them. The band's heading says once what the
 * changes are measured against; a figure with no previous reading says so in its hint, where
 * `before` names that stretch ("the 7 days before").
 */
export function statItems(
  stats: Stats,
  keys: MetricKey[],
  {
    before,
    trends = {},
    caps,
  }: { before: string; trends?: Partial<Record<MetricKey, number[]>>; caps?: BusinessCapabilities },
): StatItem[] {
  const labels = { ...LABELS, ...(caps ? businessLabels(caps) : {}) };
  const byKey = new Map(stats.metrics.map((metric) => [metric.key, metric]));
  return keys.flatMap((key) => {
    const metric = byKey.get(key);
    if (!metric) return [];
    const change = statDelta(metric);
    const nothingBefore = change === undefined && metric.value !== null && (metric.previous === null || Number(metric.previous) === 0);
    return [
      {
        label: labels[key],
        value: statValue(metric),
        flashValue: metric.value,
        delta: change,
        trend: trends[key],
        hint: nothingBefore ? say("None in {before}", { before }) : HINTS[key],
      },
    ];
  });
}
