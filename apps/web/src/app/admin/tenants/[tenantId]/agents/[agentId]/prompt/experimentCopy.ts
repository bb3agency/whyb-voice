import type { ConcludeExperimentOut, ExperimentVariant } from "@/lib/api/publishing";

import { notHeardYet } from "./notHeardYet";

/*
 * The A/B section's sentences, kept free of React so a test can drive them without a
 * render (UX-DOCTRINE §6: pull the arithmetic out of the JSX).
 */

/**
 * What the Conclude button reports, including the ending it did not perform.
 *
 * Concluding is idempotent on the server: a second operator on the same screen, or a
 * retry of a request whose response was lost, gets 200 and a test that ended exactly
 * once — nothing is promoted or published a second time. That call's response carries
 * the arm the test ENDED on and a null `new_version`, because no version was minted by
 * it, and printing "as vnull" at an operator is how a correct server answer becomes a
 * broken screen.
 *
 * The server states it outright as `changed`, and that is now what this reads. It used
 * to derive the same fact from `promoted_label != null && new_version == null` because
 * the generated client predated the field; the two agree by construction, but the
 * derivation was a second way of knowing one thing and this is the first.
 *
 * "This test" is exact rather than loose: the request names an `experiment_id`, so the
 * response is about the test that was on screen — never about whichever one happens to
 * be running now. That is what makes "reload" honest advice; before the id, the reply
 * could be describing a test the operator had not looked at.
 */
export function concludeMessage(data: ConcludeExperimentOut, agentTakesCalls: boolean): string {
  if (!data.promoted_label) {
    // True of an ending with no promotion whether or not this call made it: either way
    // the script in use before the test is what callers keep hearing.
    return "Stopped. Callers keep hearing the script they heard before the test.";
  }
  if (!data.changed) {
    return (
      `This test had already ended with version ${data.promoted_label}. ` +
      "Reload to see it."
    );
  }
  return (
    `Version ${data.promoted_label} is now v${data.new_version}.` +
    (data.applied
      ? data.engine_synced
        ? " Callers hear it now."
        : ` ${notHeardYet(agentTakesCalls)}`
      : " It waits for Apply to live calls, in Publishing.")
  );
}


/** A rate with its plausible range, or the reason there is no rate. Never "0%" for a
 *  version with no completed calls — that is a claim, and the server sent null. Draw
 *  `inboundNote` with it: the rate alone hides that part of its calls was never split. */
export function rateReading(variant: ExperimentVariant): string {
  if (variant.rate === null || variant.rate_low === null || variant.rate_high === null) {
    return "No completed calls yet";
  }
  const pct = (value: number) => `${(value * 100).toFixed(1)}%`;
  return `${pct(variant.rate)} (${pct(variant.rate_low)}–${pct(variant.rate_high)})`;
}

/** The rate's calls can hold incoming ones a version's own line answered (D-60), which nothing
 *  split between the versions. */
export function inboundNote(variant: ExperimentVariant): string {
  const one = variant.inbound_completed === 1;
  return (
    `Version ${variant.label}'s rate includes ${variant.inbound_completed} incoming call${one ? "" : "s"} ` +
    `its line answered, not split between versions.`
  );
}

/** Percentage POINTS, signed, because the gap can legitimately run either way. */
export function pointsReading(value: number): string {
  return `${value >= 0 ? "+" : ""}${(value * 100).toFixed(1)} pts`;
}
