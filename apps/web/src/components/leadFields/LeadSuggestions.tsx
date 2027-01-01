"use client";

/**
 * SUGGESTED CHANGES to one agent's lead details (D-889): choices to add or remove, or a new
 * detail to capture, read from the business's script, details, quick facts and what recent
 * callers asked for that no choice fitted. Each waits for the owner; nothing changes until
 * one is accepted, and one turned down is not offered again.
 *
 * Built to be scanned on a phone: each change is one sentence with its choices standing in it,
 * then where it came from, and the model's one-sentence reason waits behind "Why". Accepting saves the agent's details, which re-seeds the editor below from the
 * server, so while the editor holds unsaved edits Accept waits rather than replace them.
 */

import { Fragment, useState } from "react";
import { Sparkles, X } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { ListCard } from "@/components/callSentence";
import { Panel } from "@/components/console/panel";
import { ProblemNotice, QUIET_ICON_BUTTON, formatIST } from "@/components/ui";
import { latestFailure } from "@/lib/api/latestOutcome";
import type { LeadSuggestion, LeadSuggestionsApi } from "@/lib/api/leadSuggestions";

const SOURCE: Readonly<Record<LeadSuggestion["source"], string>> = {
  purpose: "What it's for",
  script: "Script",
  business: "Business details",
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

const CHECKING = "Checking what it’s for, the script and recent calls…";

/** Nothing to answer and nothing that went wrong: one line says so, under the list (`SuggestionsLine`). */
function isQuiet({ query, accept, acceptAll, dismiss, check, kept }: LeadSuggestionsApi): boolean {
  return (
    query.data?.suggestions.length === 0 && !kept && !check.error && !dismiss.error && latestFailure(accept, acceptAll) == null
  );
}

function CheckButton({ api: { check, checkHeld }, label }: { api: LeadSuggestionsApi; label: string }) {
  const checking = useActionFeedback(check, { errorDisplay: "inline" });
  return (
    <ActionButton
      variant="text"
      className="shrink-0"
      status={checking.status}
      retryable={checking.retryable}
      pendingLabel="Starting…"
      disabled={checkHeld !== null}
      title={checkHeld ?? undefined}
      onClick={() => check.mutate()}
    >
      {label}
    </ActionButton>
  );
}

/**
 * While there is nothing to answer: when it was last checked, and the button to check again. Apart
 * from the card above the list, which stays mounted to say what the last answer did.
 */
export function SuggestionsLine({ api, canWrite, audience }: { api: LeadSuggestionsApi; canWrite: boolean; audience: "client" | "operator" }) {
  const data = api.query.data;
  if (!data || !isQuiet(api)) return null;
  const reading = data.state === "queued" || data.state === "running";
  return (
    <div data-place="evening" className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl bg-(--place-tint)/45 px-4 py-2.5">
      <Sparkles aria-hidden className="size-4 shrink-0 text-(--place)" />
      <p role="status" aria-live="polite" className="min-w-0 flex-1 text-meta text-ink">
        {reading ? <span className="text-shimmer">{CHECKING}</span> : <Status state={data.state} checkedAt={data.checked_at} audience={audience} />}
      </p>
      {canWrite && !reading ? <CheckButton api={api} label={data.state === "none" ? "Check now" : "Check again"} /> : null}
    </div>
  );
}

/** The changes that wait for an answer, over the list they would change. */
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
  const { query, accept, acceptAll, undo, dismiss, check } = api;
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
  const failed = latestFailure(accept, acceptAll);
  const data = query.data;
  if (!data) {
    // Still loading: nothing, so the editor below does not jump. A failed read says so with a
    // retry; hidden, it took "Check now" and every waiting change with it.
    if (!query.isError) return null;
    return (
      <Panel>
        <ProblemNotice what="The suggested changes did not load." error={query.error} onRetry={() => void query.refetch()} />
      </Panel>
    );
  }
  const busy = acceptAll.isPending || accept.isPending || dismiss.isPending || undo.isPending;
  const reading = data.state === "queued" || data.state === "running";
  const suggestions = data.suggestions;
  const count = suggestions.length;

  const checkAgain = (label: string) => <CheckButton api={api} label={label} />;
  const mayCheck = canWrite && !reading;

  if (isQuiet(api)) return null;

  return (
    <ListCard
      title={count === 0 ? "Suggestions" : count === 1 ? "1 suggestion" : `${count} suggestions`}
      info={
        count > 0 ? (
          <>
            <p>
              {audience === "client" ? "Nothing changes until you accept." : "Nothing changes until one is accepted."} One
              turned down is not offered again.
            </p>
            {mayCheck ? <div>{checkAgain("Check again")}</div> : null}
          </>
        ) : undefined
      }
      end={
        count === 0 ? (
          mayCheck ? checkAgain(data.state === "none" ? "Check now" : "Check again") : null
        ) : canWrite && count > 1 ? (
          <ActionButton
            variant="text"
            className="shrink-0"
            status={acceptingAll.status}
            retryable={acceptingAll.retryable}
            pendingLabel="Accepting…"
            // `dirty`'s reason is printed below; a single accept or dismiss holds it too.
            disabled={dirty || accept.isPending || dismiss.isPending}
            onClick={() => acceptAll.mutate(suggestions.map((s) => s.id))}
          >
            Accept all
          </ActionButton>
        ) : null
      }
    >
      <p role="status" aria-live="polite" className="py-3 text-body text-ink-muted empty:hidden">
        {reading ? (
          <span className="text-shimmer">{CHECKING}</span>
        ) : count ? null : (
          <Status state={data.state} checkedAt={data.checked_at} audience={audience} />
        )}
      </p>

      {count > 0 && (
        <ul className="divide-y divide-line">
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

      {dirty && count > 0 && canWrite && (
        <p className="pb-3 text-meta text-ink-muted">Save or undo the changes below to accept one.</p>
      )}
      {api.kept ? (
        <div className="space-y-2 pb-3">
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
        failed != null && <div className="pb-3"><ProblemNotice error={failed} /></div>
      )}
      {dismiss.error && <div className="pb-3"><ProblemNotice error={dismiss.error} /></div>}
      {check.error && <div className="pb-3"><ProblemNotice error={check.error} /></div>}
    </ListCard>
  );
}

/** The change as one sentence, with what it adds or takes away standing in it. */
function Change({ suggestion: s }: { suggestion: LeadSuggestion }) {
  const gone = removes(s);
  const values = s.values.map((value, index) => (
    <Fragment key={value}>
      <span className={`rounded-md bg-ink/[0.06] px-2 py-0.5 text-meta ${gone ? "text-ink-muted line-through" : ""}`}>{value}</span>
      {index < s.values.length - 1 ? <span className="sr-only">,</span> : null}{" "}
    </Fragment>
  ));
  const field = <b className="font-semibold">{s.field_label}</b>;
  if (s.kind === "add_choices") return <>Add {values}to {field}</>;
  if (s.kind === "remove_choices") return <>Remove {values}from {field}</>;
  if (s.kind === "remove_fields") return <>Stop noting {values}</>;
  return s.values.length > 0 ? <>New detail: {field} {values}</> : <>New detail: {field}, in their words</>;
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
    <li className="py-3">
      <div className="flex items-center gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-body leading-relaxed text-ink [overflow-wrap:anywhere]">
            <Change suggestion={s} />
          </p>
          <p className="text-meta text-ink-muted">
            {evidence(s)}.{" "}
            <button
              type="button"
              className="relative rounded-sm font-semibold text-brand-strong hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:after:absolute touch:after:-inset-3 touch:after:content-['']"
              aria-expanded={why}
              aria-label={`${why ? "Hide" : "Why?"}: ${rowName(s)}`}
              aria-controls={reasonId}
              onClick={() => setWhy((open) => !open)}
            >
              {why ? "Hide" : "Why"}
            </button>
          </p>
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
