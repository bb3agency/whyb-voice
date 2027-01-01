import type { SummaryBucket } from "@/lib/api/analytics";

/** The most columns that can still be told apart on a phone. */
const MOST_COLUMNS = 45;

/** A column a day while they fit, then one a week, then one a month. */
export function bucketFor(days: number): SummaryBucket {
  if (days <= MOST_COLUMNS) return "day";
  return days <= MOST_COLUMNS * 7 ? "week" : "month";
}
