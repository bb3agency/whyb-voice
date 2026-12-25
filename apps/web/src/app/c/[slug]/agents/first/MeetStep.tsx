"use client";

import type { ComponentProps, ReactNode } from "react";

import { StageSide } from "@/components/onboarding/stage";
import { useMediaQuery } from "@/lib/useMediaQuery";

import { GuideStep } from "./guide";

/** The light stands beside the step from here up (`lg`), and over it under that. */
const WIDE = "(min-width: 64rem)";

export function useBeside(): boolean {
  return useMediaQuery(WIDE);
}

/**
 * A STEP WHOSE SUBJECT IS THE AGENT ITSELF, talking, on a call, or done with one: that card stands on
 * the light in place of the one taking shape, and what the owner reads and does stands beside it.
 */
export function MeetStep({ side, ...step }: ComponentProps<typeof GuideStep> & { side: ReactNode }) {
  return (
    <>
      <StageSide>{side}</StageSide>
      <GuideStep {...step} />
    </>
  );
}
