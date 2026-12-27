"use client";

import { useSyncExternalStore } from "react";

/**
 * Where a recording is, for what follows it on the page.
 *
 * A player says its position about four times a second. Held as the page's state, each one drew
 * the whole call again, every line of the conversation with it; a part that asks this is drawn
 * again only when its own answer (which line, which moment) changes.
 */
export interface Playhead {
  /** Seconds from the start, as the player says them. */
  set: (seconds: number) => void;
  /** Null until the recording has played. */
  get: () => number | null;
  subscribe: (heard: () => void) => () => void;
}

export function createPlayhead(): Playhead {
  let at: number | null = null;
  const listeners = new Set<() => void>();
  return {
    set: (seconds) => {
      at = seconds;
      for (const heard of listeners) heard();
    },
    get: () => at,
    subscribe: (heard) => {
      listeners.add(heard);
      return () => listeners.delete(heard);
    },
  };
}

const none = () => () => undefined;

/** What `read` makes of the position. It answers with a plain value, so the same answer draws nothing. */
export function usePlayhead<T extends string | number | null>(
  playhead: Playhead | null,
  read: (seconds: number | null) => T,
): T {
  const now = () => read(playhead?.get() ?? null);
  return useSyncExternalStore(playhead?.subscribe ?? none, now, now);
}
