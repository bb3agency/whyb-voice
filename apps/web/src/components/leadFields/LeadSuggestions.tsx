"use client";

/**
 * SUGGESTED CHANGES to one agent's lead details (D-889): choices to add or remove, or a new
 * detail to capture, read from the business's script, details, quick facts and what recent
 * callers asked for that no choice fitted. Each waits for the owner; nothing changes until
 * one is accepted, and one turned down is not offered again.
 *
 * Built to be scanned on a phone: each change is two short lines (what changes, with its
 * choices as chips; where it came from), and the model's one-sentence reason waits behind
 * "Why?". Accepting saves the agent's details, which re-seeds the editor below from the
 * server, so while the editor holds unsaved edits Accept waits rather than replace them.
 */

import { useId, useState } from "react";
import { X } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { ProblemNotice, QUIET_ICON_BUTTON, formatIST } from "@/components/ui";
import { latestFailure } from "@/lib/api/latestOutcome";
import { useLook } from "@/lib/look";
import type { LeadSuggestion, LeadSuggestionsApi } from "@/lib/api/leadSuggestions";

const SOURCE: Readonly<Record<LeadSuggestion["source"], string>> = {
  purpose: "What it's for",
  script: "Script",
  business: "Business profile",
  facts: "Quick facts",
  calls: "Recent calls",
};

function title(s: LeadSuggestion): string {
  if (s.kind === "add_choices") return `Add to ${s.field_label}`;
  if (s.kind === "remove_choices") return `Remove from ${s.field_label}`;
  if (s.kind === "remove_fields") return s.values.length === 1 ? "Stop noting 1 detail" : `Stop noting ${s.values.length} details`;
  return `New detail: ${s.field_label}`;
}

/** What an accept did, for the toast. */
function accepted(s: LeadSuggestion): string {
  if (s.kind === "add_choices") return `Added to ${s.field_label}`;
  if (s.kind === "remove_choices") return `Removed from ${s.field_label}`;
  if (s.kind === "remove_fields") return s.values.length === 1 ? "1 detail no longer noted" : `${s.values.length} details no longer noted`;
  return `Added ${s.field_label}`;
}

/** Struck through: the choices or details this change takes away. */
function removes(s: LeadSuggestion): boolean {
  return s.kind === "remove_choices" || s.kind === "remove_fields";
}

/**
 * Where the change came from. A "Stop noting" row says which of the server's two reasons it is
 * ("Not in your request's details", "Already on every call"): both can be offered at once, and
 * with only "What it's for" under them the two rows read the same.
 */
function evidence(s: LeadSuggestion): string {
  if (s.callers > 0) return `${s.callers} ${s.callers === 1 ? "caller" : "callers"} asked`;
  if (s.kind === "remove_fields" && s.field_label.trim()) return s.field_label.trim();
  return SOURCE[s.source];
}

/** The row's name for its buttons: a "Stop noting" title alone is not unique on the list. */
function rowName(s: LeadSuggestion): string {
  return s.kind === "remove_fields" ? `${title(s)}, ${evidence(s)}` : title(s);
}

export function LeadSuggestions({
  api,
  canWrite,
  dirty,
  audience,
  onSaveAgain,
  savingAgain,
}: {
  api: LeadSuggestionsApi;
  canWrite: boolean;
  /** The editor below holds unsaved edits. */
  dirty: boolean;
  audience: "client" | "operator";
  /** The editor's Save, offered when an accept kept its change but did not reach the calls. */
  onSaveAgain: () => void;
  savingAgain: boolean;
}) {
  // One filled button on a page: a screen lists one of these per campaign and line, so under the
  // look "Accept all" is bordered. Campaigns keep the old look, filled.
  const look = useLook();
  const { query, accept, acceptAll, undo, dismiss, check } = api;
  // A screen of one per campaign and line draws this many times over.
  const headingId = useId();
  useActionFeedback(undo, { errorTitle: "Could not put it back", successToast: "Put back" });
  const accepting = useActionFeedback(accept, {
    errorDisplay: "inline",
    successToast: (out) => accepted(out.answered),
    undo: () => undo.mutate(),
  });
  const acceptingAll = useActionFeedback(acceptAll, {
    errorDisplay: "inline",
    successToast: (out) => (out.accepted.length === 1 ? "1 change accepted" : `${out.accepted.length} changes accepted`),
    undo: () => undo.mutate(),
  });
  useActionFeedback(dismiss, {
    errorDisplay: "inline",
    successToast: "Turned down",
    successDescription: "It will not be offered again.",
  });
  const checkingNow = useActionFeedback(check, { errorDisplay: "inline" });
  // Inside a section of its own page it is a part under a rule, not a card in a card.
  const frame = look ? "border-b border-line pb-4" : "rounded-card border border-line p-4";
  const failed = latestFailure(accept, acceptAll);
  const data = query.data;
  if (!data) {
    // Still loading: nothing, so the editor below does not jump. A failed read says so with a
    // retry; hidden, it took "Check now" and every waiting change with it.
    if (!query.isError) return null;
    return (
      <section aria-labelledby={headingId} className={frame}>
        <h3 id={headingId} className="text-body font-semibold text-ink">
          Suggested changes
        </h3>
        <div className="mt-2">
          <ProblemNotice what="The suggested changes did not load." error={query.error} onRetry={() => void query.refetch()} />
        </div>
      </section>
    );
  }
  const busy = acceptAll.isPending || accept.isPending || dismiss.isPending || undo.isPending;
  const reading = data.state === "queued" || data.state === "running";
  const suggestions = data.suggestions;
  const count = suggestions.length;

  return (
    <section aria-labelledby={headingId} className={frame}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-3">
        <h3 id={headingId} className="text-body font-semibold text-ink">
          {count ? `Suggested changes (${count})` : "Suggested changes"}
        </h3>
        {canWrite && !reading && (
          <ActionButton
            variant="text"
            className="-my-1 shrink-0"
            status={checkingNow.status}
            retryable={checkingNow.retryable}
            pendingLabel="Starting…"
            onClick={() => check.mutate()}
          >
            {data.state === "none" ? "Check now" : "Check again"}
          </ActionButton>
        )}
      </div>

      <p role="status" aria-live="polite" className="mt-0.5 text-meta text-ink-muted">
        {reading ? (
          <span className="text-shimmer">Checking what it’s for, the script and recent calls…</span>
        ) : count ? (
          audience === "client" ? "Nothing changes until you accept." : "Nothing changes until one is accepted."
        ) : (
          <Status state={data.state} checkedAt={data.checked_at} audience={audience} />
        )}
      </p>

      {count > 0 && (
        <ul className="mt-2 divide-y divide-line">
          {suggestions.map((s) => (
            <Row
              key={s.id}
              suggestion={s}
              canWrite={canWrite}
              acceptDisabled={busy || dirty}
              dismissDisabled={busy}
              accept={accept.variables === s.id ? accepting : null}
              onAccept={() => accept.mutate(s.id)}
              onDismiss={() => dismiss.mutate(s.id)}
            />
          ))}
        </ul>
      )}

      {canWrite && count > 1 && (
        <div className="mt-3">
          <ActionButton
            variant={look ? "secondary-sm" : "primary-sm"}
            status={acceptingAll.status}
            retryable={acceptingAll.retryable}
            pendingLabel="Accepting…"
            // `dirty`'s reason is printed below; a single accept or dismiss holds it too.
            disabled={dirty || accept.isPending || dismiss.isPending}
            onClick={() => acceptAll.mutate(suggestions.map((s) => s.id))}
          >
            {`Accept all ${count}`}
          </ActionButton>
        </div>
      )}
      {dirty && count > 0 && canWrite && (
        <p className="mt-2 text-meta text-ink-muted">Save or undo the changes below to accept one.</p>
      )}
      {api.kept ? (
        <div className="mt-2 space-y-2">
          <ProblemNotice error={api.kept} />
          {canWrite && (
            <ActionButton
              variant="secondary-sm"
              status={savingAgain ? "pending" : "idle"}
              pendingLabel="Saving…"
              onClick={onSaveAgain}
            >
              Save again
            </ActionButton>
          )}
        </div>
      ) : (
        failed != null && <div className="mt-2"><ProblemNotice error={failed} /></div>
      )}
      {dismiss.error && <div className="mt-2"><ProblemNotice error={dismiss.error} /></div>}
      {check.error && <div className="mt-2"><ProblemNotice error={check.error} /></div>}
    </section>
  );
}

function Row({
  suggestion: s,
  canWrite,
  acceptDisabled,
  dismissDisabled,
  accept,
  onAccept,
  onDismiss,
}: {
  suggestion: LeadSuggestion;
  canWrite: boolean;
  acceptDisabled: boolean;
  dismissDisabled: boolean;
  /** This row's own accept, while it is the last one asked for. */
  accept: { status: FeedbackStatus; retryable: boolean } | null;
  onAccept: () => void;
  onDismiss: () => void;
}) {
  const [why, setWhy] = useState(false);
  const reasonId = `why-${s.id}`;
  return (
    <li className="py-2.5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="break-words text-body font-semibold text-ink">{title(s)}</p>
          {s.values.length > 0 ? (
            <ul aria-label={s.kind === "remove_fields" ? "Details" : "Choices"} className="mt-1 flex flex-wrap gap-1">
              {s.values.map((value) => (
                <li
                  key={value}
                  className={`rounded px-1.5 py-0.5 text-xs ${
                    removes(s) ? "bg-ink/[0.04] text-ink-muted line-through" : "bg-ink/[0.06] text-ink"
                  }`}
                >
                  {value}
                </li>
              ))}
            </ul>
          ) : (
            s.kind === "new_field" && <p className="mt-0.5 text-meta text-ink-muted">In the caller&apos;s own words</p>
          )}
          <p className="mt-1 text-meta text-ink-muted">{evidence(s)}</p>
          <button
            type="button"
            className="-mx-1 inline-flex min-h-6 items-center rounded-sm px-1 text-meta text-ink-muted underline decoration-line underline-offset-2 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 touch:min-w-11"
            aria-expanded={why}
            aria-label={`${why ? "Hide" : "Why?"}: ${rowName(s)}`}
            aria-controls={reasonId}
            onClick={() => setWhy((open) => !open)}
          >
            {why ? "Hide" : "Why?"}
          </button>
          {why && (
            <p id={reasonId} className="mt-1 max-w-prose text-meta text-ink [text-wrap:pretty]">
              {s.reason}
            </p>
          )}
        </div>
        {canWrite && (
          // The cross itself ends on the card's edge, where the row's rule ends.
          <div className="-mr-2.5 flex shrink-0 items-center gap-0.5 touch:-mr-4">
            <ActionButton
              variant="secondary-sm"
              status={accept?.status ?? "idle"}
              retryable={accept?.retryable}
              pendingLabel="Accepting…"
              aria-label={`Accept: ${rowName(s)}`}
              disabled={acceptDisabled && accept?.status !== "pending"}
              onClick={onAccept}
            >
              Accept
            </ActionButton>
            <button
              type="button"
              className={QUIET_ICON_BUTTON}
              aria-label={`Not now: ${rowName(s)}`}
              title="Not now"
              disabled={dismissDisabled}
              onClick={onDismiss}
            >
              <X aria-hidden className="h-4 w-4" />
            </button>
          </div>
        )}
      </div>
    </li>
  );
}

function Status({
  state,
  checkedAt,
  audience,
}: {
  state: string;
  checkedAt: string | null;
  audience: "client" | "operator";
}) {
  if (state === "none") return <>Not checked yet.</>;
  if (state === "failed") return <>The last check could not finish.</>;
  if (state === "skipped") {
    return <>Not checked: {audience === "client" ? "this month's" : "the client's"} AI help is used up.</>;
  }
  return <>Nothing to change{checkedAt ? `, checked ${formatIST(checkedAt)}` : ""}.</>;
}
