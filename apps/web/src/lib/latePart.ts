"use client";

import { useEffect, useRef, useState } from "react";

/** When a page has settled, or this long after it opened on a page that never does. */
const IDLE_WITHIN_MS = 4_000;

/** Runs `job` once the browser has nothing else to do; returns the undo. */
export function whenIdle(job: () => void): () => void {
  if (typeof window.requestIdleCallback !== "function") {
    const timer = window.setTimeout(job, 2_000);
    return () => window.clearTimeout(timer);
  }
  const idle = window.requestIdleCallback(job, { timeout: IDLE_WITHIN_MS });
  return () => window.cancelIdleCallback(idle);
}

/**
 * A part of the frame that most openings never show (a dialog, the find box), whose code is not
 * among the page's own: it is fetched once the page has settled, or at once when it is `wanted`.
 *
 * Not `next/dynamic`, which throws a file that did not arrive at the nearest error boundary: from
 * the frame that is the whole console. Here it is asked for again the next time it is wanted, and
 * `lost` is told meanwhile, so whoever waits for the part is let go.
 */
export function useLatePart<T>(load: () => Promise<T>, wanted: boolean, lost: () => void): T | null {
  const [part, setPart] = useState<{ it: T } | null>(null);
  const latest = useRef({ load, lost });
  latest.current = { load, lost };

  useEffect(() => {
    if (part !== null) return undefined;
    let open = true;
    const fetchPart = () => {
      latest.current.load().then(
        (it) => {
          if (open) setPart({ it });
        },
        () => {
          if (open && wanted) latest.current.lost();
        },
      );
    };
    const undo = wanted ? fetchPart() : whenIdle(fetchPart);
    return () => {
      open = false;
      undo?.();
    };
  }, [part, wanted]);

  return part?.it ?? null;
}
