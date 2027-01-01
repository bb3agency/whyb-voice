import { DAY_LABELS, type DayDraft } from "@/lib/api/businessProfile";
import { ALL_DAY, openTimes, openWords } from "@/lib/clock";

import { minutesOf } from "../../campaigns/callingWindow";

const DAY = 24 * 60;

/** One stretch of a day's bar, in minutes from its midnight. */
export interface Stretch {
  from: number;
  to: number;
  /** The end of the opening before: a bar open till 2am is open on the next day's early hours. */
  before: boolean;
}

const answered = (day: DayDraft) => !day.closed && day.opens !== "" && day.closes !== "";

/** A day's own openings; one that closes at or before it opens runs past midnight. */
function openings(day: DayDraft): { from: number; to: number }[] {
  if (!answered(day)) return [];
  const pairs = [{ opens: day.opens, closes: day.closes }, ...(day.again && day.again.opens !== "" && day.again.closes !== "" ? [day.again] : [])];
  return pairs.map(({ opens, closes }) => {
    const from = minutesOf(opens);
    // The latest time the box takes, which the server reads as midnight (`ALL_DAY`).
    const until = closes === ALL_DAY.closes ? DAY : minutesOf(closes);
    return { from, to: until <= from ? until + DAY : until };
  });
}

/** What is open on one day of the week, as the server reads it: its own hours, and the end of the night before. */
export function stretchesOf(week: readonly DayDraft[], at: number): Stretch[] {
  const yesterday = week[(at + week.length - 1) % week.length]!;
  return [
    ...openings(yesterday)
      .filter(({ to }) => to > DAY)
      .map(({ to }) => ({ from: 0, to: to - DAY, before: true })),
    ...openings(week[at]!).map(({ from, to }) => ({ from, to: Math.min(to, DAY), before: false })),
  ];
}

/** The day in words: its hours, "Closed", or null for a day nobody has answered. */
export const dayWords = (day: DayDraft): string | null => (day.closed ? "Closed" : answered(day) ? openWords(openTimes(day)) : null);

/** The saved week, a bar for each day from midnight to midnight, with the same said beside it. */
export function WeekBars({ week }: { week: readonly DayDraft[] }) {
  const none = week.every((day) => dayWords(day) === null);
  return (
    <ul aria-label="Opening hours" className="mt-3 grid grid-cols-[auto_minmax(0,1fr)_minmax(4.5rem,auto)] items-center gap-x-4 gap-y-1.5 text-meta text-ink">
      {week.map((day, at) => {
        const words = dayWords(day);
        return (
          <li key={day.day} className="contents">
            <span className="text-ink-muted">
              <span aria-hidden>{DAY_LABELS[day.day].slice(0, 3)}</span>
              <span className="sr-only">{DAY_LABELS[day.day]}</span>
            </span>
            <span
              aria-hidden
              className={`relative h-2.5 overflow-hidden rounded-full ${words === null ? "border border-dashed border-ink/25" : "bg-ink/[0.08]"}`}
            >
              {stretchesOf(week, at).map((stretch) => (
                <span
                  key={`${stretch.before}-${stretch.from}`}
                  data-open={stretch.before ? "before" : "own"}
                  className={`absolute inset-y-0 bg-brand ${stretch.before ? "rounded-r-full opacity-35" : "rounded-full"} ${stretch.to === DAY && !stretch.before ? "rounded-r-none" : ""}`}
                  style={{ left: `${(stretch.from / DAY) * 100}%`, width: `${((stretch.to - stretch.from) / DAY) * 100}%` }}
                />
              ))}
            </span>
            <span className={`max-w-44 ${words === null ? "text-ink-muted" : ""}`}>
              {words ?? <span className={none ? "sr-only" : ""}>Not set</span>}
            </span>
          </li>
        );
      })}
    </ul>
  );
}
