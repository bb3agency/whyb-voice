"use client";

import { BellOff, BellRing, Lock } from "lucide-react";
import type { ReactNode } from "react";

import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";

/**
 * The two halves of the consent, kept in one file because their ASYMMETRY is the
 * decision: giving it needs the server's exact notice and the channel working, taking it
 * back needs neither. Split across two files that argument stops being readable.
 */

/**
 * The agreement itself: the server's exact sentence, and a button that means it.
 *
 * A tick-box plus a separate Save was the alternative and is worse here — it produces a
 * screen state where the box is ticked and nothing is recorded, which looks exactly like
 * consent to the person who ticked it and is nothing at all to the ledger.
 */
export function GrantControl({
  notice,
  allowed,
  reason,
  status,
  onGrant,
}: {
  notice: string;
  allowed: boolean;
  reason: string | null;
  status: FeedbackStatus;
  onGrant: () => void;
}) {
  return (
    <div className="space-y-3">
      <blockquote className="text-body text-ink">{notice}</blockquote>
      {/* The accessible name stays "I agree…" through the write, so a screen reader never
          loses the control while it shows pending, then on or failed. */}
      <ActionButton type="button" variant="secondary" status={status} successLabel="On" disabled={!allowed} onClick={onGrant} className="max-sm:w-full max-[22.4375rem]:[&_span]:whitespace-normal">
        <BellRing aria-hidden className="h-4 w-4 shrink-0 max-sm:hidden" />
        I agree, send me WhatsApp alerts
      </ActionButton>
      {!allowed && reason && (
        <p className="flex items-start gap-2 text-meta text-ink-muted">
          <Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0" />
          {reason}
        </p>
      )}
    </div>
  );
}

/**
 * Withdrawing: offered whenever alerts are on, and never gated on the channel working, because
 * consent that is easier to give than to take back is not consent. It is a button of the grant's own
 * weight, never the red of what cannot be undone: red is a deterrent, and this is the
 * privacy-protective choice.
 */
export function WithdrawControl({
  allowed,
  status,
  onWithdraw,
  since,
  beside,
}: {
  allowed: boolean;
  status: FeedbackStatus;
  onWithdraw: () => void;
  /** When they agreed, in words. */
  since: string | null;
  /** What else can be done while they are on. */
  beside: ReactNode;
}) {
  return (
    <>
      <p className="text-meta text-ink-muted">
        {since ? <span>{since} </span> : null}
        Email alerts continue. Turn back on any time.
      </p>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        {beside}
        <ActionButton type="button" variant="secondary-sm" status={status} successLabel="Stopped" disabled={!allowed} onClick={onWithdraw}>
          <BellOff aria-hidden className="h-4 w-4 shrink-0" />
          Stop sending me WhatsApp alerts
        </ActionButton>
      </div>
    </>
  );
}
