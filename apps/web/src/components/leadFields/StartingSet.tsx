"use client";

/**
 * WHAT A NEW CAMPAIGN OR LINE STARTS WITH (D-1029): the business's starting set, the one AI draft
 * of it and putting it onto the ticked jobs (`ApplyToJobs`). The client's page and the operator's
 * draw these same pieces, each in its own frame.
 */

import { useState, type ReactNode } from "react";
import type { UseMutationResult } from "@tanstack/react-query";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { ConfirmDialog } from "@/components/confirmDialog";
import { AskAssistant } from "@/components/copilot/AskAssistant";
import { NoticeBox, ProblemNotice, SECONDARY_BUTTON, Skeleton, formatIST } from "@/components/ui";
import { Why } from "@/components/why";
import type {
  CoreLabelsIn,
  DraftRequestOut,
  DraftReviewIn,
  DraftReviewOut,
  JobRef,
  LeadField,
  LeadFields,
  LeadFieldsDraft,
  LeadFieldsJob,
  ReplaceOut,
} from "@/lib/api/leadFields";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";

import { ApplyToJobs, appliedSentence, useJobPicks, type JobStateMark } from "./ApplyToJobs";

/** A step of its own in the old look; inside a panel the panel is the frame. */
const OWN_BOX =
  "rounded-card border border-line p-4 [[data-slot=panel]_&]:rounded-none [[data-slot=panel]_&]:border-0 [[data-slot=panel]_&]:p-0";

export interface LeadDetailsWrites {
  /** The operator's button. On the client's screen the draft is asked of Pip (D-821). */
  draft?: UseMutationResult<DraftRequestOut, Error, void>;
  /** The owner's review of a finished draft: keep these keys, on these jobs. Client only. */
  review?: UseMutationResult<DraftReviewOut, Error, DraftReviewIn>;
  /** The starting set onto the ticked jobs. */
  replace: UseMutationResult<ReplaceOut, Error, { jobs: JobRef[] }>;
  /** The client's names for the core details. */
  nameCore: UseMutationResult<LeadFields, Error, CoreLabelsIn>;
  /** Read the lead details again now. Rejects when it cannot. */
  reload: () => Promise<LeadFields>;
}

/** A draft is being written now. */
export function isDrafting(data: Pick<LeadFields, "draft">): boolean {
  return data.draft?.status === "queued" || data.draft?.status === "running";
}

/** The finished draft nobody has gone through yet; null when none waits. */
export function draftToCheck(data: Pick<LeadFields, "draft">): LeadFieldsDraft | null {
  return data.draft?.status === "done" && !data.draft.reviewed ? data.draft : null;
}

/** The draft is offered where nothing is noted beyond the core, anywhere. */
export function offersDraft(data: Pick<LeadFields, "can_draft" | "jobs" | "starting_fields">): boolean {
  return data.can_draft && data.starting_fields.length === 0 && data.jobs.every((job) => job.fields.length === 0);
}

/** New campaigns and lines start with what the owner kept of the draft, whatever the type. */
export function keptDraft(data: Pick<LeadFields, "draft">): boolean {
  const { draft } = data;
  return draft?.status === "done" && draft.reviewed && draft.fields.length > 0;
}

/** Where the starting set came from; nothing while there is none to speak of. */
export function origin(data: LeadFields, your: string): ReactNode {
  if (isDrafting(data)) return undefined;
  if (draftToCheck(data)) {
    return (
      <>
        Drafted from {your} business profile. Nothing changes until they are kept.
      </>
    );
  }
  if (data.draft && keptDraft(data)) {
    const when = data.draft.completed_at ? ` on ${formatIST(data.draft.completed_at)}` : "";
    return (
      <>
        Drafted from {your} business profile{when}.{" "}
        <Why inline>They won&apos;t be drafted again. Each campaign and line keeps its own list.</Why>
      </>
    );
  }
  if (data.starting_fields.length === 0) return undefined;
  if (data.has_standard_set) {
    return <>Standard details for {data.business_type_label.toLowerCase()}.</>;
  }
  return <>What a new campaign or line notes first.</>;
}

export function Drafting({ audience }: { audience: "client" | "operator" }) {
  return (
    <div className="space-y-3">
      <p role="status" aria-live="polite" className="text-sm text-ink-muted">
        {audience === "client" ? "Drafting your details." : "Drafting their details."} About a minute.
      </p>
      <Skeleton rows={4} label="Drafting the business profile" />
    </div>
  );
}

/** What the client asks Pip; the operator's screen keeps its own button. */
export const DRAFT_REQUEST = "Draft what my calls should note, from my business profile.";

export function DraftOffer({
  data,
  canWrite,
  draft,
  audience,
}: {
  data: LeadFields;
  canWrite: boolean;
  draft: LeadDetailsWrites["draft"];
  audience: "client" | "operator";
}) {
  const failed = data.draft?.status === "failed";
  return (
    <div className={OWN_BOX}>
      <p className="text-body font-semibold text-ink">
        {failed ? "The details could not be drafted last time." : "Nothing here yet."}
      </p>
      <p className="mt-1 max-w-prose text-sm text-ink-muted [text-wrap:pretty]">
        {audience === "client" ? ASSISTANT_NAME : "WHYB Voice"} can draft these for you.{" "}
        <Why inline label="How it works">
          Drafted from what {audience === "client" ? "you sell" : "it sells"} and what callers
          ask. You choose what to keep and which campaigns and lines get it. Fill in the business
          profile first for a better draft.
        </Why>
      </p>
      {draft?.error && (
        <div className="mt-3">
          <ProblemNotice error={draft.error} />
        </div>
      )}
      {draft ? (
        <ActionButton
          className="mt-3"
          status={draft.isPending ? "pending" : "idle"}
          pendingLabel="Starting…"
          disabled={!canWrite}
          onClick={() => draft.mutate()}
        >
          {failed ? "Try again" : "Draft from the business profile"}
        </ActionButton>
      ) : (
        <AskAssistant
          label={`Let ${ASSISTANT_NAME} draft them`}
          prompt={DRAFT_REQUEST}
          size="md"
          disabled={!canWrite}
          className="mt-3"
        />
      )}
    </div>
  );
}

/**
 * THE DRAFT, KEPT FIELD BY FIELD (D-821), and the campaigns and lines that take it (D-1029).
 * Every field starts ticked, and every job nobody customised. What is kept is also what a new
 * campaign or line starts with. Once reviewed, it is never offered again. An operator sees it
 * and waits for the owner.
 */
export function DraftReview({
  draft,
  jobs,
  canWrite,
  review,
  audience,
  state,
}: {
  draft: LeadFieldsDraft;
  jobs: LeadFieldsJob[];
  canWrite: boolean;
  review: LeadDetailsWrites["review"];
  audience: "client" | "operator";
  state?: JobStateMark;
}) {
  const [kept, setKept] = useState<Set<string>>(() => new Set(draft.fields.map((f) => f.key)));
  const picks = useJobPicks(jobs);
  const toasts = useToast();
  // From the write's own promise: this panel gives way to the kept list before a callback of its
  // own could say how many campaigns took the details.
  const send = (body: DraftReviewIn) =>
    void review
      ?.mutateAsync(body)
      .then((answer) =>
        toasts.toast({
          kind: "success",
          title: body.keep.length === 0 ? "None kept" : body.keep.length === 1 ? "1 detail kept" : `${body.keep.length} details kept`,
          description: body.jobs?.length ? appliedSentence(answer) : undefined,
        }),
      )
      // The refusal stands above the buttons.
      .catch(() => undefined);
  const count = kept.size;
  const owner = audience === "client" && review !== undefined;
  const busy = review?.isPending ?? false;
  const keepingNone = review?.variables?.keep.length === 0;
  return (
    <section aria-labelledby="draft-review-heading" className={`space-y-4 ${OWN_BOX}`}>
      <div>
        <h3 id="draft-review-heading" className="text-body font-semibold text-ink">
          {draft.fields.length === 1 ? "1 drafted detail" : `${draft.fields.length} drafted details`}
        </h3>
        <p className="mt-1 text-sm text-ink-muted">
          {owner ? "Untick what you don't want." : "Waiting for the owner to keep the ones that fit."}{" "}
          {owner ? <Why inline>What you keep is what new campaigns and lines start with.</Why> : null}
        </p>
      </div>
      <ul className="divide-y divide-line border-y border-line">
        {draft.fields.map((field) => {
          const on = kept.has(field.key);
          return (
            <li key={field.key}>
              <label className={`flex items-start gap-3 py-2.5 ${owner ? "cursor-pointer" : ""} ${on ? "" : "opacity-55"}`}>
                {owner && (
                  <input
                    type="checkbox"
                    className="mt-1"
                    checked={on}
                    disabled={!canWrite || busy}
                    onChange={(e) =>
                      setKept((current) => {
                        const next = new Set(current);
                        if (e.target.checked) next.add(field.key);
                        else next.delete(field.key);
                        return next;
                      })
                    }
                  />
                )}
                <span className="min-w-0">
                  <span className="block text-body font-semibold text-ink">{field.label}</span>
                  {field.reason && <span className="block text-xs text-ink-muted">{field.reason}</span>}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      {owner && review && (
        <>
          <ApplyToJobs jobs={jobs} picks={picks} disabled={!canWrite || busy} legend="Add them to" state={state} />
          {review.error && <ProblemNotice error={review.error} />}
          <div className="flex flex-wrap items-center gap-2">
            {/* The pressed one spins; the other is held. "Keep none" is the only press that
                sends an empty `keep`, since Keep needs at least one ticked. */}
            <ActionButton
              status={busy && !keepingNone ? "pending" : "idle"}
              pendingLabel="Keeping…"
              disabled={!canWrite || count === 0 || (busy && keepingNone)}
              onClick={() => send({ keep: [...kept], jobs: picks.refs })}
            >
              {count === draft.fields.length ? `Keep all ${count}` : `Keep ${count} of ${draft.fields.length}`}
            </ActionButton>
            <ActionButton
              variant="secondary"
              status={busy && keepingNone ? "pending" : "idle"}
              disabled={!canWrite || (busy && !keepingNone)}
              onClick={() => send({ keep: [], jobs: [] })}
            >
              Keep none
            </ActionButton>
          </div>
        </>
      )}
    </section>
  );
}

export function StartAgainPanel({
  jobs,
  fields,
  replace,
  onClose,
  state,
}: {
  jobs: LeadFieldsJob[];
  fields: LeadField[];
  replace: LeadDetailsWrites["replace"];
  onClose: () => void;
  state?: JobStateMark;
}) {
  const picks = useJobPicks(jobs);
  const [confirming, setConfirming] = useState(false);
  const feedback = useActionFeedback(replace, { errorDisplay: "inline" });
  return (
    <div className={`space-y-3 ${OWN_BOX}`}>
      <ApplyToJobs jobs={jobs} picks={picks} disabled={replace.isPending} legend="Replace the list on" state={state} />
      {replace.data && !confirming && (
        <NoticeBox tone="ok" role="status">
          {appliedSentence(replace.data)}
        </NoticeBox>
      )}
      {replace.error && !confirming && <ProblemNotice error={replace.error} />}
      <div className="flex flex-wrap items-center gap-2">
        {/* Opens the confirmation, whose own button carries the work; held while it runs. */}
        <ActionButton
          disabled={picks.refs.length === 0 || replace.isPending}
          onClick={() => {
            replace.reset();
            setConfirming(true);
          }}
        >
          {picks.refs.length === 0 ? "Replace" : `Replace on ${picks.refs.length}`}
        </ActionButton>
        <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>
          Close
        </button>
      </div>
      {confirming && (
        <ConfirmDialog
          title={`Replace the list on ${picks.refs.length === 1 ? "1 campaign or line" : `${picks.refs.length} campaigns and lines`}?`}
          confirmLabel="Replace"
          pendingLabel="Replacing…"
          status={feedback.status}
          successLabel="Replaced"
          error={replace.error}
          onCancel={() => setConfirming(false)}
          onConfirm={() => replace.mutate(
              { jobs: picks.refs },
              {
                onSuccess: () => {
                  setConfirming(false);
                  picks.setPicked(new Set());
                },
              },
            )}
        >
          <p>From their next call they will note:</p>
          <ul className="list-disc space-y-0.5 pl-5">
            {fields.map((field) => (
              <li key={field.key}>{field.label}</li>
            ))}
          </ul>
          <p>Past answers stay where they are.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
