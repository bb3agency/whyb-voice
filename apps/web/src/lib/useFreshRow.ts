"use client";

import { useEffect, useRef, useState, type RefObject } from "react";

/**
 * The row of a thing just added in a drawer: brought into view, given the focus and lit for a
 * moment, once the list holds it. `rowRef` goes on something inside the row with `tabIndex={-1}`;
 * `lit` is its id while it is lit.
 */
export function useFreshRow(
  fresh: string | null,
  items: readonly { id: string }[] | undefined,
): { rowRef: RefObject<HTMLDivElement | null>; lit: string | null } {
  const rowRef = useRef<HTMLDivElement>(null);
  const [lit, setLit] = useState<string | null>(null);
  const here = fresh !== null && items !== undefined && items.some((item) => item.id === fresh);
  useEffect(() => {
    if (!here) return undefined;
    setLit(fresh);
    // After the closing drawer has put focus back on the button that opened it.
    const show = window.setTimeout(() => {
      rowRef.current?.scrollIntoView?.({ block: "center" });
      rowRef.current?.focus({ preventScroll: true });
    }, 0);
    const dim = window.setTimeout(() => setLit(null), 4_000);
    return () => {
      window.clearTimeout(show);
      window.clearTimeout(dim);
    };
  }, [fresh, here]);
  return { rowRef, lit };
}
