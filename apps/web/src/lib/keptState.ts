"use client";

import { useCallback, useState, type Dispatch, type SetStateAction } from "react";

import { pageMemory } from "@/lib/pageMemory";

/**
 * `useState` that a screen finds again when the person comes back to it: the dates and filters they
 * chose, the half question in Pip's box. Kept until the page is reloaded, in memory and not in the
 * browser's storage (`pageMemory` says why), so it may hold what a person typed.
 *
 * `key` names the account as well as the screen, or one business would open on another's choice.
 */
export function useKeptState<T>(key: string, initial: T): [T, Dispatch<SetStateAction<T>>] {
  const [value, setValue] = useState<T>(() => {
    const kept = pageMemory.getItem(key);
    return kept === null ? initial : (JSON.parse(kept) as T);
  });
  const set = useCallback<Dispatch<SetStateAction<T>>>(
    (next) =>
      setValue((was) => {
        const now = typeof next === "function" ? (next as (was: T) => T)(was) : next;
        // `undefined` has no JSON; it means "back to the start".
        if (now === undefined) pageMemory.removeItem(key);
        else pageMemory.setItem(key, JSON.stringify(now));
        return now;
      }),
    [key],
  );
  return [value, set];
}
