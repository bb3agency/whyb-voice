/**
 * The words the forwarding screens use (D-746). Plain, from the client's side, no vendor
 * named, and not clinic-specific: "callers", "your business".
 *
 * What is NOT stated as fact here, because no carrier page confirms it for Indian networks:
 * that a switched-off or flight-mode phone forwards at once, that Wi-Fi calling keeps a
 * phone reachable, that pressing decline forwards a call, and that each network honours the
 * ring time. Those are in `selfChecks`: things to try during the test, not promises.
 */

import type { Carrier, ForwardingMode, ForwardedLine, ForwardingTest, LineKind } from "@/lib/api/forwarding";
import type { NoticeTone } from "@/components/ui";

export const CARRIER_LABEL: Record<Carrier, string> = {
  airtel: "Airtel",
  jio: "Jio",
  vi: "Vi",
  bsnl: "BSNL",
  other: "Another provider",
};

export const LINE_KIND_LABEL: Record<LineKind, string> = {
  mobile: "Mobile (SIM)",
  landline: "Landline",
  office_system: "Office phone system",
};

/** The same three as segments, short enough that all three fit side by side at 375 px. */
export const LINE_KIND_CHOICE: Record<LineKind, { label: string; hint: string }> = {
  mobile: { label: "Mobile", hint: "A SIM in a mobile phone." },
  landline: { label: "Landline", hint: "A fixed line from the phone company." },
  office_system: { label: "Office system", hint: "A switchboard or desk phones behind one number." },
};

export const MODE_COPY: Record<ForwardingMode, { title: string; line: string }> = {
  conditional: {
    title: "Your phone rings first",
    line: "Missed, busy and switched-off calls go to your agent.",
  },
  all_calls: {
    title: "Your agent answers every call",
    line: "Your phone does not ring for calls to this number.",
  },
};

/** "Rings 20 seconds first" or "Straight to your agent". */
export function modeSummary(mode: ForwardingMode, seconds: number): string {
  return mode === "all_calls" || seconds === 0
    ? "Every call goes straight to your agent"
    : `Rings ${seconds} seconds first, then your agent answers`;
}

export const CONDITION_LABEL: Record<string, string> = {
  no_answer: "When you don't answer",
  busy: "When you are busy or press decline",
  unreachable: "When your phone is off or has no signal",
  all_calls: "Every call",
  all_conditional: "Switch off the three above",
  everything: "Switch off all forwarding",
  // A code guides disagree on: no answer or no signal, and nobody says which.
  disputed: "Missed or unreachable calls (not sure which)",
};

export const STATUS_COPY: Record<ForwardedLine["status"], { text: string; tone: NoticeTone }> = {
  untested: { text: "Not tested", tone: "warn" },
  testing: { text: "Testing", tone: "neutral" },
  working: { text: "Working", tone: "ok" },
  not_working: { text: "Not working", tone: "stop" },
};

export const CALLER_ID_COPY: Record<NonNullable<ForwardedLine["caller_id_finding"]>, string> = {
  caller_shown: "Your agent sees the caller's own number.",
  business_number_shown: "Your agent sees your number, so it asks for theirs.",
  other_number_shown: "Your agent saw a different number.",
};

/** The reason behind a finding, opened under "Why?" beside it. */
export const FINDING_WHY: Partial<Record<string, string>> = {
  business_number_shown:
    "Your network shows your number instead of the caller's, so your agent asks callers for a number to call back on.",
  other_number_shown: "If nobody else rang you just then, your network shows another number.",
  one_arrived: "Your line may take one call at a time.",
};

export const CONCURRENCY_COPY: Record<NonNullable<ForwardedLine["concurrency_finding"]>, string> = {
  both_arrived: "Two calls at the same time both reached your agent.",
  one_arrived: "Only one of two calls at once got through.",
  not_tested: "Two calls at the same time were not tested.",
};

export const OUTCOME_COPY: Record<NonNullable<ForwardingTest["outcome"]>, { text: string; tone: NoticeTone }> = {
  arrived: { text: "The test call reached your agent.", tone: "ok" },
  not_arrived: { text: "It didn't reach your agent. Is call forwarding on?", tone: "stop" },
  answered_on_phone: { text: "You answered it, so it wasn't forwarded. Let it ring.", tone: "warn" },
  not_placed: { text: "We could not place the call. Try again soon.", tone: "stop" },
};

/** The same facts for an operator reading a client's line: the client is not "you" there. */
export const OPERATOR_COPY = {
  mode: (mode: ForwardingMode, seconds: number): string =>
    mode === "all_calls" || seconds === 0
      ? "Every call goes straight to their agent"
      : `Rings ${seconds} seconds first, then their agent answers`,
  callerId: {
    caller_shown: "Their agent sees the caller's own number.",
    business_number_shown: "It sees the client's number, so it asks callers for theirs.",
    other_number_shown: "Their agent saw a different number.",
  } satisfies typeof CALLER_ID_COPY,
  concurrency: {
    both_arrived: "Two calls at the same time both reached their agent.",
    one_arrived: "Only one of two calls at once got through.",
    not_tested: "Two calls at the same time were not tested.",
  } satisfies typeof CONCURRENCY_COPY,
  outcome: {
    arrived: "The test call reached their agent.",
    not_arrived: "It didn't reach their agent.",
    answered_on_phone: "The client answered it, so it wasn't forwarded.",
    not_placed: "We could not place the call.",
  } satisfies Record<NonNullable<ForwardingTest["outcome"]>, string>,
};

const SELF_CHECKS = {
  anyPhone: "Let the test call ring without answering. It should reach your agent after the ring time.",
  mobile: [
    "Run it again and press decline when it rings. It should reach your agent at once.",
    "Switch the phone off and run it again. If your phone still takes the call, turn Wi-Fi calling off on it.",
  ],
};

/**
 * What to try during a test, because no carrier confirms these for India. Only what this line can
 * do: a line whose every call is forwarded never rings, and a desk phone is not declined or
 * switched off.
 */
export function selfChecks(kind: LineKind, mode: ForwardingMode): string[] {
  if (mode === "all_calls") return [];
  return kind === "mobile" ? [SELF_CHECKS.anyPhone, ...SELF_CHECKS.mobile] : [SELF_CHECKS.anyPhone];
}

export const RING_TIME_INFO =
  "Phone networks take 5 to 30 seconds. Some use their own ring time; the test shows what yours does.";
