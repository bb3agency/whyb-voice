"use client";

/**
 * THE FEEDBACK STANDARD (founder, 24 Oct 2026): every action a person starts shows
 * pending, then success or failure, ON THE CONTROL THEY PRESSED; a failure also reaches
 * the toast stack with the server's plain sentence and its error code; a reversible success
 * may offer Undo there. `tests/feedbackGuard.test.ts` fails any screen that creates a
 * mutation without passing it through `useActionFeedback`.
 *
 * Two pieces:
 *
 * - `useActionFeedback(mutation, options)` wraps a TanStack mutation. Call `run(vars)`
 *   instead of `mutate(vars)`; read `status` for the button. It raises the toasts.
 * - `ActionButton` renders `status` as idle → pending (spinner) → success (tick + short
 *   past-tense word) → back to idle, or → error (cross + "Try again", or its own label when
 *   `retryable` is false) until the next press.
 *
 * Adapted from the ideas in uiarc's `action-button`, `confirm-morph` and `action-swap`
 * (MIT, see ./LICENSE): one control that morphs through the states of its own action.
 * What is NOT carried over, and why:
 * - the width spring: the button is as wide as its own label in every state, so nothing beside it
 *   moves. Room held for the longest face left short labels floating in wide buttons, and growing
 *   at the press moved the neighbours. A face shows its words where they fit and only its icon
 *   where they do not;
 * - the label swap for the accessible name: the idle label stays in the DOM (transparent
 *   while another face shows) so the button keeps its name while it works, and a polite
 *   status line inside the button says "Saved" / "Could not save" for a screen reader.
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
import { QueryClientContext, type UseMutationResult } from "@tanstack/react-query";
import { Check, LoaderCircle, RotateCcw } from "lucide-react";
import clsx from "clsx";

import { usePaperwork } from "@/components/paperwork/context";
import { outcomeUnknown } from "@/lib/api/afterWrite";
import { ApiProblem } from "@/lib/api/client";
import { readStepUpPrompt, subscribeToStepUpPrompt } from "@/lib/authn/stepUpPrompt";
import { SAVED_GOES_LIVE_LATER_DETAIL, isSavedGoesLiveLater } from "@/lib/api/phoneServiceCodes";
import {
  DANGER_BUTTON,
  PRIMARY_BUTTON,
  PRIMARY_BUTTON_LG,
  PRIMARY_BUTTON_SM,
  SECONDARY_BUTTON,
  REFERENCE_KINDS,
  SECONDARY_BUTTON_SM,
  sameSentence,
} from "@/components/ui";

import { TEXT_ACTION } from "@/components/console/section";
import { lookup } from "@/lib/lookup";

import { useSaidByToast, useToast, type ToastApi } from "./toast";

/**
 * `error`: it did not go through, and pressing again may work. `refused`: it did not go
 * through and the server calls that final, so the button keeps its own label and never says
 * "Try again". The hooks decide which (`retryCanCure`), so no screen has to pass it on.
 */
export type FeedbackStatus = "idle" | "pending" | "success" | "error" | "refused";

export function hasFailed(status: FeedbackStatus): boolean {
  return status === "error" || status === "refused";
}

const FALLBACK_ERROR_TITLE = "That did not go through";

/** How long the success face stays before the button returns to its label. */
export const SUCCESS_HOLD_MS = 2000;

/**
 * The toast fields a failure produces: the server's own words, and the support reference
 * only for a failure only we can look into (`ProblemNotice`'s rule). The machine `code` is
 * for screens to switch on and is never printed: `agent_name_taken` under "That name is
 * taken" is noise to the owner reading it.
 */
export function problemToast(error: unknown, fallbackTitle: string) {
  if (error instanceof ApiProblem) {
    return {
      title: error.title && !sameSentence(error.title, error.message) ? error.title : fallbackTitle,
      description: error.remediation ? `${error.message} ${error.remediation}` : error.message,
      code: REFERENCE_KINDS.has(error.kind) && error.traceId ? error.traceId : undefined,
    };
  }
  return {
    title: fallbackTitle,
    description:
      error instanceof Error && error.message.trim() ? error.message : "Try again in a moment.",
    code: undefined,
  };
}

/**
 * The same for a message that stands alone. "Could not save the note" says it was not done; where
 * nobody knows that, the title is what we do know and the line under it says to look.
 */
export function failureToast(error: unknown, fallbackTitle: string) {
  const said = problemToast(error, fallbackTitle);
  if (!outcomeUnknown(error) || !(error instanceof ApiProblem) || !error.remediation) return said;
  return { ...said, title: error.message.replace(/\.$/, ""), description: error.remediation };
}

type ErrorDisplay = "toast" | "inline" | "inline-only";

export type ActionFeedbackOptions<TData, TVars> = {
  /**
   * Title of the failure toast, naming the action: "Could not save the script". Give it
   * whenever the failure is toasted; the server's own title wins when the problem has one.
   */
  errorTitle?: string;
  /**
   * `toast` (default): the failure also goes to the toast stack. `inline`: the screen shows
   * `ProblemNotice` beside the control itself (a form), so a toast would say it twice. A
   * failure that arrives once that form is gone has no place beside it and is toasted.
   * `inline-only`: for an action that only asks (a check, a preview) or that nobody pressed
   * (a "seen" mark): once its screen is gone nobody waits for the answer, so nothing is said.
   * The button shows its error face either way. A function decides per failure: a screen
   * that answers one refusal with its own block (a draft too long to keep) and toasts the rest.
   */
  errorDisplay?: ErrorDisplay | ((error: unknown) => ErrorDisplay);
  /**
   * A success toast. Leave it out when the button's own tick says enough, which is most of
   * the time; give it when the result lands somewhere the person is not looking (a row
   * moved to another tab, a message sent) or when there is an Undo to offer.
   */
  successToast?: string | ((data: TData, vars: TVars) => string | null);
  successDescription?: string | ((data: TData, vars: TVars) => string | undefined);
  /**
   * Offered in the success toast. Only where reversing is genuinely safe and the server
   * has a way to do it; never for a call placed, a message sent or money moved.
   */
  undo?: (data: TData, vars: TVars) => void;
  undoLabel?: string;
};

export type ActionFeedback<TVars> = {
  status: FeedbackStatus;
  /** Start the action (`mutation.mutate` without per-call options; either announces). */
  run: (vars: TVars) => void;
  /** The last failure, for a screen that renders it inline (`errorDisplay: "inline"`). */
  error: unknown;
  /**
   * Whether pressing again could cure the last failure (`retryCanCure`). Pass it to
   * `ActionButton`, so a refusal the server calls final never wears "Try again".
   */
  retryable: boolean;
  reset: () => void;
};

/**
 * Whether the same action, sent again, could succeed: the server says so on every problem
 * (`retryable`, true only for a dependency or transient failure); a failure that never
 * reached the server (no reply, a dropped connection) may well go through next time.
 */
export function retryCanCure(error: unknown): boolean {
  return !(error instanceof ApiProblem) || error.retryable;
}

/** "Try again" is offered only where doing it twice is no danger: when nobody knows whether the first
 *  went through, the notice says to look first, and the button keeps its own words. */
function failedStatus(error: unknown): FeedbackStatus {
  return retryCanCure(error) && !outcomeUnknown(error) ? "error" : "refused";
}

function shouldToast(
  display: ActionFeedbackOptions<unknown, unknown>["errorDisplay"],
  error: unknown,
  gone: boolean,
): boolean {
  const where = typeof display === "function" ? display(error) : (display ?? "toast");
  return where === "toast" || (gone && where === "inline");
}

/**
 * A short-lived face: `success` for `SUCCESS_HOLD_MS` after `at` changes, then idle.
 * `at` is a counter or timestamp that changes once per success.
 */
function useHeldSuccess(at: number): boolean {
  const [held, setHeld] = useState(false);
  useEffect(() => {
    // Reset within the hold: the timer below is cancelled with it, so the tick ends here.
    setHeld(at !== 0);
    if (!at) return undefined;
    const timer = window.setTimeout(() => setHeld(false), SUCCESS_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [at]);
  return held;
}

function raiseFailure(
  toasts: ToastApi,
  id: string,
  error: unknown,
  title: string,
  retry: () => void,
) {
  if (isSavedGoesLiveLater(error)) {
    // Not a failure: the change is kept and goes live by itself, so nothing to retry.
    toasts.toast({ id, kind: "success", title: "Saved", description: SAVED_GOES_LIVE_LATER_DETAIL });
    return;
  }
  const retryable = retryCanCure(error) && !outcomeUnknown(error);
  toasts.toast({
    id,
    kind: "error",
    ...failureToast(error, title),
    action: retryable ? { label: "Try again", onClick: retry } : undefined,
  });
}

function raiseSuccess<TData, TVars>(
  toasts: ToastApi,
  id: string,
  options: ActionFeedbackOptions<TData, TVars>,
  data: TData,
  vars: TVars,
) {
  const title =
    typeof options.successToast === "function" ? options.successToast(data, vars) : options.successToast;
  if (!title) {
    // A failure toast from an earlier try of this same action is now stale.
    toasts.dismiss(id);
    return;
  }
  const description =
    typeof options.successDescription === "function"
      ? options.successDescription(data, vars)
      : options.successDescription;
  toasts.toast({
    id,
    kind: "success",
    title,
    description,
    action: options.undo
      ? { label: options.undoLabel ?? "Undo", onClick: () => options.undo?.(data, vars) }
      : undefined,
  });
}

/** One in-flight key per argument set, or null when the arguments cannot be keyed. */
function flightKey(vars: unknown): string | null {
  try {
    return JSON.stringify(vars ?? null);
  } catch {
    return null;
  }
}

/**
 * For a press that makes something and then opens it: the first press holds every later one
 * until `release` is called (on a refusal), so neither a second press in the same tick nor one
 * while the new page is opening makes a second thing. `run` above drops only an identical
 * press still in flight, and the button is pressable again the moment the write succeeds.
 */
export function useOnePress(): (press: (release: () => void) => void) => void {
  const held = useRef(false);
  return useCallback((press) => {
    if (held.current) return;
    held.current = true;
    press(() => {
      held.current = false;
    });
  }, []);
}

/**
 * Watches the mutation rather than wrapping `mutate`, so the outcome is announced however
 * the screen starts it (`run`, `mutate` or `mutateAsync`, with or without per-call
 * callbacks), and whether or not the screen is still there to hear it. Each settled submission
 * is announced once, keyed on `submittedAt`.
 */
export function useActionFeedback<TData, TError, TVars, TContext>(
  mutation: UseMutationResult<TData, TError, TVars, TContext>,
  options: ActionFeedbackOptions<TData, TVars>,
): ActionFeedback<TVars> {
  const toasts = useToast();
  const toastId = useId();
  const optionsRef = useRef(options);
  optionsRef.current = options;
  const gone = useRef(false);
  useEffect(() => {
    gone.current = false;
    return () => {
      gone.current = true;
    };
  }, []);
  // A refusal for paperwork (agreements, the pledge, calling numbers) opens the dialog that
  // accepts it in place and runs the action again, rather than a toast naming a screen.
  // Asked of a failure and of a `blocked` answer alike: the dial gate answers a call with one.
  const offerPaperwork = usePaperwork();
  const { mutate, mutateAsync, reset, status, submittedAt, data, error, variables } = mutation;
  const held = useHeldSuccess(status === "success" ? submittedAt : 0);

  // A submission started by `run` is announced from its own promise, which settles whether
  // or not this component is still mounted: a form or drawer that closes itself on success
  // (or is closed while it saves) unmounts before an effect could see the outcome, and its
  // toast was lost. The effect below announces only submissions `run` never started, so a
  // screen that starts one action both ways (Start through `run`, Stop through `mutate`)
  // still hears about each. A run's promise settles before the mutation's next render (the
  // query cache notifies on a zero timeout), so its entry is here before the effect looks;
  // an entry older than the submission being announced belongs to one superseded unseen.
  const settledByRun = useRef<{ vars: unknown; at: number }[]>([]);
  // The same action with the same arguments, started again before the first settles, is
  // dropped: the button disables itself only once React re-renders into pending, so two
  // presses in one tick sent a signed confirm twice and the second's "already confirmed"
  // refusal replaced the first's success. Different arguments (another row) still run.
  const inFlight = useRef(new Set<string>());
  const running = useRef<TVars[]>([]);
  const run = useCallback(
    (vars: TVars) => {
      const key = flightKey(vars);
      if (key !== null && inFlight.current.has(key)) return;
      if (key !== null) inFlight.current.add(key);
      running.current.push(vars);
      mutateAsync(vars)
        .finally(() => {
          if (key !== null) inFlight.current.delete(key);
          running.current.splice(running.current.indexOf(vars), 1);
          settledByRun.current.push({ vars, at: Date.now() });
        })
        .then(
        (result) => {
          offerPaperwork(result, () => run(vars));
          raiseSuccess(toasts, toastId, optionsRef.current, result, vars);
        },
        (failure: unknown) => {
          if (offerPaperwork(failure, () => run(vars))) return;
          const current = optionsRef.current;
          if (!shouldToast(current.errorDisplay, failure, gone.current)) return;
          raiseFailure(toasts, toastId, failure, current.errorTitle ?? FALLBACK_ERROR_TITLE, () => run(vars));
        },
      );
    },
    [mutateAsync, toasts, toastId, offerPaperwork],
  );

  const announce = useCallback(
    (outcome: { status: string; data: unknown; error: unknown }, vars: TVars) => {
      const current = optionsRef.current;
      const again = () => mutate(vars);
      if (outcome.status === "success") {
        offerPaperwork(outcome.data, again);
        raiseSuccess(toasts, toastId, current, outcome.data as TData, vars);
      } else if (offerPaperwork(outcome.error, again)) {
        return;
      } else if (shouldToast(current.errorDisplay, outcome.error, gone.current)) {
        raiseFailure(toasts, toastId, outcome.error, current.errorTitle ?? FALLBACK_ERROR_TITLE, again);
      }
    },
    [mutate, offerPaperwork, toasts, toastId],
  );

  const announced = useRef("");
  useEffect(() => {
    if (status !== "success" && status !== "error") return;
    const key = `${submittedAt}:${status}`;
    if (announced.current === key) return;
    announced.current = key;
    const byRun = settledByRun.current;
    const own = byRun.findIndex((entry) => Object.is(entry.vars, variables) && entry.at >= submittedAt);
    settledByRun.current = byRun.filter((entry, at) => at !== own && entry.at >= submittedAt);
    if (own >= 0) return;
    announce({ status, data, error }, variables as TVars);
  }, [status, submittedAt, data, error, variables, announce]);

  // A panel that closes itself in the mutation's `onSuccess` is gone before the effect above
  // could see the outcome of a `mutate` it started, so the outcome is then read from the cache.
  const cache = useContext(QueryClientContext)?.getMutationCache();
  const last = useRef({ status, submittedAt, variables, announce });
  last.current = { status, submittedAt, variables, announce };
  useEffect(
    () => () => {
      const left = last.current;
      const byRun =
        running.current.some((vars) => Object.is(vars, left.variables)) ||
        settledByRun.current.some((entry) => Object.is(entry.vars, left.variables) && entry.at >= left.submittedAt);
      if (!cache || left.status !== "pending" || byRun) return;
      const sent = cache
        .getAll()
        .find((one) => one.state.submittedAt === left.submittedAt && Object.is(one.state.variables, left.variables));
      if (!sent) return;
      const tell = () => {
        if (sent.state.status !== "success" && sent.state.status !== "error") return false;
        left.announce(sent.state, left.variables as TVars);
        return true;
      };
      if (tell()) return;
      const stop = cache.subscribe(() => {
        if (tell()) stop();
      });
    },
    [cache],
  );

  const shown: FeedbackStatus =
    status === "pending" ? "pending" : status === "error" ? failedStatus(error) : held ? "success" : "idle";
  return { status: shown, run, error, retryable: shown !== "refused", reset };
}

/**
 * The same contract for an action that is not a TanStack mutation (copying, a download, a
 * browser permission). `action` may throw or reject; that is the failure.
 */
export function useAsyncAction<TVars = void>(
  action: (vars: TVars) => Promise<unknown> | unknown,
  options: { errorTitle?: string; errorDisplay?: "toast" | "inline"; successToast?: string },
): ActionFeedback<TVars> {
  const toasts = useToast();
  const toastId = useId();
  const [status, setStatus] = useState<FeedbackStatus>("idle");
  const [error, setError] = useState<unknown>(null);
  const [succeededAt, setSucceededAt] = useState(0);
  const held = useHeldSuccess(succeededAt);
  const actionRef = useRef(action);
  actionRef.current = action;
  const optionsRef = useRef(options);
  optionsRef.current = options;

  const run = useCallback(
    (vars: TVars) => {
      setStatus("pending");
      setError(null);
      Promise.resolve()
        .then(() => actionRef.current(vars))
        .then(
          () => {
            setStatus("success");
            setSucceededAt(Date.now());
            const title = optionsRef.current.successToast;
            if (title) toasts.toast({ id: toastId, kind: "success", title });
            else toasts.dismiss(toastId);
          },
          (failure: unknown) => {
            setStatus("error");
            setError(failure);
            if (shouldToast(optionsRef.current.errorDisplay, failure, false)) {
              raiseFailure(toasts, toastId, failure, optionsRef.current.errorTitle ?? FALLBACK_ERROR_TITLE, () => run(vars));
            }
          },
        );
    },
    [toasts, toastId],
  );

  const reset = useCallback(() => {
    setStatus("idle");
    setError(null);
  }, []);
  const shown: FeedbackStatus =
    status === "success" && !held ? "idle" : status === "error" ? failedStatus(error) : status;
  return { status: shown, run, error, retryable: shown !== "refused", reset };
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
  return under === undefined ? label : `${under}…`;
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
    successLabel = "Done",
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
    ? "Working"
    : saidByToast
      ? ""
      : status === "success"
        ? typeof successLabel === "string"
          ? successLabel
          : "Done"
        : failed
          ? "Did not work"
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
              words={iconOnly ? null : codeAsked && !inPrompt && busy ? "Waiting for your code…" : (underWay(pendingLabel) ?? doing(children))}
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
                words={iconOnly ? null : (errorLabel ?? "Try again")}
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
