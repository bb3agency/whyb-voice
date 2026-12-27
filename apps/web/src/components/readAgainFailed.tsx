"use client";

import { ProblemNotice } from "@/components/ui";
import { say } from "@/lib/words/say";

/**
 * Over what is already on the screen when a later read of it failed. What is there stays, and with
 * it a form somebody has open: a screen that swaps itself for "did not load" throws their edits away.
 */
export function ReadAgainFailed({
  what,
  read,
  className,
}: {
  /** What did not load again: "Its call settings did not load again." */
  what: string;
  read: { error: Error | null; refetch: () => unknown };
  className?: string;
}) {
  if (!read.error) return null;
  return (
    <div className={className}>
      <ProblemNotice what={what} note={say("What is below is from a moment ago.")} error={read.error} onRetry={() => void read.refetch()} />
    </div>
  );
}
