import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

const PREFIX = "whyb.last.";

/**
 * What a read answered on the last visit, until this visit's own answer comes.
 *
 * For a strip that stands above a whole console: one that arrives after the page pushes
 * everything down under the reader's finger. `now` is what the strip is drawn from, `null` when
 * the answer is that there is nothing to say, `undefined` while it is not known.
 */
export function useLastAnswer<T>(key: string, now: T | null | undefined): T | null {
  const [last] = useState<T | null>(() => {
    try {
      return JSON.parse(window.localStorage.getItem(PREFIX + key) ?? "null") as T | null;
    } catch {
      return null;
    }
  });
  useEffect(() => {
    if (now === undefined) return;
    try {
      if (now === null) window.localStorage.removeItem(PREFIX + key);
      else window.localStorage.setItem(PREFIX + key, JSON.stringify(now));
    } catch {
      // Storage full or refused: the strip only arrives a moment later.
    }
  }, [key, now]);
  return now === undefined ? last : now;
}

const never = () => () => undefined;

/**
 * The same answer for a frame that is drawn before anything can be asked. `undefined` in what the
 * server draws, which cannot know it, and then the answer or `null` as soon as the page is awake.
 */
export function useKeptAnswer<T>(key: string): T | null | undefined {
  const kept = useSyncExternalStore(
    never,
    () => {
      try {
        return window.localStorage.getItem(PREFIX + key);
      } catch {
        return null;
      }
    },
    () => undefined,
  );
  return useMemo(() => {
    if (kept === undefined) return undefined;
    try {
      return JSON.parse(kept ?? "null") as T | null;
    } catch {
      return null;
    }
  }, [kept]);
}
