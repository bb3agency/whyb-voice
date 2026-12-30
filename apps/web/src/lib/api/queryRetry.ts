import type { QueryClient } from "@tanstack/react-query";

import { ApiProblem, TimeoutProblem, TransportProblem } from "./client";

/**
 * The app-wide retry policy for reads (`app/providers.tsx`), kept here so it can be tested.
 *
 * A refusal the server marks retryable may carry `Retry-After` — a rate-limited read
 * (`core/ratelimit.py`, `too_many_requests`) does. TanStack's default backoff (1 s, 2 s)
 * ignores it, so two more requests landed inside the same limiter window and the refusal
 * reached the screen later for it. A wait the server names is honoured; one longer than a
 * person will sit through is not waited out at all, and the screen shows the refusal (with
 * its own Try again) instead.
 *
 * A read that never reached the server (`TransportProblem`: a dropped connection, the API
 * restarting during a deploy) gets more tries than a refusal the server sent. The default
 * two are spent inside three seconds, which a restart outlasts, so one dropped read showed
 * as "This did not load" on a box the owner needed. Four on the same doubling backoff wait
 * out about fifteen seconds, with the screen in its loading state meanwhile. Only a GET or
 * HEAD gets them: a query read through a POST may not be safe to repeat, and mutations never
 * retry at all (`providers.tsx`), since a write's outcome is unknown.
 */
export const MAX_QUERY_RETRIES = 2;
export const MAX_TRANSPORT_RETRIES = 4;
const READS = new Set(["GET", "HEAD"]);
export const MAX_RETRY_AFTER_SECONDS = 10;

export function shouldRetryQuery(failureCount: number, error: unknown): boolean {
  if (error instanceof TransportProblem && READS.has(error.request.method)) {
    return failureCount < MAX_TRANSPORT_RETRIES;
  }
  // It was waited for already, for over a minute. Two more of those left a box loading for three
  // and a half minutes before it said a word or offered its own Try again.
  if (error instanceof TimeoutProblem) return false;
  if (failureCount >= MAX_QUERY_RETRIES) return false;
  if (!(error instanceof ApiProblem)) return true;
  if (!error.retryable) return false;
  const wait = error.retryAfterSeconds;
  return wait === undefined || wait <= MAX_RETRY_AFTER_SECONDS;
}

export function queryRetryDelay(failureCount: number, error: unknown): number {
  if (error instanceof ApiProblem && error.retryAfterSeconds !== undefined) {
    return Math.max(0, error.retryAfterSeconds) * 1000;
  }
  // TanStack's own default.
  return Math.min(1000 * 2 ** failureCount, 30_000);
}

/** How long a failed read stands before a newly drawn part of the page may send it again. */
export const FAILED_READ_STANDS_MS = 5_000;

/**
 * `retryOnMount` for every read. A page that shows its skeleton while a read is out (`isLoading`) and
 * then draws parts that use the same read would otherwise go round without end when it fails: the parts
 * send it again, which is loading again, which takes them away. A page opened later still asks.
 */
export function askAgainOnMount(query: { state: { errorUpdatedAt: number } }): boolean {
  return Date.now() - query.state.errorUpdatedAt > FAILED_READ_STANDS_MS;
}

/**
 * Whether a query's last read was refused for a reason no repeat can fix: a 403, a 404, a
 * 422, any problem the server marked not retryable.
 *
 * A `refetchInterval` keeps firing through errors, so a poll whose condition read "no
 * answer yet" (`data === undefined`) or "still moving" (the last good answer) asked every
 * few seconds for as long as the page stayed open: an upload deleted from another tab, a
 * test call that is not this account's. Polls stop on this; a later success (a focus
 * refetch, a remount) puts them back on their interval, because TanStack re-reads the
 * interval after every fetch.
 */
export function refusedForGood(query: unknown): boolean {
  const state = (query as { state?: { status?: string; error?: unknown } } | null | undefined)
    ?.state;
  return state?.status === "error" && state.error instanceof ApiProblem && !state.error.retryable;
}

/** The server, or the way to it, was at fault: the same read may well be answered now. */
function serverWasAway(error: unknown): boolean {
  return !(error instanceof ApiProblem) || error.status === 0 || error.status >= 500;
}

/**
 * ONE ANSWERED READ BRINGS BACK THE OTHERS THAT FAILED WITH IT. Every box asks only for its own read,
 * so once an outage was over "Try again" on the dashboard uncovered thirteen more boxes that had
 * failed, each with a button of its own. A read that had failed and is now answered says the server is
 * back, whoever asked (a press, a poll, the tab coming into view), so the rest are asked again.
 *
 * One round at a time, and its own answers start no other: a read that goes on failing while its
 * neighbours recover is asked once for the round, never once for each of them.
 */
export function recoverTogether(client: () => QueryClient) {
  const failed = new Set<string>();
  let round = false;
  return {
    onError(_error: unknown, query: { queryHash: string }) {
      failed.add(query.queryHash);
    },
    onSuccess(_data: unknown, query: { queryHash: string }) {
      if (!failed.delete(query.queryHash) || round) return;
      round = true;
      void client()
        .refetchQueries({
          type: "active",
          fetchStatus: "idle",
          predicate: (other) => other.state.status === "error" && serverWasAway(other.state.error),
        })
        .finally(() => {
          round = false;
        });
    },
  };
}

type PollInterval<Q> = number | false | undefined | ((query: Q) => number | false | undefined);

/** `interval`, or `false` once the read has been refused for good (`refusedForGood`). */
export function untilRefused<Q>(
  interval: PollInterval<Q>,
): (query: Q) => number | false | undefined {
  return (query) => {
    if (refusedForGood(query)) return false;
    return typeof interval === "function" ? interval(query) : interval;
  };
}
