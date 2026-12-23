"use client";

import { useCallback, useRef, useState } from "react";

/**
 * Keeps a row somebody is typing in on the screen when its list leaves it out: a search that no
 * longer matches it, or a later read without it (answered or removed in another tab). The row
 * holds the form, so losing the row lost the words. It stands where it stood, as it last was,
 * until the row lets go (`hold(key, false)`: saved, cancelled, or typed back). `read` is undefined
 * while there is no list yet.
 */
export function useHeldRows<T>(read: readonly T[] | undefined, keyOf: (row: T) => string) {
  const rows: readonly T[] = read ?? [];
  const [held, setHeld] = useState<readonly { key: string; row: T; at: number }[]>([]);
  const latest = useRef({ rows, keyOf });
  latest.current = { rows, keyOf };
  const hold = useCallback((key: string, on: boolean) => {
    setHeld((all) => {
      const others = all.filter((one) => one.key !== key);
      if (!on) return others.length === all.length ? all : others;
      const { rows: now, keyOf: name } = latest.current;
      const at = now.findIndex((row) => name(row) === key);
      return at < 0 ? all : [...others, { key, row: now[at]!, at }];
    });
  }, []);
  const missing = held.filter((one) => !rows.some((row) => keyOf(row) === one.key));
  if (missing.length === 0) return { rows, hold };
  const kept = [...rows];
  for (const one of [...missing].sort((a, b) => a.at - b.at)) kept.splice(one.at, 0, one.row);
  return { rows: kept as readonly T[], hold };
}
