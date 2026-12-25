"use client";

import Link from "next/link";
import { useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { Check } from "lucide-react";

import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { CallCard, CallLine, NOT_SAID_YET } from "@/components/onboarding/callCard";
import { OnboardingStage, QUESTION, SAID, STAGE_COLUMN, STAGE_PRIMARY, StageBar, toStageTop } from "@/components/onboarding/stage";
import { STEPS } from "@/lib/firstAgent";

import { VoiceBars } from "./VoiceBars";

/**
 * ONE STEP OF "MEET YOUR AGENT": its question as the heading, what it needs, and its one primary
 * action in the bar at the foot, where Back is too.
 *
 * Each step is a form, so Enter in a field is the primary action. Moving to a step puts focus on its
 * heading, so a keyboard or screen-reader user starts at the question.
 *
 * The primary action carries its own state (`status`, from `useActionFeedback`): pending on the
 * button, then its tick or "Try again". `pending` is the older boolean, read as status.
 */
export function GuideStep({
  title,
  hint,
  children,
  primary,
  onSubmit,
  pending = false,
  status,
  pendingLabel,
  successLabel = "Saved",
  disabled = false,
  waitingFor = null,
  onBack,
  aside,
  eyebrow,
  asForm = true,
  titleId,
}: {
  title: string;
  hint?: ReactNode;
  children?: ReactNode;
  /** The consequence as a verb. Omitted with nothing else for the bar: no bar. */
  primary?: ReactNode;
  onSubmit?: () => void;
  pending?: boolean;
  status?: FeedbackStatus;
  /** The primary action's words while it works ("Saving…"). */
  pendingLabel?: string;
  /** One past-tense word for the primary action's success face. */
  successLabel?: string;
  disabled?: boolean;
  /** Why the primary action must wait (a file still being read), shown beside it; null when ready. */
  waitingFor?: ReactNode;
  onBack?: () => void;
  /** What else can be done, beside the primary action ("Skip this question"). */
  aside?: ReactNode;
  /** Where the step is within itself, above the question ("Question 2 of 3"). */
  eyebrow?: ReactNode;
  /** False when the step holds a form of its own (the voice picker), which may not sit in another:
   *  the step is then a plain block and its action a button, not a submit. */
  asForm?: boolean;
  /** The heading's id, for a field the question itself names. */
  titleId?: string;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    toStageTop(heading.current);
  }, [title]);

  const shown: FeedbackStatus = status ?? (pending ? "pending" : "idle");
  const go = () => {
    if (shown !== "pending" && !disabled && waitingFor === null) onSubmit?.();
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    go();
  };
  const Root = asForm ? "form" : "div";
  return (
    <Root {...(asForm ? { noValidate: true, onSubmit: submit } : {})} className="flex min-w-0 grow flex-col">
      <div className={`${STAGE_COLUMN} grow pt-8 pb-8 lg:pt-9`}>
        {eyebrow ? <div className="mb-2">{eyebrow}</div> : null}
        <h2 ref={heading} id={titleId} tabIndex={-1} className={QUESTION}>
          {title}
        </h2>
        {hint ? <div className={`mt-2 ${SAID}`}>{hint}</div> : null}
        <div className="mt-7 space-y-7 empty:hidden">{children}</div>
      </div>
      {primary || aside || onBack ? (
        <StageBar
          onBack={onBack}
          primary={
            primary ? (
              <ActionButton
                type={asForm ? "submit" : "button"}
                onClick={asForm ? undefined : go}
                variant="primary-lg"
                status={shown}
                pendingLabel={pendingLabel}
                successLabel={successLabel}
                disabled={disabled}
                waitingFor={waitingFor}
                className={STAGE_PRIMARY}
              >
                {primary}
              </ActionButton>
            ) : null
          }
        >
          {aside ? (
            <div className="flex flex-wrap items-center gap-x-5 max-sm:w-full max-sm:justify-center [&_button]:text-base [&_a]:text-base">{aside}</div>
          ) : null}
        </StageBar>
      ) : null}
    </Root>
  );
}

/** Something to say where a step would be: a refusal, a failed read, the wait. */
export function GuideNote({ children }: { children: ReactNode }) {
  return <div className={`${STAGE_COLUMN} grow pt-8 pb-8 lg:pt-9`}>{children}</div>;
}

/**
 * The three steps as three lengths of one line, each named. A finished one can be gone back to. What
 * the lengths and colours say is said in words for a screen reader.
 */
export function GuideRail({ current, onGo }: { current: number; onGo: (step: number) => void }) {
  return (
    <nav aria-label="Steps">
      <ol className="grid grid-cols-[1fr_1.2fr_0.8fr] gap-1.5 sm:grid-cols-3">
        {STEPS.map((step, index) => {
          const done = index < current;
          const here = index === current;
          const inside = (
            <>
              <span
                aria-hidden
                className={`block h-1 rounded-full transition-colors duration-(--duration-base) ${done ? "bg-action" : here ? "bg-brand" : "bg-line"}`}
              />
              <span
                className={`mt-2 block text-sm leading-5 whitespace-nowrap max-[22rem]:text-[0.8125rem] ${here ? "font-emphasis text-ink" : "text-ink-muted"}`}
              >
                {step.label}
              </span>
            </>
          );
          return (
            <li key={step.id} aria-current={here ? "step" : undefined} className="min-w-0">
              {done ? (
                <button
                  type="button"
                  onClick={() => onGo(index)}
                  className="group block w-full rounded-sm text-left hover:[&>span:last-of-type]:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:pb-3"
                >
                  {inside}
                  <span className="sr-only">, done. Go back to it</span>
                </button>
              ) : (
                inside
              )}
            </li>
          );
        })}
      </ol>
      <p className="sr-only">
        Step {current + 1} of {STEPS.length} · {STEPS[current]?.label}
      </p>
    </nav>
  );
}

const BAR = "block rounded-full bg-ink/[0.06] motion-safe:animate-pulse";

/**
 * The guide while it opens: the same stage with its card still blank, so the light and the card stand
 * where they will stand and nothing is swapped when the first step arrives. Reads no session.
 */
export function GuideOpening({ label = "Getting your agent ready…" }: { label?: string }) {
  const name = "Your agent";
  const status = "Not on calls yet";
  return (
    <OnboardingStage
      title="Meet your agent"
      light="festival"
      sideLabel={name}
      side={
        <CallCard name={name} status={status} strip={<VoiceBars flat bars={60} className="h-10" />}>
          <p className={NOT_SAID_YET}>Its first words come from your answers.</p>
        </CallCard>
      }
      narrow={<CallLine name={name} status={status} strip={<VoiceBars flat bars={13} className="h-9" />} />}
    >
      <GuideNote>
        <div role="status">
          <span className="sr-only">{label}</span>
          <div aria-hidden className="space-y-4">
            <span className={`h-1 w-full ${BAR}`} />
            <span className={`mt-10 h-8 w-3/4 ${BAR}`} />
            <span className={`h-4 w-1/2 ${BAR}`} />
            <span className={`h-32 w-full rounded-2xl! ${BAR}`} />
          </div>
        </div>
      </GuideNote>
    </OnboardingStage>
  );
}

/** A way out of the guide for someone who has nothing to skip. */
export function LeaveGuide({ to }: { to: string }) {
  return (
    <Link
      href={to}
      className="press button-words inline-flex min-h-11 items-center rounded-full border border-line px-4 text-base font-emphasis text-ink hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
    >
      Go to Dashboard
    </Link>
  );
}

/** A tick in a circle, or the empty circle where it will be. */
export function DoneMark({ done, working = false }: { done: boolean; working?: boolean }) {
  if (done)
    return (
      <span aria-hidden className="grid size-6 shrink-0 place-items-center rounded-full bg-action text-on-action">
        <Check className="size-4" strokeWidth={3} />
      </span>
    );
  return (
    <span
      aria-hidden
      className={`block size-6 shrink-0 rounded-full border-2 ${working ? "border-line border-t-brand motion-safe:animate-spin" : "border-ink-faint/60"}`}
    />
  );
}
