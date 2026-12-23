"use client";

import { useCallback, useEffect, useRef } from "react";

import { leavesDoubt } from "@/lib/api/afterWrite";

/**
 * For a press that makes something, when its reply is lost: the thing it made is looked for in the
 * list, which is read again after such a failure (`readAgainAfterDoubt`). Found, the press goes on
 * as if it had been answered. Without this the only way on is to press again, which makes a second
 * one, or is refused because the name is now taken.
 *
 * Call the returned function just before sending: a row counts only if it was not there then.
 */
export function useMadeRow<Row extends { id: string }>(
  error: unknown,
  rows: readonly Row[] | undefined,
  isIt: (row: Row) => boolean,
  onLanded: (row: Row) => void,
): () => void {
  const known = useRef<ReadonlySet<string> | null>(null);
  const latest = useRef({ rows, isIt, onLanded });
  latest.current = { rows, isIt, onLanded };
  useEffect(() => {
    if (known.current === null || !leavesDoubt(error)) return;
    const made = rows?.find((row) => !known.current?.has(row.id) && latest.current.isIt(row));
    if (!made) return;
    known.current = null;
    latest.current.onLanded(made);
  }, [error, rows]);
  return useCallback(() => {
    // Never counted against a list that was not read: everything on it would look new.
    known.current = latest.current.rows ? new Set(latest.current.rows.map((row) => row.id)) : null;
  }, []);
}
