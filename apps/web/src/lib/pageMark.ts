"use client";

import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";

const useBrowserLayoutEffect = typeof window === "undefined" ? useEffect : useLayoutEffect;

/** The same on the document itself, while whatever draws this stands: `data-pinned`, `data-long` (`globals.css`). */
export function DocumentMark({ name }: { name: `data-${string}` }): null {
  useBrowserLayoutEffect(() => {
    document.documentElement.setAttribute(name, "");
    return () => document.documentElement.removeAttribute(name);
  }, [name]);
  return null;
}

/**
 * Says something of the whole page on the shell's `<main>`, for a rule that reaches what the shell draws above
 * the screen (`places.css`, `look.css`), and takes it back when the screen goes. Give the ref to anything the
 * screen draws.
 *
 * An attribute rather than a `:has()` on `<main>` or the document, which has the browser look again, and restyle
 * everything inside, whenever anything in the page comes or goes.
 */
export function usePageMark<T extends HTMLElement>(name: `data-${string}`, value: string | null): RefObject<T | null> {
  const ref = useRef<T | null>(null);
  useBrowserLayoutEffect(() => {
    const main = ref.current?.closest("main");
    if (!main || value === null) return undefined;
    main.setAttribute(name, value);
    return () => main.removeAttribute(name);
  }, [name, value]);
  return ref;
}
