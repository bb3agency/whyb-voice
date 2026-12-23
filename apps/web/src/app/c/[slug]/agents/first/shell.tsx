"use client";

import { createContext, useContext, useEffect, useRef, type FormEvent, type ReactNode } from "react";
import { ArrowLeft, Check } from "lucide-react";

import { ActionButton, type FeedbackStatus } from "@/components/arc/feedback";
import { PageTop } from "@/components/console/pageTop";
import { Panel } from "@/components/console/panel";
import { useMediaQuery } from "@/lib/useMediaQuery";

/** True inside `GuideSheet`: the step then stands on the sheet and draws no panel of its own. */
const OnSheet = createContext(false);

/**
 * ONE SHEET FOR A STEP AND WHAT IT CHANGES: the question on white, and beside it, on the tinted
 * half, the thing the answers are building. One surface, because two boxes side by side read as two
 * unrelated cards. On a phone the side goes above the step as `narrow`.
 */
export function GuideSheet({
  side,
  sideLabel,
  narrow,
  children,
}: {
  side: ReactNode;
  sideLabel: string;
  narrow?: ReactNode;
  children: ReactNode;
}) {
  return (
    <>
      {narrow ? <div className="min-w-0 lg:hidden">{narrow}</div> : null}
      <div className="overflow-clip rounded-card border border-line bg-surface lg:grid lg:grid-cols-[minmax(0,1fr)_19rem] xl:grid-cols-[minmax(0,1fr)_23.25rem]">
        <OnSheet.Provider value>
          <section className="min-w-0 px-(--panel-x) py-(--panel-y) sm:p-6 xl:px-10 xl:py-6" aria-label="This step">
            {children}
          </section>
        </OnSheet.Provider>
        <aside className="hidden min-w-0 border-l border-line bg-brand-soft/50 lg:block" aria-label={sideLabel}>
          <div className="lg:sticky lg:top-4 lg:p-5 xl:p-7">{side}</div>
        </aside>
      </div>
    </>
  );
}

/**
 * Room under a step for its pinned bar. Less on a phone, where the bar lies over the console's menu
 * bar, whose height the page already leaves free; that menu is gone from `sm` and in a short window.
 */
const BAR_ROOM = {
  tall: "pb-20 sm:pb-40 [@media(max-height:500px)]:pb-40",
  button: "pb-8 sm:pb-28 [@media(max-height:500px)]:pb-28",
  words: "sm:pb-20 [@media(max-height:500px)]:pb-20",
} as const;

/**
 * ONE STEP OF "MEET YOUR AGENT": its question as the heading, what it needs, and its one
 * primary action, on one white panel.
 *
 * On a phone the action sits in an opaque, full-width bar pinned to the bottom, in the thumb's
 * reach, padded for the home indicator (`env(safe-area-inset-bottom)`); the form keeps
 * room under its content (`BAR_ROOM`), so the last field scrolls fully clear of it. From `lg` up the bar is NOT pinned: it closes the step, after its last
 * field, and takes its own space. A bar stuck to the window there covered the step's lower
 * fields (the language cards on "Its job" showed half-hidden under it) and its tint spanned
 * only the step's column, so on a wide screen the action is always the last thing in the
 * step instead.
 *
 * Each step is a form, so Enter in a field is the primary action. Moving to a step puts focus
 * on its heading, so a keyboard or screen-reader user starts at the question.
 *
 * The primary action carries its own state (`status`, from `useActionFeedback`): pending on
 * the button, then its tick or "Try again". `pending` is the older boolean, read as status.
 */
export function StepScreen({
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
  onCanvas = false,
  titleAside,
  titleId,
}: {
  title: string;
  hint?: ReactNode;
  children?: ReactNode;
  /** The consequence as a verb: "Build my agent", never "Next". Omitted with no `aside`: no bar. */
  primary?: ReactNode;
  onSubmit?: () => void;
  pending?: boolean;
  status?: FeedbackStatus;
  /** The primary action's words while it works ("Saving…"). */
  pendingLabel?: string;
  /** One past-tense word for the primary action's success face. */
  successLabel?: string;
  disabled?: boolean;
  /** Why the primary action must wait (a file still being read), shown under it; null when ready. */
  waitingFor?: ReactNode;
  onBack?: () => void;
  /** A second way on, beside the primary action ("Skip the rest and build"). */
  aside?: ReactNode;
  /** Where the step is within itself, above the question ("Question 2 of 3"). */
  eyebrow?: ReactNode;
  /** False when the step holds a form of its own (the voice picker), which may not sit in
   *  another: the step is then a plain block and its action a button, not a submit. */
  asForm?: boolean;
  /** The step brings panels of its own (the agent beside what is next), so it gets none here. */
  onCanvas?: boolean;
  /** Beside the question from `sm`, under its hint on a phone (the first card's language picker). */
  titleAside?: ReactNode;
  /** The heading's id, for a field the question itself names. */
  titleId?: string;
}) {
  const heading = useRef<HTMLHeadingElement>(null);
  useEffect(() => {
    heading.current?.focus({ preventScroll: true });
    // The step before may have been left from its foot: the new one is read from its heading.
    heading.current?.scrollIntoView?.({ block: "nearest" });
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
  const onSheet = useContext(OnSheet);
  const Sheet = onCanvas || onSheet ? "div" : Panel;

  return (
    <Root
      {...(asForm ? { noValidate: true, onSubmit: submit } : {})}
      className={`min-w-0 lg:pb-0! ${primary && aside ? BAR_ROOM.tall : primary ? BAR_ROOM.button : aside ? BAR_ROOM.words : ""}`}
    >
      <Sheet>
        {onBack ? <StepBack onClick={onBack} /> : null}
        {eyebrow ? <div className="mb-1">{eyebrow}</div> : null}
        <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-[minmax(0,1fr)_auto]">
          <h2
            ref={heading}
            id={titleId}
            tabIndex={-1}
            className={`min-w-0 text-balance text-title text-ink [overflow-wrap:anywhere] focus:outline-none ${onSheet ? "sm:text-page" : ""}`}
          >
            {title}
          </h2>
          {hint ? <div className="mt-1 max-w-prose text-body text-ink-muted sm:col-span-2">{hint}</div> : null}
          {titleAside ? <div className="max-sm:mt-3 sm:col-start-2 sm:row-start-1">{titleAside}</div> : null}
        </div>
        <div className="mt-5 space-y-5 empty:hidden">{children}</div>
        {primary || aside ? (
          <div className="fixed inset-x-0 bottom-0 z-sticky border-t border-line bg-surface px-4 pt-3 pb-[calc(0.75rem+env(safe-area-inset-bottom))] lg:static lg:mt-5 lg:bg-transparent lg:px-0 lg:pt-4 lg:pb-0">
            <div className="mx-auto flex max-w-xl flex-col gap-1.5 lg:mx-0 lg:max-w-none lg:flex-row lg:flex-wrap lg:items-center lg:gap-x-4">
              {primary ? (
                <ActionButton
                  type={asForm ? "submit" : "button"}
                  onClick={asForm ? undefined : go}
                  variant="primary-lg"
                  status={shown}
                  pendingLabel={pendingLabel}
                  successLabel={successLabel}
                  disabled={disabled}
                  waitingFor={waitingFor}
                  className="w-full lg:w-auto"
                >
                  {primary}
                </ActionButton>
              ) : null}
              {aside ? (
                <div className="flex flex-wrap items-center justify-center gap-x-4 lg:justify-start">{aside}</div>
              ) : null}
            </div>
          </div>
        ) : null}
      </Sheet>
    </Root>
  );
}

/**
 * The top of a guide: its name, and the way out of it. The way out is a button at the right where
 * there is room; on a phone it is a small text action on the title's own line, because a
 * full-width button there pushed the question half a screen down.
 */
export function GuideTop({
  title,
  summary,
  skip,
}: {
  title?: string;
  summary?: ReactNode;
  /** Null once there is nothing left to skip, or for someone who cannot. */
  skip: { label: string; pendingLabel: string; status: FeedbackStatus; onClick: () => void } | null;
}) {
  const phone = useMediaQuery("(max-width: 39.99rem)");
  const way = skip ? (
    <ActionButton
      variant={phone ? "text" : "secondary"}
      status={skip.status}
      pendingLabel={skip.pendingLabel}
      onClick={skip.onClick}
    >
      {skip.label}
    </ActionButton>
  ) : undefined;
  return <PageTop title={title} summary={summary} status={phone ? way : undefined} actions={phone ? undefined : way} />;
}

/** Back to the step before, at the top left of every step. */
export function StepBack({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="press -ml-2 -mt-1.5 mb-1 inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-meta font-emphasis text-ink-muted transition-colors duration-(--duration-fast) hover:bg-ink/[0.04] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
    >
      <ArrowLeft aria-hidden className="h-3.5 w-3.5" />
      Back
    </button>
  );
}

/**
 * The four steps of a guided flow ("Meet your agent", D-855; the go-live guide, D-859).
 *
 * Narrow, it is four short bars and one line naming where the owner is ("Step 3 of 4 · Hear
 * it"). Wide, every step is named: a column beside the content once `PageGrid` splits, or one row above
 * it joined by lines. The row switches on the width IT is given (a container query), not on
 * the window's: it shares its line with the screen's title and the way out, so at a laptop
 * width the window is wide while the rail is not, and four names forced into too little room
 * ran the joining lines through the labels. A finished step can be gone back to.
 */
export function StepRail({
  steps,
  current,
  onGo,
  layout = "column",
  canGo = () => true,
  skipped,
}: {
  /** Three or four steps: the narrow shape is one column per step. */
  steps: readonly { id: string; label: string }[];
  /** The step the owner is on; the number of steps once every one is done. */
  current: number;
  onGo: (step: number) => void;
  /** Wide: a column beside the content, or one row above it joined by lines, which
   *  leaves the content the width a step's cards need. */
  layout?: "column" | "row";
  /** Whether a finished step can be gone back to; a step whose work cannot be redone
   *  (the new-agent flow's first, which created the agent) is shown done, not offered. */
  canGo?: (step: number) => boolean;
  /** A step gone past with nothing done in it: it keeps its number, not a tick. */
  skipped?: string | null;
}) {
  const row = layout === "row";
  const look = row ? ROW : COLUMN;
  return (
    <nav aria-label="Steps" className={look.nav}>
      <ol className={steps.length === 3 ? look.list3 : look.list4}>
        {steps.map((entry, index) => {
          const passed = index < current && entry.id === skipped;
          const done = index < current && !passed;
          const here = index === current;
          const tile = (
            <>
              <span
                aria-hidden
                className={`grid h-7 w-7 shrink-0 place-items-center rounded-[8px] border text-meta font-semibold tabular-nums ${
                  done
                    ? "border-brand-strong bg-brand-strong text-white"
                    : here
                      ? "border-brand-strong bg-brand-soft font-semibold text-brand-strong"
                      : "border-line text-ink-faint"
                }`}
              >
                {done ? <Check className="h-3.5 w-3.5" strokeWidth={3} /> : index + 1}
              </span>
              <span
                className={`${look.label} whitespace-nowrap text-body ${here ? "font-semibold text-ink" : done ? "text-ink-muted" : "text-ink-faint"}`}
              >
                {entry.label}
              </span>
              <span className={look.srLabel}>{entry.label}</span>
            </>
          );
          return (
            <li
              key={entry.id}
              aria-current={here ? "step" : undefined}
              className={`${look.item} ${row && index > 0 ? ROW.joined : ""}`}
            >
              {row && index > 0 ? (
                <span aria-hidden className={`${ROW.line} ${done ? "bg-brand-strong" : here ? "bg-brand-bright" : "bg-line"}`} />
              ) : null}
              <span aria-hidden className={`${look.bar} h-1 rounded-full ${done ? "bg-brand-strong" : here ? "bg-brand-bright" : "bg-line"}`} />
              {done && canGo(index) ? (
                <button
                  type="button"
                  onClick={() => onGo(index)}
                  className={`press ${look.step} gap-2.5 rounded-md px-1 py-1 text-left hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11`}
                >
                  {tile}
                  <span className="sr-only">, done. Go back to it</span>
                </button>
              ) : (
                <span className={`${look.step} gap-2.5 px-1 py-1 touch:min-h-11`}>
                  {tile}
                  {done ? <span className="sr-only">, done</span> : passed ? <span className="sr-only">, skipped</span> : null}
                </span>
              )}
            </li>
          );
        })}
      </ol>
      <p className={`mt-2 text-meta text-ink-muted ${look.where}`}>
        {current < steps.length ? (
          <>
            Step {current + 1} of {steps.length} ·{" "}
            <span className="font-semibold text-ink">{steps[current].label}</span>
          </>
        ) : (
          "Every step done"
        )}
      </p>
    </nav>
  );
}

/**
 * Each shape's classes, written out whole so Tailwind finds them. The row's switch is
 * `@min-[44rem]`: four names, their tiles and three joining lines at their 1.5rem floor need
 * about 42rem, and the spare keeps a label from meeting its line.
 */
const ROW = {
  nav: "@container",
  list3: "grid grid-cols-3 gap-1.5 @min-[44rem]:-mx-1 @min-[44rem]:flex @min-[44rem]:items-center @min-[44rem]:gap-0",
  list4: "grid grid-cols-4 gap-1.5 @min-[44rem]:-mx-1 @min-[44rem]:flex @min-[44rem]:items-center @min-[44rem]:gap-0",
  item: "flex min-w-0 flex-col gap-1.5 @min-[44rem]:flex-row @min-[44rem]:items-center @min-[44rem]:gap-0",
  joined: "@min-[44rem]:flex-1",
  line: "mx-3 hidden h-px min-w-6 flex-1 @min-[44rem]:block",
  bar: "@min-[44rem]:hidden",
  step: "hidden shrink-0 items-center @min-[44rem]:flex",
  label: "hidden @min-[44rem]:inline",
  srLabel: "sr-only @min-[44rem]:hidden",
  where: "@min-[44rem]:hidden",
} as const;

const COLUMN = {
  nav: "@4xl:-mx-1",
  // `@4xl` is where `PageGrid` splits: three or four across until then, one stacked column beside.
  list3: "grid grid-cols-3 gap-1.5 @4xl:grid-cols-1 @4xl:gap-1",
  list4: "grid grid-cols-4 gap-1.5 @4xl:grid-cols-1 @4xl:gap-1",
  item: "flex min-w-0 flex-col gap-1.5 @4xl:block",
  joined: "",
  line: "",
  bar: "@4xl:hidden",
  step: "hidden w-full items-center @4xl:flex",
  label: "hidden @4xl:inline",
  srLabel: "sr-only @4xl:hidden",
  where: "@4xl:hidden",
} as const;

/** The first run's cards are the console's one choice card. */
export { ChoiceCard } from "@/components/console/choiceCards";

/**
 * A small pill choice for a list of options (trade choices, days, the extra languages). A
 * checkbox pill shows a tick when chosen, so "chosen" is not carried by colour alone
 * (WCAG 1.4.1); a radio pill is one of a set and its fill says which.
 */
export function ChipChoice({
  type,
  name,
  value,
  checked,
  onChange,
  children,
  disabled = false,
  size = "md",
}: {
  type: "radio" | "checkbox";
  name: string;
  value: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  children: ReactNode;
  disabled?: boolean;
  size?: "sm" | "md";
}) {
  return (
    <label
      className={`press inline-flex cursor-pointer select-none items-center gap-1.5 rounded-full border transition-colors duration-(--duration-fast) has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand has-[:focus-visible]:ring-offset-1 ${
        size === "sm" ? "min-h-9 px-3 text-meta touch:min-h-11" : "min-h-10 px-3.5 text-body touch:min-h-11"
      } ${
        checked
          ? "border-brand-strong bg-brand-soft font-semibold text-brand-strong"
          : "border-line bg-surface text-ink hover:border-ink/30"
      } ${disabled ? "cursor-not-allowed opacity-50" : ""}`}
    >
      <input
        type={type}
        name={name}
        value={value}
        checked={checked}
        disabled={disabled}
        onChange={(event) => onChange(event.target.checked)}
        className="sr-only"
      />
      {type === "checkbox" && checked ? <Check aria-hidden className="-ml-0.5 h-3.5 w-3.5" strokeWidth={2.5} /> : null}
      {children}
    </label>
  );
}

/** The list `TickRow` and `AgreementsTick` stand in: hairlines on the panel, no box of its own. */
export const TICK_LIST = "divide-y divide-line border-y border-line";

/**
 * ONE TICK BEFORE THE CALL: a real checkbox in a row of a single list (`TICK_LIST`), so the
 * agreements, the pledge and "this number is mine" read as one short checklist rather than
 * three tall cards. `extra` holds the row's "Read it" link, outside the label's sentence.
 */
export function TickRow({
  name,
  checked,
  onChange,
  label,
  hint,
  extra,
}: {
  name: string;
  checked: boolean;
  onChange: (checked: boolean) => void;
  label: ReactNode;
  hint?: ReactNode;
  extra?: ReactNode;
}) {
  return (
    <li className="flex items-start gap-3 py-3">
      <label className="flex min-w-0 flex-1 cursor-pointer items-start gap-3">
        <input
          type="checkbox"
          name={name}
          checked={checked}
          onChange={(event) => onChange(event.target.checked)}
          className="mt-0.5"
        />
        <span className="min-w-0">
          <span className="block text-body text-ink">{label}</span>
          {hint ? <span className="block text-meta text-ink-muted">{hint}</span> : null}
        </span>
      </label>
      {extra ? <div className="shrink-0">{extra}</div> : null}
    </li>
  );
}
