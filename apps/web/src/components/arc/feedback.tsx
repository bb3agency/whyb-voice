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

import { useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { QueryClientContext, type UseMutationResult } from "@tanstack/react-query";

import { REFERENCE_KINDS, sameSentence } from "@/components/notice";
import { usePaperwork } from "@/components/paperwork/context";
import { outcomeUnknown } from "@/lib/api/afterWrite";
import { ApiProblem } from "@/lib/api/client";
import { SAVED_GOES_LIVE_LATER_DETAIL, isSavedGoesLiveLater } from "@/lib/api/phoneServiceCodes";
import { say, sayGiven } from "@/lib/words/say";

import type { FeedbackStatus } from "./actionButton";
import { useToast, type ToastApi } from "./toastStore";

const FALLBACK_ERROR_TITLE = () => say("That did not go through");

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
      title: error.title && !sameSentence(error.title, error.message) ? sayGiven(error.title) : fallbackTitle,
      description: error.remediation ? `${sayGiven(error.message)} ${sayGiven(error.remediation)}` : sayGiven(error.message),
      code: REFERENCE_KINDS.has(error.kind) && error.traceId ? error.traceId : undefined,
    };
  }
  return {
    title: fallbackTitle,
    description:
      error instanceof Error && error.message.trim() ? error.message : say("Try again in a moment."),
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
  return { ...said, title: sayGiven(error.message).replace(/\.$/, ""), description: sayGiven(error.remediation) };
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
    toasts.toast({ id, kind: "success", title: say("Saved"), description: sayGiven(SAVED_GOES_LIVE_LATER_DETAIL) });
    return;
  }
  const retryable = retryCanCure(error) && !outcomeUnknown(error);
  toasts.toast({
    id,
    kind: "error",
    ...failureToast(error, title),
    action: retryable ? { label: say("Try again"), onClick: retry } : undefined,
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
      ? { label: options.undoLabel ?? say("Undo"), onClick: () => options.undo?.(data, vars) }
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
          raiseFailure(toasts, toastId, failure, current.errorTitle ?? FALLBACK_ERROR_TITLE(), () => run(vars));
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
        raiseFailure(toasts, toastId, outcome.error, current.errorTitle ?? FALLBACK_ERROR_TITLE(), again);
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
              raiseFailure(toasts, toastId, failure, optionsRef.current.errorTitle ?? FALLBACK_ERROR_TITLE(), () => run(vars));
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

export { ActionButton, hasFailed, type ActionButtonProps, type ActionButtonVariant, type FeedbackStatus } from "./actionButton";
