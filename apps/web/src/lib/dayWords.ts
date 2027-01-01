/**
 * When something happens, as a person says it: "today", "tomorrow", "Thursday", "14 Jan", and the
 * minute beside it ("4:15pm"). India time, from the instant itself and the minute it is now, so an
 * open page is right again the moment midnight passes.
 */
import { minuteOfDayWords } from "@/lib/clock";
import { formatISTDayShort, istDateStamp } from "@/lib/istTime";

const DAY_MS = 86_400_000;
const IST_MINUTES = 330;
const WEEKDAY = new Intl.DateTimeFormat("en-IN", { timeZone: "Asia/Kolkata", weekday: "long" });

/** How many India days `at` is after `now`: 0 is today, 1 tomorrow, -1 yesterday. */
export function daysFrom(at: string, now: number): number {
  return Math.round((Date.parse(istDateStamp(new Date(at))) - Date.parse(istDateStamp(new Date(now)))) / DAY_MS);
}

/** "today", "tomorrow", "yesterday", a weekday for the six days either side of those, else the date. */
export function dayWord(at: string, now: number): string {
  const days = daysFrom(at, now);
  if (days === 0) return "today";
  if (days === 1) return "tomorrow";
  if (days === -1) return "yesterday";
  return Math.abs(days) < 7 ? WEEKDAY.format(new Date(at)) : (formatISTDayShort(at) ?? "");
}

/** The same after a verb: "today", "on Thursday", "on 14 Jan". */
export function onDay(at: string, now: number): string {
  return Math.abs(daysFrom(at, now)) <= 1 ? dayWord(at, now) : `on ${dayWord(at, now)}`;
}

/** The minute of its day: "4:15pm". */
export function timeWord(at: string): string {
  const minutes = Math.floor(Date.parse(at) / 60_000) + IST_MINUTES;
  return minuteOfDayWords(((minutes % 1440) + 1440) % 1440);
}

/** "today, 4:15pm", "tomorrow, 5pm", "Friday, 6pm". */
export const whenWord = (at: string, now: number): string => `${dayWord(at, now)}, ${timeWord(at)}`;
/** "today at 4:15pm", "on Friday at 6pm". */
export const whenSentence = (at: string, now: number): string => `${onDay(at, now)} at ${timeWord(at)}`;

/** When the India day now going on ends. */
export function nextMidnight(now: number): number {
  return Date.parse(`${istDateStamp(new Date(now))}T00:00:00+05:30`) + DAY_MS;
}

/** A length of time in the unit it was meant in: "5 minutes", "1 hour", "3 days", "1 week". */
export function lengthWords(minutes: number): string {
  const of = (n: number, one: string) => `${n} ${n === 1 ? one : `${one}s`}`;
  if (minutes >= 1440 && minutes % 1440 === 0) {
    const days = minutes / 1440;
    return days % 7 === 0 ? of(days / 7, "week") : of(days, "day");
  }
  if (minutes < 60) return of(minutes, "minute");
  const hours = Math.floor(minutes / 60);
  return minutes % 60 === 0 ? of(hours, "hour") : `${of(hours, "hour")} ${of(minutes % 60, "minute")}`;
}

/** "a", "a and b", "a, b and c". */
export function listWords(words: readonly string[]): string {
  return words.length < 2 ? words.join("") : `${words.slice(0, -1).join(", ")} and ${words.at(-1)}`;
}
