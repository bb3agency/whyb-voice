"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

import { Panel } from "@/components/console/panel";
import { SECONDARY_BUTTON } from "@/components/ui";

import { StepRail } from "../first/shell";

/**
 * THE NEW-AGENT FLOW'S FRAME: the steps' rail, and one step's heading, body and actions.
 *
 * Accessibility follows the stepper guidance we checked (customer.io Pluma stepper,
 * https://pluma.customer.io/components/stepper/accessibility; GOV.UK question pages,
 * https://design-system.service.gov.uk/patterns/question-pages, read 4 Nov 2026): the current
 * step is `aria-current="step"` in an ordered list with "Step n of 3" in words (`StepRail`),
 * each step is one question as its heading with the way on below it, and
 * focus moves to that heading when the step changes, so a keyboard or screen-reader user starts at the question.
 *
 * Unlike `StepScreen` (`../first/shell`), a step here is not one `<form>`: the Voice
 * step holds the agent tab's own form, which cannot nest inside another.
 */

export const NEW_AGENT_STEPS = [
  { id: "name", label: "Name" },
  { id: "voice", label: "Voice" },
  { id: "job", label: "Job" },
] as const;

/** The rail. Step 1 created the agent, so it is shown done and is never gone back to. */
export function NewAgentRail({ current, voiceless = false }: { current: number; voiceless?: boolean }) {
  return (
    <StepRail
      steps={NEW_AGENT_STEPS}
      current={current}
      onGo={() => undefined}
      canGo={() => false}
      skipped={voiceless ? "voice" : null}
    />
  );
}

export function SetupStep({
  title,
  hint,
  actions,
  children,
}: {
  title: string;
  hint?: ReactNode;
  /** The way on: the primary action first, then Skip. */
  actions: ReactNode;
  children?: ReactNode;
}) {
  const id = useId();
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
  }, [title]);

  return (
    <Panel>
      <section aria-labelledby={id} className="min-w-0">
        <h2
          id={id}
          ref={heading}
          tabIndex={-1}
          className="text-balance text-title text-ink focus:outline-none"
        >
          {title}
        </h2>
        {hint ? <p className="mt-1 max-w-prose text-body text-ink-muted">{hint}</p> : null}
        {children ? <div className="mt-5 space-y-5">{children}</div> : null}
        <div className="mt-5 flex flex-wrap items-center gap-3 border-t border-line pt-4">{actions}</div>
      </section>
    </Panel>
  );
}

/** Skip: on to the next step, nothing saved. Everything stays changeable on the agent's tabs. */
export function SkipButton({ onSkip, label = "Skip" }: { onSkip: () => void; label?: string }) {
  return (
    <button type="button" onClick={onSkip} className={SECONDARY_BUTTON}>
      {label}
    </button>
  );
}
