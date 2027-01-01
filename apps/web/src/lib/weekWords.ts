import { DAYS, DAY_LABELS, type DayHours, type Weekday } from "@/lib/api/businessProfile";
import { openWords } from "@/lib/clock";

/** "Monday to Saturday", "Monday and Friday", from days in week order. */
export function daysWords(days: readonly Weekday[]): string {
  const at = days.map((day) => DAYS.indexOf(day));
  const names = days.map((day) => DAY_LABELS[day]);
  if (days.length > 2 && at.every((n, i) => i === 0 || n === at[i - 1]! + 1)) return `${names[0]} to ${names.at(-1)}`;
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

export interface Week {
  /** The open days that keep the same hours, together, in the order the week reaches them. */
  open: { when: string; days: Weekday[] }[];
  closed: Weekday[];
  /** Days nobody has answered for. */
  unset: Weekday[];
}

/** A week of opening hours, by what the days have in common. */
export function weekOf(hours: readonly DayHours[]): Week {
  const byDay = new Map(hours.map((day) => [day.day, day]));
  const open = new Map<string, Weekday[]>();
  const week: Week = { open: [], closed: [], unset: [] };
  for (const day of DAYS) {
    const entry = byDay.get(day);
    if (entry?.closed) week.closed.push(day);
    else if (!entry?.opens || !entry.closes) week.unset.push(day);
    else {
      const when = openWords({ ...entry, opens: entry.opens, closes: entry.closes });
      open.set(when, [...(open.get(when) ?? []), day]);
    }
  }
  week.open = [...open].map(([when, days]) => ({ when, days }));
  return week;
}
