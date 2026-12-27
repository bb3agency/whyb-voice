import { formatIST, istDateStamp } from "@/components/ui";
import { serverNow } from "@/lib/serverClock";
import { say } from "@/lib/words/say";

const DAY_MS = 86_400_000;
const IST = "Asia/Kolkata";

// Made once each: a list says a time several times on every row (see `formatIST`).
const CLOCK = new Intl.DateTimeFormat("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" });
const DAY = new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short" });
const DAY_YEAR = new Intl.DateTimeFormat("en-IN", { timeZone: IST, day: "numeric", month: "short", year: "numeric" });

const clockIn = (at: Date) => CLOCK.format(at).replace(/\s(?=[ap]m$)/i, "\u00a0");

/**
 * When something happened, in the few letters a one-line row has: the time today, "Yesterday", else
 * the day, with its year once that is not this one. India time. `formatIST` says it in full, and a row
 * that prints this carries the full one as its tooltip.
 */
export function shortWhen(value: string | null | undefined, now: Date = new Date(serverNow())): string {
  const at = value ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime())) return formatIST(value);
  const day = istDateStamp(at);
  if (day === istDateStamp(now)) return clockIn(at);
  if (day === istDateStamp(new Date(now.getTime() - DAY_MS))) return say("Yesterday");
  return (day.slice(0, 4) === istDateStamp(now).slice(0, 4) ? DAY : DAY_YEAR).format(at);
}

/** The hour of a day `shortWhen` names; null where that already is the hour. India time. */
export function hourOf(value: string | null | undefined, now: Date = new Date(serverNow())): string | null {
  const at = value ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime()) || istDateStamp(at) === istDateStamp(now)) return null;
  return clockIn(at);
}
