import type { DateRange, DateRangePreset } from "@/components/arc/calendar";
import { defaultRangePresets } from "@/components/arc/calendar";
import { addDays, daysBetween } from "@/components/arc/ist-dates";
import type { SummaryBucket } from "@/lib/api/analytics";
import { say } from "@/lib/words/say";

/** The most days the reads cover (`analytics/service.MAX_RANGE_DAYS`). */
const MOST_DAYS = 366;

/** The most columns that can still be told apart on a phone. */
const MOST_COLUMNS = 45;

/** What the dashboard opens on: the last 30 days, today among them. */
export function usualDates(today: string): DateRange {
  return { start: addDays(today, -29), end: today };
}

/**
 * What a pick on the calendar means. The usual dates picked by hand are the usual dates still, and
 * go on following the day (null); a longer stretch than the reads cover keeps its last year, so the
 * page never names dates its figures leave out.
 */
export function datesPicked(next: DateRange | null, today: string): DateRange | null {
  const usual = usualDates(today);
  if (!next || (next.start === usual.start && next.end === usual.end)) return null;
  return daysBetween(next.start, next.end) <= MOST_DAYS ? next : { start: addDays(next.end, 1 - MOST_DAYS), end: next.end };
}

/** The first day that can be picked: a year, and the year before it that its figures are held against. */
export function earliestPick(today: string): string {
  return addDays(today, -2 * MOST_DAYS);
}

/** The calendar's own quick ranges, and the two longer ones. */
export function longPresets(today: string): DateRangePreset[] {
  return [
    ...defaultRangePresets(),
    { label: say("Last 90 days"), range: () => ({ start: addDays(today, -89), end: today }) },
    { label: say("Last 12 months"), range: () => ({ start: addDays(today, -364), end: today }) },
  ];
}

/** A column a day while they fit, then one a week, then one a month. */
export function bucketFor(days: number): SummaryBucket {
  if (days <= MOST_COLUMNS) return "day";
  return days <= MOST_COLUMNS * 7 ? "week" : "month";
}
