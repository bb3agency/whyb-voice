"use client";

import { ProblemNotice } from "@/components/ui";

/**
 * A chart's failed read, passed as the chart's `error`: the app's one failure notice, naming what
 * did not load, with the way back (§52).
 */
export function chartError(failed: unknown, message: string, onRetry: () => void) {
  return failed ? <ProblemNotice what={message} error={failed} onRetry={onRetry} /> : undefined;
}
