import { formatCount, formatIST } from "@/components/ui";
import type { AgentToday } from "@/lib/api/analytics";

/** "just now", "4 min ago", "2 h ago" today; the IST time and day further back. */
export function sinceWords(at: string, now: number = Date.now()): string {
  const minutes = Math.floor((now - new Date(at).getTime()) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  if (minutes < 24 * 60) return `${Math.floor(minutes / 60)} h ago`;
  return formatIST(at);
}

/** "Today: 12 calls · 3 interested", IST; "No calls today" for an agent absent from the read. A
 *  day without a call can still hold a new lead, and then both figures are said. */
export function todayWords(row: AgentToday | undefined): string {
  const calls = row?.calls ?? 0;
  const interested = row?.interested ?? 0;
  if (calls === 0 && interested === 0) return "No calls today";
  return `Today: ${formatCount(calls)} ${calls === 1 ? "call" : "calls"} · ${formatCount(interested)} interested`;
}
