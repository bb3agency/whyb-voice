import { DAYS, DAY_LABELS, type DayHours, type Weekday } from "@/lib/api/businessProfile";
import { openWords } from "@/lib/clock";

/** More runs of days than this say nothing in one look: the page of them has the week. */
const MOST_RUNS = 3;

const short = (day: Weekday) => DAY_LABELS[day].slice(0, 3);

const listed = (words: readonly string[]) =>
  words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words[words.length - 1]}`;

function runWords(run: readonly Weekday[]): string {
  const [first, last] = [run[0]!, run[run.length - 1]!];
  return run.length === 1 ? short(first) : run.length === 2 ? `${short(first)} and ${short(last)}` : `${short(first)} to ${short(last)}`;
}

/** Each day as the owner gave it: its times, "closed", or null where they have not said. */
export function weekOf(hours: readonly DayHours[]): { day: Weekday; says: string | null }[] {
  return DAYS.map((day) => {
    const row = hours.find((each) => each.day === day);
    if (row?.closed) return { day, says: "closed" };
    return { day, says: row?.opens && row.closes ? openWords({ ...row, opens: row.opens, closes: row.closes }) : null };
  });
}

/**
 * The week in one line: "10am to 8pm, closed on Sunday", or the days apart where their hours differ.
 * A day without an answer is counted as not set, never as closed. Null where no day has one.
 */
export function hoursLine(hours: readonly DayHours[]): string | null {
  const week = weekOf(hours);
  const notSet = week.filter(({ says }) => says === null).length;
  if (notSet === week.length) return null;
  const closed = week.filter(({ says }) => says === "closed").map(({ day }) => day);
  if (closed.length === week.length) return "Closed every day";
  const open = week.filter(({ says }) => says !== null && says !== "closed");
  const ends = [
    closed.length > 0 && `closed on ${closed.length === 1 ? DAY_LABELS[closed[0]!] : listed(closed.map(short))}`,
    notSet > 0 && `${notSet} ${notSet === 1 ? "day" : "days"} not set`,
  ].filter((end): end is string => end !== false);
  if (new Set(open.map(({ says }) => says)).size <= 1) {
    const times = open[0]?.says;
    return [times, ...(ends.length > 0 ? ends : ["every day"])].filter(Boolean).join(", ");
  }
  // Neighbouring days with the same hours are one run.
  const runs: { days: Weekday[]; says: string }[] = [];
  week.forEach(({ day, says }, at) => {
    const last = runs[runs.length - 1];
    if (says === null || says === "closed") return;
    if (last && last.says === says && last.days[last.days.length - 1] === DAYS[at - 1]) last.days.push(day);
    else runs.push({ days: [day], says });
  });
  const spoken = runs.length > MOST_RUNS ? ["Different hours on different days"] : runs.map(({ days, says }) => `${runWords(days)} ${says}`);
  return [...spoken, ...ends].join(", ");
}
