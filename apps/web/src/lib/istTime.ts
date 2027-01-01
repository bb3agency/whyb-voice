import { serverNow } from "@/lib/serverClock";

/* Each made once: `toLocaleString` with a time zone makes its formatter again at every call, which costs forty
   times the formatting itself, and a list says a dozen times and dates on every row. */
const IST = "Asia/Kolkata";
const DAY_AND_TIME = { day: "numeric", month: "short", hour: "numeric", minute: "2-digit" } as const;
const IST_WHEN = new Intl.DateTimeFormat("en-IN", { ...DAY_AND_TIME, timeZone: IST });
const IST_WHEN_YEAR = new Intl.DateTimeFormat("en-IN", { ...DAY_AND_TIME, timeZone: IST, year: "numeric" });
const LONG_DAY = { weekday: "long", day: "numeric", month: "long" } as const;
const IST_LONG_DAY = new Intl.DateTimeFormat("en-IN", { ...LONG_DAY, timeZone: IST });
const IST_LONG_DAY_YEAR = new Intl.DateTimeFormat("en-IN", { ...LONG_DAY, timeZone: IST, year: "numeric" });
const IST_SHORT_DAY = new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short" });
const IST_DAY_YEAR = new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric" });
const IST_STAMP = new Intl.DateTimeFormat("en-CA", { timeZone: IST });

/**
 * Times are stored as instants and shown in IST, the platform's standard time (D-709).
 *
 * The unparseable arm is not defensive padding: `new Date("…").toLocaleString()` renders
 * the literal words **"Invalid Date"**, and this is the helper all hundred-odd timestamps
 * on this console go through. Every other date helper in this file and beside it already
 * guards it (`formatCallCap`, `istDateToInstant`, the quality screen's `calendarDay`);
 * this one did not, so one malformed instant anywhere in an API response put a phrase from
 * a JavaScript runtime in front of a shop owner. "—" is the same absence marker the null
 * arm above already uses, and it is honest: we do not know when this happened.
 *
 * The year is said of every day that is not of this one: on 2 January "30 Dec" is three days ago
 * or a year ahead, and only the year tells them apart. `year` says it of this year's days too, for
 * a money document and for a record read long afterwards (activity, erasure, do-not-call).
 */
export function formatIST(value: string | null | undefined, { year = false }: { year?: boolean } = {}): string {
  if (!value) return "—";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "—";
  const said = (year || ofAnotherYear(istDateStamp(at)) ? IST_WHEN_YEAR : IST_WHEN).format(at);
  // The time never parts from its am or pm in a narrow cell.
  return said.replace(/\s(?=[ap]m$)/i, "\u00a0");
}

/** Whether a day ("2026-12-30") is of another year than today in India: such a day says its year. */
export function ofAnotherYear(day: string, now: Date = new Date(serverNow())): boolean {
  return day.slice(0, 4) !== istDateStamp(now).slice(0, 4);
}

/**
 * The calendar day in India an instant falls on, as a person reads a deadline: "Saturday,
 * 7 November", with its year where that is not this one. `null` when there is no instant or it does not parse, so the caller words the
 * sentence without a date rather than printing a placeholder inside one.
 */
export function formatISTDay(value: string | null | undefined): string | null {
  if (!value) return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  return (ofAnotherYear(istDateStamp(at)) ? IST_LONG_DAY_YEAR : IST_LONG_DAY).format(at);
}

/** "26 Dec", in IST: the day of something recent, inside a sentence; "26 Dec 2025" of another year. */
export function formatISTDayShort(value: string | null | undefined): string | null {
  if (!value) return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  return (ofAnotherYear(istDateStamp(at)) ? IST_DAY_YEAR : IST_SHORT_DAY).format(at);
}

/** The same of a calendar day the server sends as one ("2026-12-26"), the same in any zone. */
export function formatDayShort(day: string): string {
  return formatISTDayShort(`${day}T12:00:00+05:30`) ?? day;
}

/** The same day with no year, whichever it is: for the names under a chart's columns, whose heading,
 *  readout or table says the dates whole. */
export function formatDayOfAxis(day: string): string {
  const at = new Date(`${day}T12:00:00+05:30`);
  return Number.isNaN(at.getTime()) ? day : IST_SHORT_DAY.format(at);
}

/** The days of a part of a longer stretch whose dates are said whole above it: "14 – 20 Dec",
 *  "28 Dec – 1 Jan", "3 Dec". */
export function formatDaysOfAxis(from: string, to: string): string {
  const end = formatDayOfAxis(to);
  if (from === to) return end;
  return `${from.slice(0, 7) === to.slice(0, 7) ? Number(from.slice(8)) : formatDayOfAxis(from)} – ${end}`;
}

/**
 * The calendar day in India an instant falls on, always with the year: "27 Oct 2027". For a date
 * a year or more away, such as when credit lapses. `null` when there is no instant or it does not
 * parse.
 */

export function formatISTDate(value: string | null | undefined): string | null {
  if (!value) return null;
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return null;
  return IST_DAY_YEAR.format(at);
}

/**
 * The calendar day in India, as `YYYY-MM-DD` — for naming a file after the day it was taken.
 *
 * `new Date().toISOString().slice(0, 10)` is the spelling this replaces, and it is wrong
 * for the whole of an Indian small hours: at 00:30 IST, UTC is still on the previous day,
 * so the CSV a client exported on the 4th was called `leads-2026-09-03.csv`. Those two
 * files — the leads export and the subject-access JSON — are the ones a client is most
 * likely to keep, forward and later have to place in time, which is exactly when a
 * filename that is a day out costs something. `campaigns/page.tsx::todayInputValue`
 * already carried the warning for a date picker's `max`; the filenames had not heard it.
 *
 * `en-CA` because it formats as `YYYY-MM-DD` — the same trick `currentISTMonth` was
 * already using, which is why that helper now reads its answer from here rather than
 * spelling the conversion a second time.
 */
export function istDateStamp(at: Date = new Date(serverNow())): string {
  // What `toLocaleDateString` says of no date; a formatter throws.
  return Number.isNaN(at.getTime()) ? "Invalid Date" : IST_STAMP.format(at);
}

/**
 * `formatIST`'s doctrine in the shape `<input type="datetime-local">` speaks — the pair
 * of conversions for a field whose value is IST BY NATURE rather than by who is looking.
 *
 * ## The bug this exists to make unwriteable
 *
 * `datetime-local` has no timezone in it, and both halves of the naive round trip read the
 * BROWSER's clock: `date.getHours()` on the way in and `new Date("2026-08-04T14:30")` on
 * the way out. That is correct on a machine set to India and silently wrong everywhere
 * else — and D-22's "view as client" plus a colleague on a laptop still set to a US zone
 * make "everywhere else" a real session rather than a hypothetical. The value it corrupts
 * is not the operator's: it is the timestamp on an Indian registrar's letter, which says
 * one thing and would be stored as another.
 *
 * ## Why the two directions are spelled differently, and why that is not two ways
 *
 * Both name ONE fact — the wall clock in India — and this repo already fixed each half
 * once. Forward, `Intl` is asked for the parts in `Asia/Kolkata`, which is what `formatIST`
 * above does and what `lib/api/invoice.ts` does for the billing month; `formatToParts` is
 * used rather than a formatted string so nothing depends on where a locale puts its comma.
 * Backward, the `+05:30` is WRITTEN IN, which is what `campaigns.ts::scheduleStartAt` and
 * `recurrenceUntil` do and for the identical reason recorded there. Going backwards
 * through `Intl` would mean solving for the offset at an instant we do not yet have —
 * machinery whose only purpose would be to rediscover a constant. India has observed
 * UTC+05:30 with no daylight saving since 1945 and IANA lists no future transition for
 * `Asia/Kolkata`; "IST" names that offset, which is why the input is labelled IST on
 * screen wherever this is used.
 *
 * A LABEL IS PART OF THIS CONTRACT, not decoration. An unlabelled `datetime-local` that
 * quietly means something other than the machine's clock is worse than the bug it fixes,
 * because the reader has no way to tell which one they are typing.
 */
const IST_INPUT_PARTS = new Intl.DateTimeFormat("en-GB", {
  timeZone: "Asia/Kolkata",
  year: "numeric",
  month: "2-digit",
  day: "2-digit",
  hour: "2-digit",
  minute: "2-digit",
  // `hourCycle`, never `hour12: false` — the latter resolves to `h24` under some locale
  // data and renders midnight as "24:00", which no `datetime-local` will accept.
  hourCycle: "h23",
});

/** An instant → the `YYYY-MM-DDTHH:mm` an IST reader would type. `""` when there is none. */
export function formatISTInput(value: string | null | undefined): string {
  if (!value) return "";
  const at = new Date(value);
  if (Number.isNaN(at.getTime())) return "";
  const parts: Partial<Record<Intl.DateTimeFormatPartTypes, string>> = {};
  for (const part of IST_INPUT_PARTS.formatToParts(at))
    parts[part.type] = part.value;
  const { year, month, day, hour, minute } = parts;
  if (!year || !month || !day || !hour || !minute) return "";
  return `${year}-${month}-${day}T${hour}:${minute}`;
}

/**
 * An instant as `YYYY-MM-DD HH:mm IST`, year and zone spelled out — for a time that is read
 * as text rather than seen in a table, such as a fact handed to the copilot (D-709: IST is
 * the platform's standard time). `absent` when there is no instant or it does not parse.
 */
export function formatISTStamp(value: string | null | undefined, absent = "—"): string {
  const local = formatISTInput(value);
  return local ? `${local.replace("T", " ")} IST` : absent;
}

/**
 * The inverse: what an IST reader typed → the instant the API stores.
 *
 * `null` for an empty or unparseable field rather than a guess, which is the same answer
 * `scheduleStartAt` gives and for the same reason — a field the operator has not filled in
 * is not midnight, and a half-typed one is not a time at all.
 */
export function istInputToInstant(value: string): string | null {
  const typed = value.trim();
  if (typed === "") return null;
  // Seconds are appended because `datetime-local` omits them unless a `step` asks for
  // them, and `2026-08-04T14:30+05:30` is not a date-time any parser is obliged to accept.
  const withSeconds = typed.length === 16 ? `${typed}:00` : typed;
  const at = new Date(`${withSeconds}+05:30`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}

/**
 * The same conversion for a DATE-ONLY field: `<input type="date">` → midnight IST.
 *
 * A `type="date"` value is a calendar date, not an instant, and every one of them on this
 * console names a day in India — the day a registrar issued a letter, the day a client
 * collected consent. The API stores an instant, so a day has to be given a time, and
 * WHICH midnight it is given is the whole of the correctness:
 *
 * - `new Date("2026-08-10")` is UTC midnight = 05:30 IST, which for "today" is a moment
 *   that has not happened yet, and the server refuses a future date.
 * - `new Date("2026-08-10T00:00:00")` is midnight in the BROWSER's zone, which is the
 *   defect `formatISTInput` above documents at length. East of IST it lands on the
 *   previous IST date outright — Auckland midnight is 16:30 IST the day before — so the
 *   same digits record a different day depending on who typed them, and the value is
 *   then read back with `formatIST`, which is where the disagreement becomes visible.
 * - Midnight IST is the earliest instant of the day the person actually picked, in the
 *   zone every reader of it is in. It is never in the future when the day is not.
 *
 * Separate from `istInputToInstant` rather than folded into it: that one takes a
 * `datetime-local` and would silently accept a bare date by appending nothing, and a
 * helper that guesses which of two input types it was handed is a helper that guesses.
 */
export function istDateToInstant(value: string): string | null {
  const typed = value.trim();
  if (typed === "") return null;
  const at = new Date(`${typed}T00:00:00+05:30`);
  return Number.isNaN(at.getTime()) ? null : at.toISOString();
}
