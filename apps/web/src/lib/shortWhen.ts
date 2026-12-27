import { formatIST } from "@/components/ui";
import { serverNow } from "@/lib/serverClock";

const DAY_MS = 86_400_000;
const IST = "Asia/Kolkata";

const clockIn = (at: Date) =>
  at.toLocaleTimeString("en-IN", { timeZone: IST, hour: "numeric", minute: "2-digit" }).replace(/\s(?=[ap]m$)/i, "\u00a0");

const dayIn = (at: Date) => at.toLocaleDateString("en-CA", { timeZone: IST });

/**
 * When something happened, in the few letters a one-line row has: the time today, "Yesterday", else
 * the day, with its year once that is not this one. India time. `formatIST` says it in full, and a row
 * that prints this carries the full one as its tooltip.
 */
export function shortWhen(value: string | null | undefined, now: Date = new Date(serverNow())): string {
  const at = value ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime())) return formatIST(value);
  const day = dayIn(at);
  if (day === dayIn(now)) return clockIn(at);
  if (day === dayIn(new Date(now.getTime() - DAY_MS))) return "Yesterday";
  return at.toLocaleDateString("en-IN", {
    timeZone: IST,
    day: "numeric",
    month: "short",
    year: day.slice(0, 4) === dayIn(now).slice(0, 4) ? undefined : "numeric",
  });
}

/** The hour of a day `shortWhen` names; null where that already is the hour. India time. */
export function hourOf(value: string | null | undefined, now: Date = new Date(serverNow())): string | null {
  const at = value ? new Date(value) : null;
  if (!at || Number.isNaN(at.getTime()) || dayIn(at) === dayIn(now)) return null;
  return clockIn(at);
}
