"use client";

import { useEffect, useState } from "react";

import { serverNow } from "@/lib/serverClock";

/**
 * The two clocks of a card that waits for a yes, shared by the one-change card and the card
 * that lists several.
 */

/**
 * How long a Confirm stays inert after the card appears.
 *
 * 400ms, which is the span the interaction literature puts an unintended click inside: it
 * is longer than the ~250ms it takes to notice something new has appeared and stop a hand
 * already in motion, and short enough that somebody who meant to press it never waits for
 * it — the button is live before they have finished reading the title above it.
 */
const CONFIRM_ARM_MS = 400;

/** The longest delay `setTimeout` can hold: 2^31 − 1 ms, about 24.8 days. */
const MAX_TIMEOUT_MS = 2_147_483_647;

/** True once the card has been on screen long enough for a press to be meant for it. */
export function useArmed(): boolean {
  const [armed, setArmed] = useState(false);
  useEffect(() => {
    if (armed) return;
    const timer = setTimeout(() => setArmed(true), CONFIRM_ARM_MS);
    return () => clearTimeout(timer);
  }, [armed]);
  return armed;
}

/**
 * Whether the token has stopped verifying, so the button goes away at `expiresAt` rather than
 * letting somebody click into a refusal the server has already decided. A timer rather than a
 * re-render on every tick: nothing else on the card changes with the clock.
 */
export function useExpired(expiresAt: string): boolean {
  const [expired, setExpired] = useState(() => hasExpired(expiresAt));
  useEffect(() => {
    setExpired(hasExpired(expiresAt));
    const remaining = Date.parse(expiresAt) - serverNow();
    if (Number.isNaN(remaining) || remaining <= 0) return;
    // `setTimeout` STORES ITS DELAY IN A 32-BIT SIGNED INT, and a larger one does not
    // wait longer — it wraps and the callback runs on the NEXT TICK (WHATWG HTML, "timer
    // initialisation steps", and node prints `TimeoutOverflowWarning: … Timeout duration
    // was set to 1`). A real `PROPOSAL_TTL` is five minutes so this is unreachable in
    // production, but it is exactly reachable from a fixture with a far-future instant,
    // and the failure is the nastiest kind: the card silently declares itself expired
    // milliseconds after it appears and the Confirm button is never clickable.
    if (remaining > MAX_TIMEOUT_MS) return;
    const timer = setTimeout(() => setExpired(true), remaining);
    return () => clearTimeout(timer);
  }, [expiresAt]);
  return expired;
}

function hasExpired(expiresAt: string): boolean {
  const at = Date.parse(expiresAt);
  // An unparseable instant is NOT treated as expired: the token is what the server
  // verifies, and refusing to offer a button because we could not read a display string
  // would break a working proposal over a formatting change.
  return !Number.isNaN(at) && at <= serverNow();
}
