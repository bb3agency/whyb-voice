"use client";

import { DateRangePicker, defaultRangePresets, type DateRange, type DateRangePreset } from "@/components/arc/calendar";
import { addDays, daysBetween, formatDateRange, todayIST } from "@/components/arc/ist-dates";
import { useKeptState } from "@/lib/keptState";
import { say } from "@/lib/words/say";

/** The most days a dated read covers (`analytics/service.MAX_RANGE_DAYS`). */
export const MOST_DAYS = 366;

/** The `days` days that end today. */
export function lastDays(today: string, days: number): DateRange {
  return { start: addDays(today, 1 - days), end: today };
}

/**
 * What a pick on the calendar means. The usual dates picked by hand are the usual dates still, and
 * go on following the day (null); a longer stretch than the reads cover keeps its last year, so a
 * page never names dates its figures leave out.
 */
export function datesPicked(next: DateRange | null, usual: DateRange): DateRange | null {
  if (!next || (next.start === usual.start && next.end === usual.end)) return null;
  return daysBetween(next.start, next.end) <= MOST_DAYS ? next : lastDays(next.end, MOST_DAYS);
}

/** The first day that can be picked: a year, and the year before it. */
export function earliestPick(today: string): string {
  return addDays(today, -2 * MOST_DAYS);
}

/** The calendar's own quick ranges, and the two longer ones. */
export function longPresets(today: string): DateRangePreset[] {
  return [
    ...defaultRangePresets(),
    { label: say("Last 90 days"), range: () => lastDays(today, 90) },
    { label: say("Last 12 months"), range: () => lastDays(today, 365) },
  ];
}

export interface DateChoice {
  readonly range: DateRange;
  /** How many days it is, and the last of them: what a dated read is asked. */
  readonly days: number;
  readonly to: string;
  /** "3 Dec to 1 Jan", for a sentence beside the figures. */
  readonly words: string;
  readonly usualDays: number;
  /** Picked by a person, rather than the usual days that follow the calendar. */
  readonly picked: boolean;
  readonly choose: (next: DateRange | null) => void;
}

/** The dates a screen's figures cover: its usual days until a person picks, found again on the way back.
 *  `key` names the account too (`useKeptState`). */
export function useDateChoice(key: string, usualDays: number): DateChoice {
  const today = todayIST();
  const [chosen, setChosen] = useKeptState<DateRange | null>(key, null);
  const usual = lastDays(today, usualDays);
  const range = chosen ?? usual;
  return {
    range,
    days: daysBetween(range.start, range.end),
    to: range.end,
    words: formatDateRange(range.start, range.end),
    usualDays,
    picked: chosen !== null,
    choose: (next) => setChosen(datesPicked(next, usual)),
  };
}

/** The one way a screen asks which dates: the calendar with its quick ranges, as on the dashboard. */
export function DatePick({ choice, className = "min-w-0 sm:w-60" }: { choice: DateChoice; className?: string }) {
  const today = todayIST();
  return (
    <DateRangePicker
      label={say("Dates")}
      hideLabel
      value={choice.range}
      onChange={choice.choose}
      presets={longPresets(today)}
      clearable={choice.picked}
      clearLabel={`Show the last ${choice.usualDays} days`}
      max={today}
      min={earliestPick(today)}
      className={className}
    />
  );
}
