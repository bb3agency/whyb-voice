"use client";

import { useEffect, useRef, useState } from "react";

import { useArrivalFocus } from "@/lib/useArrivalFocus";

/**
 * Where the reader goes when the row they were working on leaves its list: to the control of the
 * row that took its place, or to the line that says the list is empty.
 *
 * It watches the list and not the save's own `onSuccess`: the save reads the list again before
 * it settles, so the row, with the form and its callbacks, is gone before one of them could run.
 */
export function useNextRow(ids: readonly string[], openId: string | null, onGone: () => void) {
  const { ref, arrive } = useArrivalFocus<HTMLElement>();
  const [nextId, setNextId] = useState<string | null>(null);
  const before = useRef<readonly string[]>(ids);
  const wasOpen = useRef(openId);
  const list = ids.join("\n");
  useEffect(() => {
    const was = before.current;
    before.current = list === "" ? [] : list.split("\n");
    // The save can close the row and take it off the list in one redraw.
    const worked = openId ?? wasOpen.current;
    const at = worked === null ? -1 : was.indexOf(worked);
    if (at === -1 || before.current.includes(worked ?? "")) return;
    setNextId(before.current[Math.min(at, before.current.length - 1)] ?? null);
    arrive();
    onGone();
    // The list alone moves the reader; `onGone` is a new function on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [list]);
  useEffect(() => {
    wasOpen.current = openId;
  });
  const rest = (element: HTMLElement | null) => void (ref.current = element);
  return {
    /** For the control of row `id`. */
    control: (id: string) => (id === nextId ? rest : undefined),
    /** For the line that stands in for an empty list; it needs `tabIndex={-1}`. */
    empty: rest,
  };
}
