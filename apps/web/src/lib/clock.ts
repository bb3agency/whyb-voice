/**
 * A wall-clock time as an owner says it: "9am", "1:30pm", "12am". The calling window reads
 * "9am to 9pm" on every screen (L3-23); a 24-hour "09:00–21:00" or a "9:00 am" beside it was
 * a second style for one fact. Every wall-clock time on a screen is worded here. An INSTANT
 * (a moment, shown in IST) is `formatIST` in `components/ui`, a different question.
 */
function words(hour: number, minute: number): string {
  const suffix = hour < 12 ? "am" : "pm";
  const twelve = hour % 12 === 0 ? 12 : hour % 12;
  return minute === 0 ? `${twelve}${suffix}` : `${twelve}:${String(minute).padStart(2, "0")}${suffix}`;
}

/** "09:00" → "9am", "13:30" → "1:30pm". Returns the input unchanged when it is not a time. */
export function clockWords(value: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match) return value;
  const hour = Number(match[1]);
  const minute = Number(match[2]);
  if (hour > 23 || minute > 59) return value;
  return words(hour, minute);
}

/** "09:30" → "9:30 am", for a wall-clock time in a list whose other times are instants: `formatIST`'s shape. */
export function clockAsInstant(value: string): string {
  const match = /^(\d{1,2}):(\d{2})/.exec(value.trim());
  if (!match || Number(match[1]) > 23 || Number(match[2]) > 59) return value;
  const hour = Number(match[1]);
  return `${hour % 12 === 0 ? 12 : hour % 12}:${match[2]}\u00a0${hour < 12 ? "am" : "pm"}`;
}

/** "16:30" → "4:30 PM": a time the way a sheet shows it, for an owner who looks it up in theirs. */
export function clockAsTyped(value: string): string {
  return clockAsInstant(value).replace("\u00a0", " ").toUpperCase();
}

/** An hour of the day, 0-23: `9` → "9am", `18` → "6pm". */
export function hourWords(hour: number): string {
  return words(hour, 0);
}

/** Minutes since midnight: `570` → "9:30am", `600` → "10am". */
export function minuteOfDayWords(minutes: number): string {
  return words(Math.floor(minutes / 60), minutes % 60);
}

/** A day that never closes: 23:59 is the latest time an hours box takes, and the server reads it
 *  as the end of the day (`agents/business_hours.UNTIL_MIDNIGHT`). */
export const ALL_DAY = { opens: "00:00", closes: "23:59" } as const;

/** "9am to 9pm" from two "HH:MM" values. */
export function clockRange(start: string, end: string): string {
  if (start === ALL_DAY.opens && end === ALL_DAY.closes) return "24 hours";
  return `${clockWords(start)} to ${clockWords(end)}`;
}

/** One day's opening hours as the server keeps them: `opens` and `closes` are the first opening
 *  and the last closing, and a day open twice also says when it shuts in between. */
export interface OpenTimes {
  opens: string;
  closes: string;
  shut_from?: string | null;
  opens_again?: string | null;
}

/** "10am to 9pm", or "10am to 1pm and 5pm to 9pm" for a day open twice. */
export function openWords(day: OpenTimes): string {
  if (!day.shut_from || !day.opens_again) return clockRange(day.opens, day.closes);
  return `${clockRange(day.opens, day.shut_from)} and ${clockRange(day.opens_again, day.closes)}`;
}

/** Two openings as they are typed, one after the other. */
export interface TypedOpenings {
  opens: string;
  closes: string;
  /** The second opening, or null for a day open once. */
  again: { opens: string; closes: string } | null;
}

export function typedOpenings(day: OpenTimes): TypedOpenings {
  if (!day.shut_from || !day.opens_again) return { opens: day.opens, closes: day.closes, again: null };
  return { opens: day.opens, closes: day.shut_from, again: { opens: day.opens_again, closes: day.closes } };
}

/** The day as the server keeps it. */
export function openTimes({ opens, closes, again }: TypedOpenings): OpenTimes {
  return again === null ? { opens, closes } : { opens, closes: again.closes, shut_from: closes, opens_again: again.opens };
}

/** What is wrong with a second opening, or null. The last closing may be past midnight, but not
 *  as late as the next opening's hour. */
export function secondOpeningProblem({ opens, closes, again }: TypedOpenings): string | null {
  if (again === null) return null;
  if (again.opens === "" || again.closes === "") return "Give both times of the second opening, or remove it.";
  if (opens === "" || closes === "") return null;
  const inOrder = opens < closes && closes < again.opens && (again.opens < again.closes || again.closes <= opens);
  return inOrder ? null : "The two openings overlap. The second starts after the first has closed.";
}
