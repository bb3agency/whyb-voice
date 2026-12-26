"use client";

import { useEffect, useId, useRef, type ReactNode } from "react";

import { Panel } from "@/components/console/panel";
import { SECONDARY_BUTTON } from "@/components/ui";

import { Check } from "lucide-react";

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

/** The three steps, beside the page's name. Step 1 created the agent, so none is ever gone back to. */
export function NewAgentRail({ current, voiceless = false }: { current: number; voiceless?: boolean }) {
  return (
    <nav aria-label="Steps">
      <ol className="flex flex-wrap gap-2">
        {NEW_AGENT_STEPS.map((step, index) => {
          const here = index === current;
          // Gone past with nothing chosen in it: it keeps its number, not a tick.
          const skipped = index < current && voiceless && step.id === "voice";
          const done = index < current && !skipped;
          return (
            <li
              key={step.id}
              aria-current={here ? "step" : undefined}
              className={`inline-flex min-h-9 items-center gap-1.5 rounded-[0.625rem] px-3 text-body ${
                here
                  ? "bg-brand-soft font-semibold text-brand-strong"
                  : `ring-1 ring-line ring-inset ${done ? "text-ink" : "text-ink-muted"}`
              }`}
            >
              <span className="sr-only">
                Step {index + 1} of {NEW_AGENT_STEPS.length}
                {done ? ", done" : skipped ? ", skipped" : ""}:{" "}
              </span>
              <span aria-hidden className="tabular-nums">
                {done ? <Check className="h-3.5 w-3.5 text-brand-strong" strokeWidth={2.5} /> : index + 1}
              </span>
              {step.label}
            </li>
          );
        })}
      </ol>
    </nav>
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
