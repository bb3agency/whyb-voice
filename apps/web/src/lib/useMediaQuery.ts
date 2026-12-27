"use client";

import { useCallback, useSyncExternalStore } from "react";

/** One list for each query, however many rows ask it: the browser keeps it up to date by itself. */
const lists = new Map<string, MediaQueryList>();
let madeBy: typeof window.matchMedia | null = null;

function listFor(query: string): MediaQueryList | null {
  if (typeof window === "undefined" || !window.matchMedia) return null;
  // A test puts its own `matchMedia` in place for one screen: the lists of the one before say nothing of it.
  if (madeBy !== window.matchMedia) {
    lists.clear();
    madeBy = window.matchMedia;
  }
  const held = lists.get(query);
  if (held) return held;
  const made = window.matchMedia(query);
  lists.set(query, made);
  return made;
}

/**
 * Does `query` match right now? Re-renders when it starts or stops matching.
 *
 * False on the server and in a browser without `matchMedia`, so the first paint is the
 * wide layout and a phone switches once it has hydrated. Use it only where the two
 * layouts are different MARKUP (a table and a list); where only the styling differs, a
 * CSS breakpoint is the right tool and needs no JavaScript.
 */
export function useMediaQuery(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const list = listFor(query);
      list?.addEventListener("change", onChange);
      return () => list?.removeEventListener("change", onChange);
    },
    [query],
  );
  return useSyncExternalStore(
    subscribe,
    () => listFor(query)?.matches ?? false,
    () => false,
  );
}
