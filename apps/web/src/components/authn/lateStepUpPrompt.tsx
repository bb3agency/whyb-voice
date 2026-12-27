"use client";

import { useSyncExternalStore } from "react";

import { dismissStepUpPrompt, readStepUpPrompt, subscribeToStepUpPrompt } from "@/lib/authn/stepUpPrompt";
import { useLatePart } from "@/lib/latePart";

const load = () => import("./stepUpPrompt").then((module) => module.StepUpPrompt);

/**
 * `StepUpPrompt` for the client console's frame, fetched after the page. If its code does not
 * arrive the ask is answered "not proved", so the action that waits for it ends with its own
 * refusal and can be pressed again.
 */
export function LateStepUpPrompt({ realm }: { realm: "admin" | "client" }) {
  const asked = useSyncExternalStore(subscribeToStepUpPrompt, readStepUpPrompt, readStepUpPrompt) !== null;
  const Prompt = useLatePart(load, asked, dismissStepUpPrompt);
  return Prompt ? <Prompt realm={realm} /> : null;
}
