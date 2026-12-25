import { addDays, formatDateShort } from "@/components/arc/ist-dates";
import { formatIST, istDateStamp } from "@/components/ui";

/** When a client last called, as short as it can be said: "10:30 am", "Yesterday", "3 Nov", and the year of another year. */
export function lastCallWords(at: string | null, now: Date = new Date()): string {
  if (!at) return "No calls";
  const instant = new Date(at);
  if (Number.isNaN(instant.getTime())) return "—";
  const day = istDateStamp(instant);
  const today = istDateStamp(now);
  if (day === today) return formatIST(at).split(", ").at(-1) ?? "—";
  if (day === addDays(today, -1)) return "Yesterday";
  return day.slice(0, 4) === today.slice(0, 4) ? (formatIST(at).split(",")[0] ?? "—") : formatDateShort(day);
}
