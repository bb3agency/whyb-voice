"use client";

import { outcomeUnknown } from "@/lib/api/afterWrite";
import { ApiProblem } from "@/lib/api/client";
import type { RowEditing } from "@/lib/api/leads";
import { say, sayGiven } from "@/lib/words/say";

/**
 * "This edit did not save", said in the row it happened to.
 *
 * ## The defect
 *
 * An inline edit that fails and reverts is a lie the user cannot see. The `<select>` or
 * the text cell snaps back to the stored value — because the row re-renders from a cache
 * the server never changed — and unless something says so, the only evidence is a value
 * that did not stick. A single page-level `ProblemNotice` does not close it either: on a
 * hundred-row table it announces that AN edit failed without saying which, so a client
 * who moved four rows in a row cannot tell which three took.
 *
 * ## Why not `ProblemNotice`
 *
 * That component renders a full-width alert card with a remediation paragraph and a retry
 * button — correct at the top of a screen, and inside a table cell it would push every
 * other row down the page every time somebody's network blipped. This is one line, in
 * place, with the server's own sentence.
 *
 * ## Its own module rather than a helper inside `page.tsx`
 *
 * Next.js route modules may export only the page's own reserved names, so a shared helper
 * that lives in `page.tsx` is a `tsc` error — and the sentence is needed by the table row,
 * the board card, and any surface that grows an inline edit next.
 */

/** The server's own sentence for a row-level failure, or an honest fallback. */
export function errorSentence(error: unknown): string | null {
  if (error == null) return null;
  // `ApiProblem extends Error` and its `message` is the problem's `detail` — the sentence
  // the API wrote for a person to read. A request that never reached the API (a dropped
  // connection, a sleeping laptop) has no `detail` at all, so it gets a sentence about
  // the connection rather than a blank cell.
  // With no answer nobody knows whether it was saved, and its own words say so; offline nothing went.
  const noReply = outcomeUnknown(error) || (error instanceof ApiProblem && error.status === 0);
  if (error instanceof Error && error.message) {
    const message = sayGiven(error.message);
    return noReply ? message : say("Not saved. {message}", { message });
  }
  return say("Not saved. Check your connection.");
}

/** A rule the server refused on answers the same again, so only the rest offer another try. */
const worthRetrying = (error: unknown) => !(error instanceof ApiProblem) || error.retryable || error.status >= 500;

const ACTION =
  "relative z-raised inline-flex items-center rounded-sm font-emphasis text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11";

export function RowFailure({ row, leadId }: { row: Pick<RowEditing, "errorFor" | "retry" | "dismiss">; leadId: string }) {
  const error = row.errorFor(leadId);
  const message = errorSentence(error);
  if (!message) return null;
  return (
    <span className="mt-0.5 block text-meta font-normal">
      {/* `role="alert"` because it appears after an action the person took, and a change
          that only exists as red text is a change a screen-reader user never learns about. */}
      <span role="alert" className="block text-danger">
        {message}
      </span>
      <span className="flex gap-3">
        {worthRetrying(error) ? (
          <button type="button" className={ACTION} onClick={() => row.retry(leadId)}>
            {say("Try again")}
          </button>
        ) : null}
        <button type="button" className={ACTION} onClick={() => row.dismiss(leadId)}>
          {say("Dismiss")}
        </button>
      </span>
    </span>
  );
}
