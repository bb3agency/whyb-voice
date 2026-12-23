import { useEffect, useMemo, useState, useSyncExternalStore } from "react";

import { pageMemory } from "@/lib/pageMemory";

const PREFIX = "whyb.last.";

/**
 * What a read answered last while this page was open, until the present answer comes.
 *
 * For a strip that stands above a whole console: one that arrives after the page pushes
 * everything down under the reader's finger. `now` is what the strip is drawn from, `null` when
 * the answer is that there is nothing to say, `undefined` while it is not known.
 */
export function useLastAnswer<T>(key: string, now: T | null | undefined): T | null {
  const [last] = useState<T | null>(() => {
    return JSON.parse(pageMemory.getItem(PREFIX + key) ?? "null") as T | null;
  });
  useEffect(() => {
    if (now === undefined) return;
    if (now === null) pageMemory.removeItem(PREFIX + key);
    else pageMemory.setItem(PREFIX + key, JSON.stringify(now));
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
    () => pageMemory.getItem(PREFIX + key),
    () => undefined,
  );
  return useMemo(() => {
    if (kept === undefined) return undefined;
    return JSON.parse(kept ?? "null") as T | null;
  }, [kept]);
}
