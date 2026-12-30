"use client";

import { useEffect, useSyncExternalStore, type RefObject } from "react";

/**
 * Which client a scrolled page belongs to, for the bar over it.
 *
 * The page's own heading says so when it is told it went out of view, and the bar only listens. The bar
 * reading the client from the address instead would name one whose page did not load, or was erased.
 */
let outOfView: string | null = null;
const listeners = new Set<() => void>();

function tell(name: string | null) {
  if (name === outOfView) return;
  outOfView = name;
  for (const heard of listeners) heard();
}

/** The heading that names the client. While any of it can be seen, the bar stays as it is. */
export function useNameInBar(heading: RefObject<HTMLElement | null>, name: string) {
  useEffect(() => {
    const element = heading.current;
    if (!element || typeof IntersectionObserver === "undefined") return;
    const watch = new IntersectionObserver((entries) => tell(entries.at(-1)?.isIntersecting === false ? name : null));
    watch.observe(element);
    return () => {
      watch.disconnect();
      tell(null);
    };
  }, [heading, name]);
}

function subscribe(heard: () => void) {
  listeners.add(heard);
  return () => {
    listeners.delete(heard);
  };
}

/** The client whose heading is scrolled away, or null. */
export function useClientOutOfView(): string | null {
  return useSyncExternalStore(
    subscribe,
    () => outOfView,
    () => null,
  );
}
