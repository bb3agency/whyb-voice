/**
 * The time by the server's clock, for a screen that decides something by it.
 *
 * A shop's computer whose clock runs a few minutes fast took every change Pip offered for
 * expired (it holds for five minutes) and showed no Confirm, and one that runs slow sent an
 * access grant that had already ended. So each answer's `Date` header says how far this device
 * is off. A slow answer, or one the browser kept, only makes the server look earlier than it
 * is, so the largest difference seen is the nearest to the truth.
 */

/** A smaller difference is the time an answer takes to arrive, not a wrong clock. */
const IGNORED_MS = 30_000;

let aheadMs: number | null = null;

export function noteServerTime(response: Response): void {
  const server = Date.parse(response.headers?.get("Date") ?? "");
  if (Number.isNaN(server)) return;
  aheadMs = Math.max(aheadMs ?? -Infinity, server - Date.now());
}

/** `Date.now()` by the server's clock, as near as its answers tell; this device's until one has. */
export function serverNow(): number {
  return Date.now() + (aheadMs !== null && Math.abs(aheadMs) > IGNORED_MS ? aheadMs : 0);
}

/** The minute it is. Handed to a row that is otherwise drawn once, so its "Yesterday" and "Overdue" keep up. */
export function thisMinute(): number {
  return Math.floor(serverNow() / 60_000);
}

/** For tests. */
export function forgetServerTime(): void {
  aheadMs = null;
}
