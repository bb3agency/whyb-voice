"use client";

/**
 * The kit's button that says how its press is going. Apart from `feedback.tsx`, whose hooks
 * are for a page that saves things, because the failure screen on every page draws one.
 */

import {
  Children,
  Fragment,
  forwardRef,
  isValidElement,
  useCallback,
  useContext,
  useEffect,
  useId,
  useRef,
  useState,
  useSyncExternalStore,
  type ButtonHTMLAttributes,
  type ReactNode,
} from "react";
import { QueryClientContext } from "@tanstack/react-query";
import { Check, LoaderCircle, RotateCcw } from "lucide-react";
import clsx from "clsx";

import { TEXT_ACTION } from "@/components/console/textAction";
import {
  DANGER_BUTTON,
  PRIMARY_BUTTON,
  PRIMARY_BUTTON_LG,
  PRIMARY_BUTTON_SM,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
} from "@/components/controls";
import { readStepUpPrompt, subscribeToStepUpPrompt } from "@/lib/authn/stepUpPrompt";
import { lookup } from "@/lib/lookup";
import { say, wordsInForce } from "@/lib/words/say";

import { useSaidByToast } from "./toastStore";

/**
 * `error`: it did not go through, and pressing again may work. `refused`: it did not go
 * through and the server calls that final, so the button keeps its own label and never says
 * "Try again". The hooks decide which (`retryCanCure`), so no screen has to pass it on.
 */
export type FeedbackStatus = "idle" | "pending" | "success" | "error" | "refused";

export function hasFailed(status: FeedbackStatus): boolean {
  return status === "error" || status === "refused";
}

const VARIANT = {
  primary: PRIMARY_BUTTON,
  "primary-lg": PRIMARY_BUTTON_LG,
  "primary-sm": PRIMARY_BUTTON_SM,
  secondary: SECONDARY_BUTTON,
  "secondary-sm": SECONDARY_BUTTON_SM,
  danger: DANGER_BUTTON,
  /** A link-weight action beside a primary one ("Skip the questions and build"). */
  text: TEXT_ACTION,
} as const;

export type ActionButtonVariant = keyof typeof VARIANT;

export type ActionButtonProps = Omit<ButtonHTMLAttributes<HTMLButtonElement>, "children"> & {
  /** The idle label: the action, as a verb ("Save changes"). Also the accessible name. */
  children: ReactNode;
  /** From `useActionFeedback(...).status` or `useAsyncAction(...).status`. */
  status?: FeedbackStatus;
  /** What the face says while it works. Default: the label's own verb under way ("Send invite", "Sending…"), else the label. */
  pendingLabel?: ReactNode;
  /** One past-tense word or two: "Saved", "Sent", "Copied". */
  successLabel?: ReactNode;
  /** Default "Try again": the failure's words are in the toast or the inline notice. */
  errorLabel?: ReactNode;
  /**
   * False for a refusal another press cannot cure (a script too long, a rule broken): the
   * error face then keeps the button's own label and drops the retry arrow, since "Try again"
   * on it reads as an instruction to press again. The `refused` status says the same; this is
   * for a caller whose status comes from somewhere else.
   */
  retryable?: boolean;
  variant?: ActionButtonVariant;
  /** Why it cannot be pressed yet, in one short line; null or omitted when it can. */
  waitingFor?: ReactNode;
};

/**
 * A picture of a state, laid over the label without taking room. Words that do not fit beside the
 * icon wrap onto a second line, which the one-line box hides, so the icon stands alone.
 */
function Face({
  shown,
  icon,
  words,
}: {
  shown: boolean;
  icon: ReactNode;
  /** Null or empty for the icon alone. */
  words: ReactNode;
}) {
  return (
    <span
      aria-hidden
      className={clsx(
        // 6px into the padding on each side, so that more words fit.
        "pointer-events-none absolute -inset-x-1.5 top-1/2 flex h-[1lh] -translate-y-1/2 flex-wrap content-start justify-center overflow-hidden motion-safe:transition-opacity motion-safe:duration-(--duration-fast)",
        shown ? "opacity-100" : "opacity-0",
      )}
    >
      <span className="inline-flex h-[1lh] items-center">{icon}</span>
      {words !== null && words !== "" && (
        // The state's icon stands in for the label's own, never beside it.
        <span className="inline-flex h-[1lh] items-center gap-2 whitespace-nowrap pl-2 [&>svg]:hidden">
          {words}
        </span>
      )}
    </span>
  );
}

/** A plain word for what is under way ends in "…", whoever wrote it. A time ("About 2 min") does not. */
function underWay(label: ReactNode): ReactNode {
  return typeof label === "string" && /^[^\d]*[a-z]$/i.test(label) ? `${label}…` : label;
}

/** What the first word of a button becomes while it works. */
const DOING: Record<string, string> = {
  accept: "Accepting", add: "Adding", approve: "Approving", archive: "Archiving", ask: "Asking", book: "Booking",
  build: "Building", buy: "Buying", call: "Calling", cancel: "Cancelling", change: "Changing", check: "Checking",
  close: "Closing", confirm: "Confirming", connect: "Connecting", copy: "Copying", create: "Creating",
  delete: "Deleting", disconnect: "Disconnecting", discard: "Discarding", dismiss: "Dismissing",
  download: "Downloading", end: "Ending", export: "Exporting", import: "Importing", invite: "Inviting",
  move: "Moving", pause: "Pausing", post: "Posting", publish: "Publishing", record: "Recording",
  refresh: "Refreshing", remove: "Removing", rename: "Renaming", request: "Requesting", restore: "Restoring",
  resume: "Resuming", save: "Saving", schedule: "Scheduling", send: "Sending", skip: "Skipping", start: "Starting",
  stop: "Stopping", submit: "Submitting", switch: "Switching", test: "Testing", undo: "Undoing", update: "Updating",
  upload: "Uploading", verify: "Verifying",
};

/** The words of a button at work whose screen gave none: "Send invite" says "Sending…". */
function doing(label: ReactNode): ReactNode {
  const words = Children.toArray(label).find((part) => typeof part === "string" && part.trim() !== "");
  const verb = typeof words === "string" ? (words.trim().split(/\s+/)[0] ?? "").toLowerCase() : "";
  const under = lookup(DOING, verb);
  if (under !== undefined) return `${under}…`;
  // A Telugu label ends with its verb and joins it to what it acts on, so no first word tells it.
  return verb !== "" && wordsInForce() ? say("Working…") : label;
}

/** An icon and nothing else: the button stays an icon in every state. */
function isIconOnly(label: ReactNode): boolean {
  const parts = Children.toArray(label);
  const only = parts.length === 1 ? parts[0] : null;
  return isValidElement<{ children?: ReactNode }>(only) && only.type !== Fragment && only.props.children === undefined;
}

/** Beyond this many characters a label does not fit a phone on one line, so it may wrap. Usually it
 *  carries a name ("Credit ₹5,000 to <client>"), which can be of any length. */
const ONE_LINE_CHARS = 36;

function isLong(label: ReactNode): boolean {
  return (
    Children.toArray(label).reduce<number>(
      (total, part) => total + (typeof part === "string" || typeof part === "number" ? String(part).length : 0),
      0,
    ) > ONE_LINE_CHARS
  );
}

/** Longer than a started action takes to show on its button, shorter than anybody's second thought. */
const DRAWN_WITHIN_MS = 100;

/** The greyed look of a button that is waiting (`waitingFor`), per variant. The button classes
 *  grey only `:disabled`, and a waiting button is not `disabled`, so it is drawn here; `!`
 *  beats their `[&:not(:disabled)]:hover` fill. */
const WAITING_LOOK: Record<ActionButtonVariant, string> = {
  primary: "cursor-not-allowed bg-ink/[0.08]! text-ink-faint! shadow-none!",
  "primary-lg": "cursor-not-allowed bg-ink/[0.08]! text-ink-faint! shadow-none!",
  "primary-sm": "cursor-not-allowed bg-ink/[0.08]! text-ink-faint! shadow-none!",
  secondary: "cursor-not-allowed bg-ink/[0.04]! text-ink-faint! shadow-none!",
  "secondary-sm": "cursor-not-allowed bg-ink/[0.04]! text-ink-faint! shadow-none!",
  danger: "cursor-not-allowed bg-ink/[0.08]! text-ink-faint! shadow-none!",
  text: "cursor-not-allowed bg-transparent! text-ink-faint!",
};

/**
 * A button that carries its own action's state.
 *
 * THE ONE CONVENTION FOR A BUTTON THAT CANNOT BE PRESSED YET (founder, 1 Nov 2026: "buttons
 * should stay greyed out and only come back to clickable once that process is done"):
 *
 * - Its own action is in flight: `status="pending"`. It shows it is working and ignores presses.
 * - Something it needs is still happening (a file being read, words being heard, a job
 *   running): `waitingFor="Waiting for your file to be read."`. It is greyed, ignores
 *   presses (a form's Enter too, since implicit submission is this button's click), and the
 *   reason is drawn as one visible line after it and tied to it by `aria-describedby`. Pass
 *   null when ready and it comes back by itself; the screen's own refresh drives that.
 * - A link styled as a button that is not open yet is this same button with `waitingFor` and
 *   no `onClick`, rendered in the link's place: an `<a>` cannot be disabled.
 *
 * Both use `aria-disabled`, never `disabled`: the control stays in the tab order, so a
 * keyboard or screen-reader user finds it and hears why it is unavailable, and focus is not
 * lost from a button the person just pressed. A natively `disabled` button is skipped by Tab
 * and its reason goes unheard (WAI-ARIA APG, "Focusability of disabled controls",
 * https://www.w3.org/WAI/ARIA/apg/practices/keyboard-interface/#focusabilityofdisabledcontrols;
 * MDN aria-disabled, which notes the press must then be blocked in script,
 * https://developer.mozilla.org/en-US/docs/Web/Accessibility/ARIA/Reference/Attributes/aria-disabled).
 * Native `disabled` is left for three narrower cases: a choice that cannot apply here (a
 * built agent's locked language), a save whose reason is already printed at the field being
 * edited ("1 character too long"), and a secondary control held for the moment the screen's
 * pressed button is working (that button carries the explanation). Never lock forever: a
 * failed dependency sets `waitingFor` back to null and shows its own way out (Remove, Try
 * again).
 */
export const ActionButton = forwardRef<HTMLButtonElement, ActionButtonProps>(function ActionButton(
  {
    children,
    status: given,
    pendingLabel,
    successLabel = say("Done"),
    errorLabel,
    retryable: mayRetry = true,
    variant = "primary",
    className,
    type = "button",
    disabled,
    onClick,
    onFocus,
    onBlur,
    waitingFor = null,
    "aria-describedby": describedBy,
    ...props
  },
  ref,
) {
  const reasonId = useId();
  const [focused, setFocused] = useState(false);
  const status = given ?? "idle";
  // While the code for it is being typed its request has not gone, so "Refunding…" would be untrue.
  // The prompt's own button is drawn with the prompt already open, and really is working.
  const codeAsked = useSyncExternalStore(subscribeToStepUpPrompt, readStepUpPrompt, () => null) !== null;
  const [inPrompt] = useState(() => readStepUpPrompt() !== null);
  // A press that started something stands until the button has drawn it. The mutation's `pending`
  // arrives a moment after the press, and a double-click in that moment sent the same thing twice.
  const mutations = useContext(QueryClientContext);
  const pressed = useRef<number | null>(null);
  const release = useCallback(() => {
    if (pressed.current !== null) window.clearTimeout(pressed.current);
    pressed.current = null;
  }, []);
  useEffect(release, [given, release]);
  const [used, setUsed] = useState(status !== "idle");
  if (!used && status !== "idle") setUsed(true);
  const failed = hasFailed(status);
  const retryable = mayRetry && status !== "refused";
  const wrap = isLong(children);
  const busy = status === "pending";
  // The browser takes focus away from a button that turns `disabled` under it, which drops a
  // keyboard user at the top of the page. While it holds focus it is greyed the waiting way.
  const held = Boolean(disabled) && focused;
  const hasReason = waitingFor !== null && waitingFor !== false;
  const waiting = (hasReason || held) && !busy;
  const iconOnly = isIconOnly(children);
  // Under a refusal another press cannot cure the button keeps its own words.
  const labelShown = status === "idle" || (failed && !retryable);
  // When the button came to its outcome: a message about it says it to a screen reader instead.
  const outcome = status === "success" || failed;
  const since = useRef<{ status: FeedbackStatus; at: number } | null>(null);
  if (!outcome) since.current = null;
  else if (since.current?.status !== status) since.current = { status, at: Date.now() };
  const saidByToast = useSaidByToast(since.current?.at ?? null, failed);
  const spoken = busy
    ? say("Working")
    : saidByToast
      ? ""
      : status === "success"
        ? typeof successLabel === "string"
          ? successLabel
          : say("Done")
        : failed
          ? say("Did not work")
          : "";
  return (
    <>
    {/* Outside the button, so the status words never join its accessible name; before it, so that in a
        stack spaced with `space-y-*` the button is the last child and takes no margin under itself. */}
    <span role="status" className="sr-only">
      {spoken}
    </span>
    <button
      ref={ref}
      type={type}
      disabled={disabled && !held}
      aria-disabled={busy || waiting || undefined}
      aria-busy={busy || undefined}
      aria-describedby={clsx(describedBy, hasReason && !busy && reasonId) || undefined}
      data-status={status}
      data-waiting={waiting || undefined}
      onClick={(event) => {
        if (busy || waiting || held || pressed.current !== null) {
          event.preventDefault();
          return;
        }
        const before = mutations?.isMutating() ?? 0;
        // Asked once the whole press is over: a submit button's form is handled after this.
        pressed.current = window.setTimeout(() => {
          if ((mutations?.isMutating() ?? 0) > before) pressed.current = window.setTimeout(release, DRAWN_WITHIN_MS);
          else release();
        }, 0);
        onClick?.(event);
      }}
      onFocus={(event) => {
        setFocused(true);
        onFocus?.(event);
      }}
      onBlur={(event) => {
        setFocused(false);
        onBlur?.(event);
      }}
      className={clsx(
        VARIANT[variant],
        "relative justify-center",
        // A text action hangs 8px past its column on each side; at 100% it lost those 16px.
        variant === "text" ? "max-w-[calc(100%+1rem)]" : "max-w-full",
        busy && "cursor-progress",
        waiting && WAITING_LOOK[variant],
        // On a filled button a red edge is lost on the colour, and the refusal beside it says more.
        failed && variant.startsWith("secondary") && "ring-1 ring-danger/50",
        className,
      )}
      {...props}
    >
      <span className="relative inline-flex min-w-0 max-w-full grow items-center justify-center gap-[inherit]">
        <span
          className={clsx(
            "inline-flex min-w-0 items-center justify-center gap-[inherit] motion-safe:transition-opacity motion-safe:duration-(--duration-fast)",
            // 18rem: a phone whose text is set a third larger or more. There one line ran out of the button.
            wrap ? "whitespace-normal [overflow-wrap:anywhere]" : "whitespace-nowrap max-[18rem]:whitespace-normal",
            labelShown ? "opacity-100" : "opacity-0",
          )}
        >
          {children}
        </span>
        {used && (
          <>
            <Face
              shown={busy}
              icon={<LoaderCircle aria-hidden className="h-4 w-4 motion-safe:animate-spin" />}
              words={iconOnly ? null : codeAsked && !inPrompt && busy ? say("Waiting for your code…") : (underWay(pendingLabel) ?? doing(children))}
            />
            <Face
              shown={status === "success"}
              icon={<Check aria-hidden className="h-4 w-4" />}
              words={iconOnly ? null : successLabel}
            />
            {retryable && (
              <Face
                shown={failed}
                icon={<RotateCcw aria-hidden className="h-4 w-4" />}
                words={iconOnly ? null : (errorLabel ?? say("Try again"))}
              />
            )}
          </>
        )}
      </span>
    </button>
    {hasReason && !busy ? (
      <p id={reasonId} className="text-meta text-ink-muted">
        {waitingFor}
      </p>
    ) : null}
    </>
  );
});
