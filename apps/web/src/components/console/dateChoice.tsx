"use client";

import { useEffect } from "react";

import { DateRangePicker, defaultRangePresets, type DateRange, type DateRangePreset } from "@/components/arc/calendar";
import { addDays, compareDates, daysBetween, formatDateRange, isISODate, todayIST } from "@/components/arc/ist-dates";
import { asText, type CopilotField, type CopilotFillItem } from "@/lib/copilot/types";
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

/** The first day that can be picked: a year, and the year before it that its figures are held against. */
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

/**
 * The dates a screen's figures cover: its usual days until a person picks, found again on the way
 * back. The usual days are worked out from today and not once as the page opens, so a page left open
 * overnight takes in the new day. `key` names the account too (`useKeptState`).
 */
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

/** The dates as Pip reads and sets them, a first and a last day. `id` begins the two fields' ids. */
export function dateFields(id: string, { range }: DateChoice): CopilotField[] {
  return [
    { id: `${id}-from`, label: "First day of the period (IST)", type: "date", value: range.start },
    { id: `${id}-to`, label: "Last day of the period (IST)", type: "date", value: range.end },
  ];
}

/** Puts the days Pip filled in on the calendar, held to what a person could pick there. */
export function fillDates(id: string, choice: DateChoice, items: readonly CopilotFillItem[], keptFrom?: string): void {
  const said = (end: "from" | "to") => {
    const day = asText(items.find((item) => item.field_id === `${id}-${end}`)?.value ?? "");
    return isISODate(day) ? day : undefined;
  };
  const from = said("from");
  const to = said("to");
  if (!from && !to) return;
  const today = todayIST();
  const end = to && compareDates(to, today) < 0 ? to : to ? today : choice.range.end;
  const start = from ?? choice.range.start;
  const first = firstPick(today, keptFrom);
  if (compareDates(start, end) <= 0 && compareDates(end, first) >= 0) {
    choice.choose({ start: compareDates(start, first) < 0 ? first : start, end });
  }
}

/** The first day on the calendar: no earlier than the records go (`keptFrom`, as the read answers). */
function firstPick(today: string, keptFrom: string | undefined): string {
  const earliest = earliestPick(today);
  return keptFrom && compareDates(keptFrom, earliest) > 0 ? keptFrom : earliest;
}

/** The one way a screen asks which dates: the calendar with its quick ranges, as on the dashboard.
 *  `keptFrom` is for records cleared sooner than the calendar goes back. */
export function DatePick({
  choice,
  keptFrom,
  className = "min-w-0 sm:w-60",
}: {
  choice: DateChoice;
  keptFrom?: string;
  className?: string;
}) {
  const today = todayIST();
  const first = firstPick(today, keptFrom);
  // Dates picked over records kept longer (the other Pip's) would name days these no longer cover.
  const { choose, picked, range } = choice;
  const { start, end } = range;
  useEffect(() => {
    if (!picked || compareDates(start, first) >= 0) return;
    choose(compareDates(end, first) < 0 ? null : { start: first, end });
  }, [choose, picked, start, end, first]);
  return (
    <DateRangePicker
      label={say("Dates")}
      hideLabel
      value={choice.range}
      onChange={choice.choose}
      presets={longPresets(today).filter((preset) => compareDates(preset.range().start, first) >= 0)}
      clearable={choice.picked}
      clearLabel={choice.usualDays === 30 ? say("Show the last 30 days") : `Show the last ${choice.usualDays} days`}
      max={today}
      min={first}
      className={className}
    />
  );
}
