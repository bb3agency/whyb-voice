"use client";

import { useEffect, useState } from "react";

/** How long a part of the page waits for what stands above it, at most. */
const HOLD_MS = 4_000;

/** No answer yet, and one may still come: a read the browser holds back while offline is not one. */
export const unanswered = (read: { isPending: boolean; fetchStatus: string }): boolean =>
  read.isPending && read.fetchStatus !== "paused";

/**
 * True until the reads for what stands above are in, so it all arrives at once and nothing moves
 * under the reader's finger. Only the first time: asking again for a read that failed must not take
 * the page away. And a read that never answers holds it no longer than `HOLD_MS`.
 */
export function useHold(waiting: boolean): boolean {
  const [arrived, setArrived] = useState(!waiting);
  if (!waiting && !arrived) setArrived(true);
  useEffect(() => {
    const enough = window.setTimeout(() => setArrived(true), HOLD_MS);
    return () => window.clearTimeout(enough);
  }, []);
  return !arrived;
}
