import { useEffect, useRef } from "react";

import { leavesDoubt } from "@/lib/api/afterWrite";

/**
 * A write whose answer was lost, and the record read again since holds what it asked for: it was
 * done, so `done` runs as it would have for the answer. Without it the form stays, says the change
 * could not be confirmed over a page that shows it, and offers to send it again.
 *
 * `holds` is the record's own word, compared with what was sent, never a guess from the error.
 */
export function useLanded(error: unknown, holds: boolean, done: () => void): boolean {
  const landed = error != null && holds && leavesDoubt(error);
  const then = useRef(done);
  then.current = done;
  useEffect(() => {
    if (landed) then.current();
  }, [landed]);
  return landed;
}
