/** The agent readiness score's bands. The label is always shown in words, so the colour is never the only sign. */

import { say } from "@/lib/words/say";

export type GaugeBand = {
  /** The band applies from this score upward (inclusive). */
  from: number;
  label: string;
  tone: "danger" | "warn" | "good";
};

export const READINESS_BANDS: GaugeBand[] = [
  { from: 0, get label() { return say("Needs work"); }, tone: "danger" },
  { from: 50, get label() { return say("Nearly there"); }, tone: "warn" },
  { from: 80, get label() { return say("Well set up"); }, tone: "good" },
];
