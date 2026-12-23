"use client";

import { useEffect, useState, type ReactNode } from "react";

import { TypedConfirmation, confirmationMatches } from "@/components/typedConfirmation";

import type { BulkSelection } from "./BulkActionBar";

/** From this many people the number is typed. `BulkActionBar`'s header says why it is the number. */
export const TYPED_CONFIRMATION_FROM = 25;

/**
 * The question before anything is done to the chosen people, for the three acts of the bulk bar:
 * change them, add them to a campaign, start a Follow-up.
 *
 * `count` is how many it takes: the ticked, or the server's total for everyone matching
 * (`undefined` while that is unknown). A changed selection takes the question back, so nobody
 * confirms one set and runs another; `onAsking` tells the screen a question is open, and the
 * screen leaves the selection alone until it is answered.
 */
export function useBulkConfirm(
  selection: BulkSelection,
  filteredTotal: number | undefined,
  onAsking?: (asking: boolean) => void,
): {
  count: number | undefined;
  confirming: boolean;
  ask: () => void;
  close: () => void;
  /** The number typed where it must be, and somebody to do it to. */
  armed: boolean;
  /** The box to type the number in, or null for a few people. */
  gate: ReactNode;
} {
  const [confirming, setConfirming] = useState(false);
  const [typed, setTyped] = useState("");
  const close = () => {
    setConfirming(false);
    setTyped("");
  };
  useEffect(() => {
    setConfirming(false);
    setTyped("");
  }, [selection]);
  useEffect(() => {
    if (!confirming) return undefined;
    onAsking?.(true);
    return () => onAsking?.(false);
  }, [confirming, onAsking]);

  const count = selection.wholeQuery ? filteredTotal : selection.ids.length;
  const needsTyping = count !== undefined && count >= TYPED_CONFIRMATION_FROM;
  return {
    count,
    confirming,
    ask: () => setConfirming(true),
    close,
    armed: Boolean(count) && (!needsTyping || confirmationMatches(typed, String(count))),
    gate: needsTyping ? (
      <TypedConfirmation phrase={String(count)} value={typed} onChange={setTyped} inputMode="numeric" />
    ) : null,
  };
}
