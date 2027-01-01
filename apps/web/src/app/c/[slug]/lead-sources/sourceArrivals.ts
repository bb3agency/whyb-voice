import { addDays, todayIST, weekdayIndex } from "@/components/arc/ist-dates";
import { formatIST, istDateStamp } from "@/components/ui";
import { ACTIVITY_LIMIT, type IngestActivity } from "@/lib/api/leadSources";

/** Meta's entries of one source that can still be read, by the delivery log's own server-made flag. */
export const waitingToBeRead = (activity: IngestActivity | undefined, sourceId: string): number =>
  activity?.items.filter((item) => item.lead_source_id === sourceId && item.recoverable).length ?? 0;

/** What one source sent this week, or only its last arrival where the read does not reach back that far. */
export type Arrivals = { week: number; today: number } | { last: string };

/**
 * What a source sent that we accepted, by the day it first came (India time, the week from Monday).
 * The read holds the latest deliveries of all sources together, newest change first, so a busy week
 * can run past its end: then only the last arrival is said. Null where the read cannot answer.
 */
export function arrivalsOf(activity: IngestActivity | undefined, sourceId: string, today: string = todayIST()): Arrivals | null {
  if (!activity) return null;
  const day = (at: string) => istDateStamp(new Date(at));
  const monday = addDays(today, -weekdayIndex(today));
  const { items } = activity;
  const whole = items.length < ACTIVITY_LIMIT || items.some((item) => day(item.last_at) < monday);
  const came = items
    .filter((item) => item.lead_source_id === sourceId && item.outcome === "accepted")
    .map((item) => item.first_at)
    .sort((a, b) => Date.parse(b) - Date.parse(a));
  if (whole) {
    return { week: came.filter((at) => day(at) >= monday).length, today: came.filter((at) => day(at) === today).length };
  }
  return came[0] ? { last: formatIST(came[0]) } : null;
}
