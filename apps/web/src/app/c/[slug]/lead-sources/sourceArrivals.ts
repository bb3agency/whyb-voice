import { addDays, todayIST, weekdayIndex } from "@/components/arc/ist-dates";
import { formatCount, formatIST, istDateStamp } from "@/components/ui";
import { ACTIVITY_LIMIT, type IngestActivity } from "@/lib/api/leadSources";

/** Meta's entries of one source that can still be read, by the delivery log's own server-made flag. */
export const waitingToBeRead = (activity: IngestActivity | undefined, sourceId: string): number =>
  activity?.items.filter((item) => item.lead_source_id === sourceId && item.recoverable).length ?? 0;

/**
 * "3 today, 18 this week" for one source: what it sent that we accepted, by the day it first came
 * (India time, the week from Monday). The read holds the latest deliveries of all sources together,
 * newest change first, so a busy week can run past its end: then only the last arrival is said. Null
 * where the read cannot answer.
 */
export function arrivalWords(activity: IngestActivity | undefined, sourceId: string, today: string = todayIST()): string | null {
  if (!activity) return null;
  const day = (at: string) => istDateStamp(new Date(at));
  const monday = addDays(today, -weekdayIndex(today));
  const { items } = activity;
  const whole = items.length < ACTIVITY_LIMIT || items.some((item) => day(item.last_at) < monday);
  const came = items
    .filter((item) => item.lead_source_id === sourceId && item.outcome === "accepted")
    .map((item) => item.first_at)
    .sort((a, b) => Date.parse(b) - Date.parse(a));
  const week = came.filter((at) => day(at) >= monday).length;
  if (whole && week > 0) {
    const now = came.filter((at) => day(at) === today).length;
    return `${now === 0 ? "None" : formatCount(now)} today, ${formatCount(week)} this week`;
  }
  if (came.length > 0) return `Last one ${formatIST(came[0])}`;
  return whole ? "None this week" : null;
}
