"use client";

import type { ReactNode } from "react";

import { BarChart } from "@/components/arc/bar-chart";
import type { RidgeSeries } from "@/components/arc/ridgeline";
import { formatCount, formatDuration } from "@/components/ui";
import { hourWords } from "@/lib/clock";
import type { Durations, Heatmap } from "@/lib/api/analytics";
import type { Performance } from "@/lib/api/performance";
import { endingLabel } from "@/lib/callReview";

import { outcomeFill } from "../OutcomeSplit";

import { PERFORMANCE_COPY as COPY } from "./copy";

/**
 * How the report's server figures become chart props. One subject: how the numbers are
 * DRAWN, kept out of the screen that decides which period to ask for.
 */

/** What each row's figures mean, behind its ⓘ. */
export const funnelNote = (leadsLabel: string) =>
  "Answered means someone picked up, even if they hung up early. Voicemail and missed calls do not count. " +
  "Showed interest counts people reached in these dates who have now shown it, once each. " +
  `${leadsLabel} above counts people who first showed interest in these dates, so the two can differ.`;
export const OUTCOMES_NOTE =
  "The tag your agent recorded, or how the call ended when it recorded none.";
export const HEATMAP_NOTE =
  "Each square counts what started in that hour on that day of the week, Indian Standard Time.";
export const DURATIONS_NOTE =
  "Completed calls only. Typical length is the middle call, marked by the tick: half were " +
  "shorter, half longer. Most calls under: 9 in 10 calls were shorter than this. The " +
  "right-hand edge holds every call that ran longer.";
/** The ridgeline's headings for the median and the 90th percentile, as `DURATIONS_NOTE` defines them. */
export const TYPICAL_LENGTH = "Typical length";
export const MOST_CALLS_UNDER = "Most calls under";

/** Said, rather than left for the reader to notice numbers moving under them. */
export function Updating({ busy }: { busy: boolean }) {
  if (!busy) return null;
  return (
    <span role="status" className="text-meta text-ink-faint">
      Updating…
    </span>
  );
}

type PanelRead = {
  /** The dates the bars cover, in words. */
  period: string;
  /** Why they did not load; null while they are waited for or shown. */
  error: ReactNode;
};

/** Calls → answered → interested, each a bar against the top of the funnel. */
export function Funnel({ title, funnel, period, error }: PanelRead & { title: string; funnel: Performance["funnel"] | undefined }) {
  const stages = funnel
    ? [
        { label: "Calls", count: funnel.calls },
        { label: "Answered", count: funnel.connected },
        { label: "Showed interest", count: funnel.qualified },
      ]
    : [];
  return (
    <BarChart
      title={title}
      hideTitle
      description={period}
      loading={!funnel && !error}
      error={error}
      orientation="horizontal"
      showValues
      labelColumn="Stage"
      categories={stages.map((stage) => stage.label)}
      series={[
        {
          label: "Count",
          values: stages.map((stage) => stage.count),
          display: stages.map((stage) => formatCount(stage.count)),
        },
      ]}
      empty={COPY.funnelEmpty}
    />
  );
}

/** Outcome → count, busiest first. */
function outcomeRows(outcomes: Record<string, number> | undefined): [string, number][] {
  return Object.entries(outcomes ?? {})
    .filter(([, count]) => count > 0)
    .sort(([, a], [, b]) => b - a);
}

/** The most frequent endings, for the folded row: "Answered 250, Missed 107". */
export function outcomeWords(outcomes: Record<string, number>): string {
  const rows = outcomeRows(outcomes);
  if (rows.length === 0) return COPY.outcomesEmpty;
  return rows.slice(0, 3).map(([outcome, count]) => `${endingLabel(outcome)} ${formatCount(count)}`).join(", ");
}

const DAYS = ["Mondays", "Tuesdays", "Wednesdays", "Thursdays", "Fridays", "Saturdays", "Sundays"];

/**
 * The busiest day of the week and the busiest hour, each over the whole period: "Mondays, 11am". One
 * that is level with another is left out, so the row never picks between two by their order.
 */
export function busiestWords(cells: Heatmap["cells"]): string | null {
  const top = (key: "weekday" | "hour"): number | null => {
    const sums = new Map<number, number>();
    for (const cell of cells) sums.set(cell[key], (sums.get(cell[key]) ?? 0) + cell.count);
    const [first, second] = [...sums].sort(([, a], [, b]) => b - a);
    return first && first[1] > 0 && first[1] !== second?.[1] ? first[0] : null;
  };
  const [day, hour] = [top("weekday"), top("hour")];
  // The server numbers weekdays 1 (Monday) to 7.
  if (day !== null && hour !== null) return `${DAYS[day - 1]}, ${hourWords(hour)}`;
  if (day !== null) return `Busiest on ${DAYS[day - 1]}`;
  return hour === null ? null : `Busiest at ${hourWords(hour)}`;
}

/** Whose calls run longest, by the typical call: "Asha longest, usually 2:45". */
export function longestWords(rows: readonly RidgeSeries[]): string | null {
  const timed = rows.flatMap((row) => (row.median != null && (row.count ?? 0) > 0 ? [{ label: row.label, median: row.median }] : []));
  const [first, second] = timed.sort((a, b) => b.median - a.median);
  if (!first) return null;
  const usual = formatDuration(Math.round(first.median));
  return !second || second.median === first.median ? `Usually ${usual}` : `${first.label} longest, usually ${usual}`;
}

export function Outcomes({ outcomes, period, error }: PanelRead & { outcomes: Record<string, number> | undefined }) {
  const rows = outcomeRows(outcomes);
  return (
    <BarChart
      title={COPY.outcomesTitle}
      hideTitle
      description={period}
      loading={!outcomes && !error}
      error={error}
      orientation="horizontal"
      showValues
      labelColumn="Outcome"
      categories={rows.map(([outcome]) => endingLabel(outcome))}
      categoryFills={rows.map(([outcome]) => outcomeFill(outcome))}
      series={[
        {
          label: "Calls",
          values: rows.map(([, count]) => count),
          display: rows.map(([, count]) => formatCount(count)),
        },
      ]}
      empty={COPY.outcomesEmpty}
    />
  );
}

/**
 * The most calls a row is redrawn from. The server sends counts per bin; the ridgeline
 * smooths a sample, and a year of calls expanded one value per call would make the
 * smoothing cost scale with the account's size. Above this the bins are scaled down in
 * proportion (a non-empty bin keeps at least one point), which keeps the shape, while the
 * median, 90th percentile and count shown are always the server's exact figures.
 */
const DRAWN_PER_ROW = 1500;

/** The durations read as ridgeline rows: one point per call at its bin's middle. */
export function durationRows(data: Durations, colourOf: (agentId: string) => string | undefined): RidgeSeries[] {
  const half = data.bin_s / 2;
  return data.groups.map((group) => {
    const scale = group.calls > DRAWN_PER_ROW ? DRAWN_PER_ROW / group.calls : 1;
    const values: number[] = [];
    group.counts.forEach((count, i) => {
      const drawn = count === 0 ? 0 : Math.max(1, Math.round(count * scale));
      const at = (data.bin_edges_s[i] ?? i * data.bin_s) + half;
      for (let k = 0; k < drawn; k += 1) values.push(at);
    });
    // An outcome arrives as its key; the words are the call log's.
    const label = data.group_by === "outcome" ? endingLabel(group.key) : group.label;
    const color = data.group_by === "agent" ? colourOf(group.key) : undefined;
    return { label, values, median: group.median_s, p90: group.p90_s, count: group.calls, color };
  });
}

/** Where the shared axis ends: the top of the last, open-ended bin. */
export function durationAxisEnd(data: Durations): number {
  const last = data.bin_edges_s[data.bin_edges_s.length - 1] ?? 0;
  return last + data.bin_s;
}
