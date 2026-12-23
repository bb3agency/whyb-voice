"use client";

import { useEffect, useId, useRef, useState, type FormEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { X } from "lucide-react";

import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { FIELD_NOTE, PRIMARY_BUTTON } from "@/components/ui";

import { useInDrawer } from "./drawer";
import { useUnderPageTop } from "./pageTop";

export type FlowStep = {
  id: string;
  /** The question this step asks, as a heading: "Who should this agent call?" */
  title: string;
  /** One short line under the title, if the question needs it. */
  hint?: ReactNode;
  content: ReactNode;
  /**
   * Runs when the reader presses Next: `null` moves on. A sentence saying what to fix is drawn
   * under the field it is about, which is marked and takes focus: the first one the step itself
   * marks `aria-invalid`, else the first outside its own limits, else the first still empty. With no such field it stands at the foot of
   * the step. `false` when the field already says it in its own words.
   */
  validate?: () => string | false | null;
};

type TextField = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

function fieldToFix(step: HTMLElement | null): HTMLElement | null {
  if (!step) return null;
  const marked = step.querySelector<HTMLElement>('[aria-invalid="true"]');
  if (marked) return marked;
  const typed = step.querySelectorAll<TextField>(
    "input:not([type=checkbox], [type=radio], [type=file], [type=hidden]), select, textarea",
  );
  const open = [...typed].filter((field) => !field.disabled);
  // The field's own limits (`required`, `minLength`, `max`) before a blank one, which may be optional.
  return open.find((field) => !field.validity.valid) ?? open.find((field) => field.value.trim() === "") ?? null;
}

const EDGE = "px-4 sm:px-(--panel-x,1.25rem)";

/**
 * A SHORT CREATE FLOW, ONE QUESTION AT A TIME: progress, Back and Next, a check before
 * each step is left, and a review step at the end whose button does the work.
 *
 * - Each step is a `<form>`, so Enter in a field is Next (and Submit on the last step).
 * - Moving between steps puts focus on the new step's heading, so a keyboard or
 *   screen-reader user starts at the question; a refused Next puts it on the field to fix
 *   and announces the reason (`role="alert"`).
 * - The flow draws its own name only where nothing else does: under a page's title or in a
 *   `Drawer` the head is the step count alone, and in a drawer there is no frame either.
 * - On a phone the flow is full screen with the actions pinned to the bottom. That needs
 *   a way out, so it applies only when `onCancel` is given; without one the flow renders
 *   in place at every width.
 * - Nothing here talks to the server: `onSubmit` is the caller's mutation, `status` its
 *   `useActionFeedback` state (shown on the submit button: pending, the tick, "Try again")
 *   and `error` its refusal, rendered above the buttons in the caller's (server's) words.
 */
export function StepFlow({
  label,
  steps,
  review,
  submitLabel,
  pendingLabel = "Saving…",
  onSubmit,
  pending = false,
  status,
  error,
  onCancel,
  cancelLabel = "Cancel",
  counted = true,
  className = "",
}: {
  /** What is being created: "New campaign". Names the flow and its progress bar. */
  label: string;
  steps: FlowStep[];
  /** The last step: what will be created, read back before the button that creates it. */
  review: { title?: string; content: ReactNode };
  /** The consequence as a verb: "Create campaign", never "Submit". */
  submitLabel: string;
  /** The button's words while it works: "Building…". */
  pendingLabel?: string;
  onSubmit: () => void;
  /** Read only when `status` is not given: `true` is the pending face. */
  pending?: boolean;
  status?: FeedbackStatus;
  error?: ReactNode;
  onCancel?: () => void;
  cancelLabel?: string;
  /** False where the page counts the steps itself: the bar alone then says how far along this is. */
  counted?: boolean;
  className?: string;
}) {
  const all = [...steps, { id: "__review", title: review.title ?? "Check and confirm", content: review.content }];
  const [index, setIndex] = useState(0);
  // `at` counts the refusals, so the same sentence twice still sends focus back to its field.
  const [refusal, setRefusal] = useState<{ words: string | false; at: number } | null>(null);
  const [under, setUnder] = useState<HTMLElement | null>(null);
  const refusalId = useId();
  const body = useRef<HTMLDivElement>(null);
  const inDrawer = useInDrawer();
  const named = useUnderPageTop() || inDrawer;
  const headingRef = useRef<HTMLHeadingElement>(null);
  const moved = useRef(false);
  const step = all[index];
  const last = index === all.length - 1;
  const fullScreen = onCancel !== undefined;
  const shown: FeedbackStatus = status ?? (pending ? "pending" : "idle");
  const busy = shown === "pending";

  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    headingRef.current?.focus();
  }, [index]);

  useEffect(() => {
    if (!refusal) return;
    const field = fieldToFix(body.current);
    if (!field) return;
    field.focus();
    if (refusal.words === false) return;
    setUnder(field.parentElement);
    const was = { invalid: field.getAttribute("aria-invalid"), says: field.getAttribute("aria-describedby") };
    field.setAttribute("aria-invalid", "true");
    field.setAttribute("aria-describedby", [was.says, refusalId].filter(Boolean).join(" "));
    return () => {
      setUnder(null);
      const put = (name: string, value: string | null) =>
        value === null ? field.removeAttribute(name) : field.setAttribute(name, value);
      put("aria-describedby", was.says);
      // One the step marks itself is the step's to clear.
      if (was.invalid !== "true") put("aria-invalid", was.invalid);
    };
  }, [refusal, refusalId]);

  const go = (to: number) => {
    moved.current = true;
    setRefusal(null);
    setIndex(to);
  };

  const next = (event: FormEvent) => {
    event.preventDefault();
    if (last) {
      if (!busy) onSubmit();
      return;
    }
    const problem = steps[index]?.validate?.() ?? null;
    if (problem !== null) {
      setRefusal((was) => ({ words: problem, at: (was?.at ?? 0) + 1 }));
      return;
    }
    go(index + 1);
  };

  const said = refusal?.words ? (
    <span id={refusalId} role="alert" className={`mt-1 block font-emphasis text-danger ${FIELD_NOTE}`}>
      {refusal.words}
    </span>
  ) : null;

  const pct = Math.round(((index + 1) / all.length) * 100);
  const bar = (
    <div
      className="h-full origin-left bg-brand transition-transform duration-(--duration-base) ease-out motion-reduce:transition-none"
      style={{ transform: `scaleX(${pct / 100})` }}
    />
  );

  return (
    <div
      className={`${
        fullScreen
          ? "fixed inset-0 z-drawer flex flex-col overflow-y-auto bg-surface sm:static sm:z-auto sm:overflow-visible"
          : ""
      } ${inDrawer ? "-mb-4 flex min-h-[calc(100%+1rem)] flex-col" : "sm:rounded-card sm:border sm:border-line sm:bg-surface"} ${className}`}
    >
      <div
        className={`flex items-center justify-between gap-3 border-b border-line ${inDrawer ? "pb-2" : `${EDGE} py-3`} ${counted ? "" : "sm:border-b-0 sm:pb-0"}`}
      >
        {/* With no words over it, the bar stands beside the cross. */}
        {counted ? null : (
          <div aria-hidden className="hidden h-1 flex-1 overflow-hidden rounded-full bg-ink/[0.06] sm:block">
            {bar}
          </div>
        )}
        <div className={`min-w-0 ${counted ? "" : "sm:hidden"}`}>
          {/* Full screen on a phone it covers the page's title. */}
          {named && !fullScreen ? null : (
            <p className={`break-words text-body font-semibold text-ink ${named ? "sm:hidden" : ""}`}>{label}</p>
          )}
          {/* Full screen on a phone it covers the page's own count too. */}
          {counted || fullScreen ? (
            <p className="text-meta tabular-nums text-ink-muted">
              Step {index + 1} of {all.length}
            </p>
          ) : null}
        </div>
        {onCancel && (
          <button
            type="button"
            onClick={onCancel}
            aria-label={cancelLabel}
            className="press -my-1 -mr-3 flex h-9 w-9 items-center justify-center rounded-md text-ink-muted hover:bg-ink/[0.05] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand touch:-mr-4 touch:h-11 touch:w-11"
          >
            <X aria-hidden className="h-4 w-4" />
          </button>
        )}
      </div>
      <div
        role="progressbar"
        aria-label={`${label}: step ${index + 1} of ${all.length}`}
        aria-valuemin={1}
        aria-valuemax={all.length}
        aria-valuenow={index + 1}
        className={`h-0.5 bg-ink/[0.06] ${counted ? "" : "sm:sr-only"}`}
      >
        {bar}
      </div>

      <form noValidate onSubmit={next} className="flex flex-1 flex-col">
        {/* The next words typed answer the refusal. */}
        <div
          key={step.id}
          ref={body}
          onChange={() => setRefusal(null)}
          className={`settings-enter flex-1 space-y-4 ${inDrawer ? "py-4" : `${EDGE} py-5`}`}
        >
          <div>
            <h2 ref={headingRef} tabIndex={-1} className="text-heading text-ink focus-visible:outline-none">
              {step.title}
            </h2>
            {"hint" in step && step.hint ? (
              <p className="mt-1 text-body text-ink-muted">{step.hint}</p>
            ) : null}
          </div>
          {step.content}
          {under && said ? createPortal(said, under) : said}
          {last && error}
        </div>
        <div
          className={`flex items-center justify-between gap-3 border-t border-line bg-surface py-3 ${
            // On a phone the buttons share the width, as at the foot of every drawer.
            inDrawer ? "max-sm:gap-2 max-sm:[&>button]:flex-auto sticky -bottom-4 -mx-4 px-4 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:-mx-5 sm:px-5 sm:pb-3" : `${EDGE} sm:rounded-b-card`
          } ${fullScreen && !inDrawer ? "sticky bottom-0 pb-[calc(0.75rem+env(safe-area-inset-bottom,0px))] sm:static sm:pb-3" : ""}`}
        >
          {index > 0 ? (
            <ActionButton variant="secondary" onClick={() => go(index - 1)} disabled={busy}>
              Back
            </ActionButton>
          ) : (
            <span className="max-sm:hidden" />
          )}
          {last ? (
            <ActionButton type="submit" status={shown} pendingLabel={pendingLabel}>
              {submitLabel}
            </ActionButton>
          ) : (
            <button type="submit" className={`${PRIMARY_BUTTON} min-w-24`}>
              Next
            </button>
          )}
        </div>
      </form>
    </div>
  );
}
