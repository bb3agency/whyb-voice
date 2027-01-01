"use client";

import type { ReactNode } from "react";
import { Table2 } from "lucide-react";

import type { RidgeSeries } from "@/components/arc/ridgeline";
import { InfoTip } from "@/components/console/infoTip";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { formatCount } from "@/components/ui";
import { hourWords } from "@/lib/clock";
import type { Durations, Heatmap } from "@/lib/api/analytics";
import type { Performance } from "@/lib/api/performance";
import { endingLabel } from "@/lib/callReview";
import { lookup } from "@/lib/lookup";

import { PERFORMANCE_COPY as COPY } from "./copy";

/**
 * How the report's server figures become what the cards draw. One subject: how the numbers are
 * READ, kept out of the screen that decides which period to ask for.
 */

/** What each card's figures mean, behind its ⓘ. */
export const ANSWERED_NOTE = "Someone picked up, even if they hung up early. Voicemail and missed calls do not count.";
export const interestedNote = (leadsLabel: string) =>
  "People reached in these dates who have shown interest by now, once each. " +
  `“${leadsLabel}” above and “newly interested” below count people who first showed it in these dates, so they can differ.`;
export const OUTCOMES_NOTE =
  "What your agent recorded, or how the call ended when it recorded nothing. " +
  "“Nothing more to do” means the call was handled and nothing was left for you.";
export const HEATMAP_NOTE =
  "Each square counts what started in that hour on that day of the week, Indian Standard Time.";
export const DURATIONS_NOTE =
  "Completed calls only. A usual call is the middle one, marked by the tick: half were shorter, " +
  "half longer. The right-hand edge holds every call that ran longer.";
export const PERIOD_NOTE =
  `${COPY.periodNote} A bar is every call, its dark part the answered ones. ` +
  "Newly interested counts people who first showed interest on those days.";
/** The ridgeline's headings for the median and the 90th percentile. */
export const TYPICAL_LENGTH = "Usual length";
export const MOST_CALLS_UNDER = "9 in 10 end within";

/** Said, rather than left for the reader to notice numbers moving under them. */
export function Updating({ busy }: { busy: boolean }) {
  if (!busy) return null;
  return (
    <span role="status" className="text-meta text-ink-faint">
      Updating…
    </span>
  );
}

/** The (i) after a card's name. */
export function CardInfo({ name, children }: { name: string; children: ReactNode }) {
  return (
    <InfoTip label={name} className="-ml-1.5">
      {children}
    </InfoTip>
  );
}

/** On a card the page's filters do not reach, while they are on. */
export function NotFiltered({ plain = false }: { plain?: boolean }) {
  return (
    <span className={`shrink-0 rounded-md px-2 py-0.5 text-meta font-semibold text-ink-muted ${plain ? "bg-surface-muted" : "bg-surface"}`}>
      {COPY.notFiltered}
    </span>
  );
}

/** A card's one figure and the line under it. */
export function Headline({ children, under }: { children: ReactNode; under?: ReactNode }) {
  return (
    <div className="mt-3.5">
      <p className="text-[1.5rem] leading-[1.9375rem] font-semibold tabular-nums text-ink [overflow-wrap:anywhere]">{children}</p>
      {under ? <p className="mt-0.5 text-body text-ink-muted">{under}</p> : null}
    </div>
  );
}

/** Opens the table of a card that draws its rows itself. */
export function TableToggle({ name, shown, onChange }: { name: string; shown: boolean; onChange: (shown: boolean) => void }) {
  const words = shown ? COPY.hideTable : COPY.asTable;
  return (
    <button
      type="button"
      aria-label={`${words}: ${name}`}
      aria-expanded={shown}
      onClick={() => onChange(!shown)}
      className={`${TEXT_ACTION_SM} -mx-2 shrink-0`}
    >
      <Table2 aria-hidden className="h-3.5 w-3.5" />
      {words}
    </button>
  );
}

/**
 * An ending in this page's words. The call log's "Answered" is the ending of a call that was dealt
 * with, and here "Answered" counts every call somebody picked up, so the ending says what it means.
 */
export function endedWords(key: string): string {
  return key === "answered" ? COPY.nothingToDo : endingLabel(key);
}

type Pickup = Performance["endings"][number]["pickup"];

export interface EndingGroup {
  pickup: Pickup;
  label: string;
  calls: number;
  /** What the group came to, most calls first; empty where that would only repeat the group. */
  parts: { key: string; label: string; calls: number }[];
}

const GROUPS: readonly { pickup: Pickup; label: string }[] = [
  { pickup: "not_answered", label: COPY.notAnswered },
  { pickup: "answered", label: COPY.answered },
  { pickup: "running", label: COPY.running },
];

/**
 * Every call once, under whether somebody picked up. Whether they did is the server's answer for
 * each call (`PerformanceEndingOut.pickup`) and never read off the ending's name: a call-back can be
 * booked on a missed call.
 */
export function endingGroups(endings: Performance["endings"]): EndingGroup[] {
  return GROUPS.flatMap(({ pickup, label }) => {
    const mine = endings.filter((ending) => ending.pickup === pickup && ending.calls > 0);
    const calls = mine.reduce((sum, ending) => sum + ending.calls, 0);
    if (calls === 0 && pickup === "running") return [];
    const parts = mine
      .map(({ key, calls: n }) => ({
        key,
        label: pickup === "answered" && key === "missed" ? COPY.markedMissed : endedWords(key),
        calls: n,
      }))
      .sort((a, b) => b.calls - a.calls);
    const sayIt = pickup === "answered" || (pickup === "not_answered" && parts.some((part) => part.key !== "missed"));
    return [{ pickup, label, calls, parts: sayIt ? parts : [] }];
  });
}

const shade = (percent: number) => `color-mix(in oklab, var(--place) ${percent}%, var(--surface))`;

/** The colour of an ending on its card: a call-back is amber as on every screen
 *  (`lib/resultTone`), the rest are shades of the card's own, each beside its name. */
const ENDING_FILL: Record<string, string> = {
  needs_you: shade(100),
  call_back_booked: "var(--result-callback)",
  hung_up_early: shade(68),
  transferred: shade(84),
  answered: shade(42),
};
export const endingFill = (key: string): string => lookup(ENDING_FILL, key) ?? shade(26);
export const GROUP_FILL: Record<Exclude<Pickup, "answered">, string> = {
  not_answered: "color-mix(in oklab, var(--text) 24%, var(--place-tint))",
  running: "color-mix(in oklab, var(--text) 10%, var(--place-tint))",
};

const DAYS = ["Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];

/**
 * The busiest hour of the week, by its own square: "Thursdays, 1pm". Two hours that are level are
 * named neither, so the card never picks between them by their order. Null where nothing was counted.
 */
export function busiestHour(cells: Heatmap["cells"]): { words: string; under: string } | null {
  const total = cells.reduce((sum, cell) => sum + cell.count, 0);
  if (total === 0) return null;
  const most = Math.max(...cells.map((cell) => cell.count));
  const level = cells.filter((cell) => cell.count === most);
  const [first] = level;
  if (!first || level.length > 1) {
    return { words: COPY.busyNone, under: `${formatCount(level.length)} hours are level, with ${formatCount(most)} each` };
  }
  // The server numbers weekdays 1 (Monday) to 7.
  const day = DAYS[first.weekday - 1];
  if (total === 1) return { words: `${day}, ${hourWords(first.hour)}`, under: COPY.busyOnly };
  return { words: `${day}s, ${hourWords(first.hour)}`, under: `The busiest hour, ${formatCount(most)} of ${formatCount(total)}` };
}

/** What a usual call is beside: "9 in 10 end within 5:10". The 90th percentile of fewer than ten
 *  calls is the longest of them, and is said as that. */
export function lengthUnder(calls: number, p90: string): string {
  if (calls === 1) return COPY.lengthOnly;
  if (calls < 10) return `A usual call. ${calls === 2 ? "Both" : `All ${formatCount(calls)}`} ended within ${p90}`;
  return `A usual call. 9 in 10 end within ${p90}`;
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
export function durationRows(data: Durations): RidgeSeries[] {
  const half = data.bin_s / 2;
  return data.groups.map((group) => {
    const scale = group.calls > DRAWN_PER_ROW ? DRAWN_PER_ROW / group.calls : 1;
    const values: number[] = [];
    group.counts.forEach((count, i) => {
      const drawn = count === 0 ? 0 : Math.max(1, Math.round(count * scale));
      const at = (data.bin_edges_s[i] ?? i * data.bin_s) + half;
      for (let k = 0; k < drawn; k += 1) values.push(at);
    });
    // An outcome arrives as its key.
    const label = data.group_by === "outcome" ? endedWords(group.key) : group.label;
    return { label, values, median: group.median_s, p90: group.p90_s, count: group.calls, color: "var(--place)" };
  });
}

/** Where the shared axis ends: the top of the last, open-ended bin. */
export function durationAxisEnd(data: Durations): number {
  const last = data.bin_edges_s[data.bin_edges_s.length - 1] ?? 0;
  return last + data.bin_s;
}
