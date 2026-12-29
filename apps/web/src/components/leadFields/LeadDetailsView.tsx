"use client";

/**
 * LEAD DETAILS — the screen, for the client and for an operator.
 *
 * Founder decision 15 (10 Oct 2026): every lead carries a fixed core whatever the business,
 * which the client names in their own words. D-1028/D-1029 (22 Nov 2026): what else a call
 * notes belongs to its campaign or inbound line, so the screen shows one card per job, each
 * the same "What it notes" editor the job's own page shows (`campaigns/CampaignNotes.JobNotes`),
 * with its suggested changes and an Import menu. Above them, the business's starting set:
 * what a new campaign or line starts with, which the AI draft and "Start again" put onto the
 * ticked jobs (`ApplyToJobs`).
 *
 * The data and the writes are passed in, and the per-job reads and writes come from a
 * `JobNotesSource`, so the client screen and the operator's screen render one component and
 * differ only in which endpoints they call (`lib/api/leadFields.ts`).
 */

import { useState, type ReactNode } from "react";
import Link from "next/link";
import { ChevronRight, ListChecks, ListStart, Lock, Pencil, Plus } from "lucide-react";
import type { UseMutationResult } from "@tanstack/react-query";

import {
  JobNotes,
  JobNotesSourceProvider,
  lineNotesTakeEffect,
  notesTakeEffect,
  type JobNotesSource,
  type OfferedSet,
} from "@/app/c/[slug]/campaigns/CampaignNotes";
import { FoldGroup, FoldSection } from "@/app/c/[slug]/campaigns/FoldSection";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { useToast } from "@/components/arc/toast";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { ConfirmDialog } from "@/components/confirmDialog";
import { AskAssistant } from "@/components/copilot/AskAssistant";
import { RowCards } from "@/components/callSentence";
import { Drawer } from "@/components/console/drawer";
import { EmptyState } from "@/components/console/emptyState";
import { Section, TEXT_ACTION } from "@/components/console/section";
import {
  FIELD,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON,
  Skeleton,
  formatIST,
} from "@/components/ui";
import type { JobKind } from "@/lib/api/campaignWorkspace";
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
import { InOrder, PageColumns, Panel } from "@/components/console/panel";
import { lookup } from "@/lib/lookup";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { Why } from "@/components/why";

import { LeadPart } from "./LeadPart";
import { ApplyToJobs, JobStatusPill, appliedSentence, useJobPicks } from "./ApplyToJobs";

/** A step of its own in the old look; inside a panel the panel is the frame. */
const OWN_BOX =
  "rounded-card border border-line p-4 [[data-slot=panel]_&]:rounded-none [[data-slot=panel]_&]:border-0 [[data-slot=panel]_&]:p-0";

/** The core, in the owner's words. The server's labels head each row; these explain them. */
const CORE_MEANING: Readonly<Record<string, string>> = {
  name: "Who called",
  need: "What they want, or why they called",
  preferred_time: "When they'd like it, or a time to call back",
  other_number: "Another number they asked to be reached on",
  language: "The language they spoke",
  notes: "Anything else worth knowing before you call back",
};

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

/** Where a job's own page is, and where a new one is made; null where this realm has none. */
export interface JobLinks {
  open: (kind: JobKind, jobId: string) => string;
  create: (kind: JobKind) => string;
}

export function LeadDetailsView({
  data,
  audience,
  canWrite,
  writeReason,
  writes,
  source,
  links,
  after,
  side,
}: {
  data: LeadFields;
  /** "client" speaks to the owner ("your business"); "operator" names the client. */
  audience: "client" | "operator";
  canWrite: boolean;
  writeReason: string | null;
  writes: LeadDetailsWrites;
  source: JobNotesSource;
  links: JobLinks | null;
  /** More rows under the campaigns and lines (`FoldSection`s). Passing them makes every part a row that says
   *  what it holds and opens in place; without them each is a panel, as an operator reads it. */
  after?: ReactNode;
  /** Under "Always captured", beside the lists. Passing it lays the panels out in two columns. */
  side?: ReactNode;
}) {
  const rows = after !== undefined;
  const your = audience === "client" ? "your" : "this client's";
  const campaigns = data.jobs.filter((job) => job.kind === "campaign");
  const lines = data.jobs.filter((job) => job.kind === "line");
  const core = (
    <CoreFields
      row={rows}
      data={data}
      reload={writes.reload}
      canWrite={canWrite}
      rename={writes.nameCore}
      audience={audience}
    />
  );
  const drafted = data.draft?.status === "done" && !data.draft.reviewed ? data.draft.fields.length : 0;
  const drafting = data.draft?.status === "queued" || data.draft?.status === "running";
  const lists = (
    <>
      <LeadPart
        row={rows}
        id="new-ones-start-with"
        tone="generate"
        icon={ListStart}
        title="New campaigns and lines start with"
        description={origin(data, your)}
        value={drafting ? "Being drafted" : data.starting_fields.map((field) => field.label).join(", ") || "Only the fixed details"}
        aside={drafted > 0 ? `${drafted} to check` : undefined}
      >
        <StartingSet data={data} canWrite={canWrite} writes={writes} audience={audience} />
      </LeadPart>

      <JobNotesSourceProvider source={source}>
        <JobList
          kind="campaign"
          jobs={campaigns}
          data={data}
          canWrite={canWrite}
          writeReason={writeReason}
          links={links}
          audience={audience}
          source={source}
        />
        <JobList
          kind="line"
          jobs={lines}
          data={data}
          canWrite={canWrite}
          writeReason={writeReason}
          links={links}
          audience={audience}
          source={source}
        />
      </JobNotesSourceProvider>
    </>
  );
  const refusal = writeReason ? <RestrictionNote reason={writeReason} /> : null;
  if (rows)
    return (
      <FoldGroup rows>
        {refusal}
        {core}
        {lists}
        <GroupName>Stages and endings</GroupName>
        {after}
      </FoldGroup>
    );
  if (side !== undefined)
    return (
      <>
        {refusal}
        <PageColumns
          mixed
          side={
            <>
              <InOrder place={1}>{core}</InOrder>
              <InOrder place={3}>{side}</InOrder>
            </>
          }
        >
          <InOrder place={2}>
            <div className="flex flex-col gap-(--panel-gap)">
              {lists}
            </div>
          </InOrder>
        </PageColumns>
      </>
    );
  return (
    <div className="max-w-3xl space-y-10">
      <p className="max-w-prose text-body text-ink-muted [text-wrap:pretty]">{LEAD_DETAILS_LINE}</p>
      {refusal}
      {core}
      {lists}
    </div>
  );
}

/** A quiet heading between two runs of rows. */
function GroupName({ children }: { children: ReactNode }) {
  return <h2 className="-mb-3 px-0.5 text-body font-semibold text-ink-muted">{children}</h2>;
}

/** What the screen is for, in one line: over the operator's view. */
export const LEAD_DETAILS_LINE = "What agents write down on each call.";

/** `CoreLabelsIn.labels`' limit (`lead_fields.CORE_LABEL_MAX_CHARS`). */
const CORE_LABEL_MAX = 40;

const labelsOf = (data: LeadFields) => Object.fromEntries(data.core_fields.map((f) => [f.key, f.label]));

function CoreFields({
  row,
  data,
  reload,
  canWrite,
  rename,
  audience,
}: {
  row: boolean;
  data: LeadFields;
  reload: () => Promise<LeadFields>;
  canWrite: boolean;
  audience: "client" | "operator";
  rename: UseMutationResult<LeadFields, Error, CoreLabelsIn>;
}) {
  const fields = data.core_fields;
  const defaults = data.core_default_labels;
  const [names, setNames] = useState<Record<string, string> | null>(null);
  // The names this edit was opened on, which a save says it is changing.
  const [began, setBegan] = useState(data);
  const renaming = useActionFeedback(rename, { errorDisplay: "inline", successToast: "Names saved" });
  const editing = names !== null;
  useUnsavedGuard(editing && fields.some((f) => (names?.[f.key] ?? "").trim() !== f.label));
  const start = () => {
    rename.reset();
    setBegan(data);
    setNames(labelsOf(data));
  };
  const save = () => {
    if (!names) return;
    // A name left as the default, or cleared, is sent blank: the platform's name again.
    const labels: CoreLabelsIn["labels"] = Object.fromEntries(
      fields.map((f) => {
        const typed = (names[f.key] ?? "").trim();
        return [f.key, typed === lookup(defaults, f.key) ? "" : typed];
      }),
    );
    rename.mutate({ labels, expected_digest: began.core_labels_digest }, { onSuccess: () => setNames(null) });
  };
  const loadLatest = async () => {
    const latest = await reload();
    const opened = labelsOf(began);
    setNames((typed) => {
      if (!typed) return typed;
      const mine = Object.entries(typed).filter(([key, name]) => name !== opened[key]);
      return { ...labelsOf(latest), ...Object.fromEntries(mine) };
    });
    setBegan(latest);
    rename.reset();
  };
  return (
    <LeadPart
      row={row}
      id="always-captured"
      tone="details"
      icon={Lock}
      value={fields.map((field) => field.label).join(", ")}
      title="Always captured"
      description={audience === "client" ? "On every call. Name them in your own words." : "On every call, by the names they use."}
      action={
        canWrite && !editing ? (
          <button type="button" className={TEXT_ACTION} onClick={start}>
            <Pencil aria-hidden className="h-3.5 w-3.5" />
            Rename
          </button>
        ) : undefined
      }
    >
      {editing ? (
        <form
          noValidate
          className="space-y-4"
          onSubmit={(event) => {
            event.preventDefault();
            save();
          }}
        >
          <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-8 gap-y-3">
            {fields.map((field) => (
              <li key={field.key} className="min-w-0">
                <label className="block">
                  <span className="block text-meta text-ink-muted">
                    {lookup(CORE_MEANING, field.key) ?? lookup(defaults, field.key)}
                  </span>
                  <input
                    value={names[field.key] ?? ""}
                    maxLength={CORE_LABEL_MAX}
                    placeholder={lookup(defaults, field.key)}
                    onChange={(event) => setNames({ ...names, [field.key]: event.target.value })}
                    className={FIELD}
                  />
                </label>
              </li>
            ))}
          </ul>
          <p className="text-meta text-ink-muted">Leave one empty to use the usual name.</p>
          {rename.error ? <ProblemNotice error={rename.error} /> : null}
          {isChangedElsewhere(rename.error) ? <LoadTheLatest onLoad={loadLatest} /> : null}
          <div className="flex flex-wrap items-center gap-3">
            <ActionButton type="submit" status={renaming.status} pendingLabel="Saving…">
              Save names
            </ActionButton>
            <button type="button" className={SECONDARY_BUTTON} onClick={() => setNames(null)}>
              Cancel
            </button>
          </div>
        </form>
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(11rem,100%),1fr))] gap-x-8 gap-y-3">
          {fields.map((field) => (
            <li key={field.key} className="flex min-w-0 items-start gap-2">
              <Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-faint" />
              <span className="min-w-0">
                <span className="block text-body font-semibold text-ink">{field.label}</span>
                {lookup(CORE_MEANING, field.key) && (
                  <span className="block text-meta text-ink-muted">{lookup(CORE_MEANING, field.key)}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </LeadPart>
  );
}

/** New campaigns and lines start with what the owner kept of the draft, whatever the type. */
export function keptDraft(data: Pick<LeadFields, "draft">): boolean {
  const { draft } = data;
  return draft?.status === "done" && draft.reviewed && draft.fields.length > 0;
}

/** Where the starting set came from; nothing while there is none to speak of. */
function origin(data: LeadFields, your: string): ReactNode {
  if (data.draft?.status === "queued" || data.draft?.status === "running") return undefined;
  if (data.draft?.status === "done" && !data.draft.reviewed) {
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

function StartingSet({
  data,
  canWrite,
  writes,
  audience,
}: {
  data: LeadFields;
  canWrite: boolean;
  writes: LeadDetailsWrites;
  audience: "client" | "operator";
}) {
  const status = data.draft?.status;
  if (status === "queued" || status === "running") return <Drafting audience={audience} />;
  const noFieldsAnywhere = data.jobs.every((job) => job.fields.length === 0) && data.starting_fields.length === 0;
  const offering = data.can_draft && noFieldsAnywhere;
  return (
    <div className="space-y-6">
      {offering && (
        <DraftOffer data={data} canWrite={canWrite} draft={writes.draft} audience={audience} />
      )}
      {data.draft?.status === "done" && !data.draft.reviewed ? (
        <DraftReview
          draft={data.draft}
          jobs={data.jobs}
          canWrite={canWrite}
          review={writes.review}
          audience={audience}
        />
      ) : (
        // The offer above already says there is nothing here yet.
        !offering && <StartAgain data={data} canWrite={canWrite} replace={writes.replace} />
      )}
    </div>
  );
}

function Drafting({ audience }: { audience: "client" | "operator" }) {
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

function DraftOffer({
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
function DraftReview({
  draft,
  jobs,
  canWrite,
  review,
  audience,
}: {
  draft: LeadFieldsDraft;
  jobs: LeadFieldsJob[];
  canWrite: boolean;
  review: LeadDetailsWrites["review"];
  audience: "client" | "operator";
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
          <ApplyToJobs jobs={jobs} picks={picks} disabled={!canWrite || busy} legend="Add them to" />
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

/** The starting set's names, and "Start again" onto the ticked jobs. */
function StartAgain({
  data,
  canWrite,
  replace,
}: {
  data: LeadFields;
  canWrite: boolean;
  replace: LeadDetailsWrites["replace"];
}) {
  const [open, setOpen] = useState(false);
  const fields = data.starting_fields;
  if (fields.length === 0) {
    return <p className="text-sm text-ink-muted">Only the fixed details. Add more on each campaign or line.</p>;
  }
  return (
    <div className="space-y-4">
      <ul aria-label="Starting details" className="flex flex-wrap gap-1.5">
        {fields.map((field) => (
          <li key={field.key} className="rounded bg-ink/[0.06] px-2 py-0.5 text-sm text-ink">
            {field.label}
          </li>
        ))}
      </ul>
      {canWrite && data.jobs.length > 0 && !open && (
        <button type="button" className={TEXT_ACTION} onClick={() => setOpen(true)}>
          Use on campaigns and lines
        </button>
      )}
      {open && (
        <StartAgainPanel
          jobs={data.jobs}
          fields={fields}
          replace={replace}
          onClose={() => setOpen(false)}
        />
      )}
    </div>
  );
}

function StartAgainPanel({
  jobs,
  fields,
  replace,
  onClose,
}: {
  jobs: LeadFieldsJob[];
  fields: LeadField[];
  replace: LeadDetailsWrites["replace"];
  onClose: () => void;
}) {
  const picks = useJobPicks(jobs);
  const [confirming, setConfirming] = useState(false);
  const feedback = useActionFeedback(replace, { errorDisplay: "inline" });
  return (
    <div className={`space-y-3 ${OWN_BOX}`}>
      <ApplyToJobs jobs={jobs} picks={picks} disabled={replace.isPending} legend="Replace the list on" />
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

const LIST_COPY: Record<JobKind, { title: string; empty: string; create: string; hint: string }> = {
  campaign: {
    title: "Campaigns",
    empty: "No campaigns yet",
    create: "New campaign",
    hint: "Each campaign notes its own list.",
  },
  line: {
    title: "Inbound lines",
    empty: "No Inbound lines yet",
    create: "New line",
    hint: "Each line notes its own list.",
  },
};

function JobList({
  kind,
  jobs,
  data,
  canWrite,
  writeReason,
  links,
  audience,
  source,
}: {
  kind: JobKind;
  jobs: LeadFieldsJob[];
  data: LeadFields;
  canWrite: boolean;
  writeReason: string | null;
  links: JobLinks | null;
  audience: "client" | "operator";
  source: JobNotesSource;
}) {
  const copy = LIST_COPY[kind];
  const offered = data.starting_fields.length
    ? { label: data.has_standard_set && !keptDraft(data) ? `Standard ${data.business_type_label.toLowerCase()} details` : "The starting details", fields: data.starting_fields }
    : null;
  const none = (
    <EmptyState
      align="start"
      message={copy.empty}
      hint={audience === "operator" ? "The client has none yet." : "New ones start with the details above."}
      action={
        links && canWrite ? (
          <Link href={links.create(kind)} className={SECONDARY_BUTTON}>
            <Plus aria-hidden className="h-4 w-4" />
            {copy.create}
          </Link>
        ) : undefined
      }
    />
  );
  if (audience === "client")
    return (
      <>
        <GroupName>{copy.title}</GroupName>
        {jobs.length === 0 ? (
          <Panel>{none}</Panel>
        ) : (
          jobs.map((job) => (
            <JobRow
              key={job.id}
              job={job}
              source={source}
              links={links}
              canWrite={canWrite}
              refusal={writeReason ?? undefined}
              offered={offered}
            />
          ))
        )}
      </>
    );
  return (
    <Section panel title={copy.title} description={copy.hint}>
      {jobs.length === 0 ? (
        none
      ) : (
        <JobRows source={source} jobs={jobs} canWrite={canWrite} refusal={writeReason ?? undefined} offered={offered} />
      )}
    </Section>
  );
}

/**
 * The operator's list: a client can have dozens of these, so each is one row that opens its
 * list in a drawer, where the client's own page draws the coloured card its campaigns have.
 */
function JobRows({
  source,
  jobs,
  canWrite,
  refusal,
  offered,
}: {
  source: JobNotesSource;
  jobs: LeadFieldsJob[];
  canWrite: boolean;
  refusal?: string;
  offered: OfferedSet | null;
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const open = jobs.find((job) => job.id === openId);
  return (
    <>
      <ul className="-my-3 divide-y divide-line">
        {jobs.map((job) => (
          <li key={job.id}>
            <button
              type="button"
              aria-haspopup="dialog"
              onClick={() => setOpenId(job.id)}
              className="group -mx-2 flex w-[calc(100%+var(--spacing)*4)] min-w-0 items-center gap-3 rounded-md px-2 py-3 text-left transition-colors duration-(--duration-fast) hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
            >
              <span className="min-w-0 flex-1">
                <span className="block text-body font-semibold text-ink [overflow-wrap:anywhere]">{job.name}</span>
                <span className="block text-meta text-ink-muted">
                  {job.agent_name}, {job.fields.length === 1 ? "1 detail" : `${job.fields.length} details`}
                  <Waiting source={source} job={job} />
                </span>
              </span>
              <JobStatusPill job={job} />
              <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-ink-faint group-hover:text-ink" />
            </button>
          </li>
        ))}
      </ul>
      {open && (
        <Drawer
          open
          width="lg"
          onClose={() => setOpenId(null)}
          title={open.name}
          description={`What its calls write down, in ${open.agent_name}'s voice.`}
        >
          <JobNotes
            bare
            kind={open.kind}
            jobId={open.id}
            canWrite={canWrite}
            refusal={refusal}
            offered={offered}
            takeEffect={(now) => (open.kind === "campaign" ? notesTakeEffect(now, open.status) : lineNotesTakeEffect(now))}
          />
        </Drawer>
      )}
    </>
  );
}

/** ", 2 changes suggested" for a closed row, which otherwise hides them until it is opened. */
function Waiting({ source, job }: { source: JobNotesSource; job: LeadFieldsJob }) {
  const count = source.useSuggestions(job.kind, job.id).query.data?.suggestions.length ?? 0;
  if (count === 0) return null;
  return (
    <>
      , <b className="font-semibold text-ink">{count === 1 ? "1 change" : `${count} changes`} suggested</b>
    </>
  );
}

/**
 * One campaign or line on the client's page: what it notes as the row's value, its suggested changes as the
 * chip, and the same editor its own page has once it is open.
 */
function JobRow({
  job,
  source,
  links,
  canWrite,
  refusal,
  offered,
}: {
  job: LeadFieldsJob;
  source: JobNotesSource;
  links: JobLinks | null;
  canWrite: boolean;
  refusal?: string;
  offered: OfferedSet | null;
}) {
  // The same reads its editor makes, so the row follows a save and an accepted change.
  const notes = source.useNotes(job.kind, job.id);
  const waiting = source.useSuggestions(job.kind, job.id).query.data?.suggestions.length ?? 0;
  const fields = notes.data?.fields ?? job.fields;
  return (
    <FoldSection
      id={`${job.kind}-notes-${job.id}`}
      title={job.name}
      tone="details"
      icon={ListChecks}
      value={fields.map((field) => field.label).join(", ") || "Name and number only"}
      aside={waiting > 0 ? (waiting === 1 ? "1 suggestion" : `${waiting} suggestions`) : undefined}
      hint={LIST_COPY[job.kind].hint}
      info={`The agent asks for these on this ${job.kind}'s calls and writes them down for each person.`}
    >
      <RowCards>
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-muted">
          <JobStatusPill job={job} />
          <JobHint job={job} links={links} />
        </div>
        <JobNotes
          bare
          kind={job.kind}
          jobId={job.id}
          canWrite={canWrite}
          refusal={refusal}
          offered={offered}
          takeEffect={(now) => (job.kind === "campaign" ? notesTakeEffect(now, job.status) : lineNotesTakeEffect(now))}
        />
      </RowCards>
    </FoldSection>
  );
}

function JobHint({ job, links }: { job: LeadFieldsJob; links: JobLinks | null }): ReactNode {
  return (
    <span className="flex flex-wrap items-center gap-x-2">
      <span>In {job.agent_name}&apos;s voice.</span>
      {links && (
        <Link href={links.open(job.kind, job.id)} className="relative font-emphasis text-brand-strong hover:underline touch:after:absolute touch:after:-inset-x-1 touch:after:-inset-y-3 touch:after:content-['']">
          {job.kind === "campaign" ? "Open the campaign" : "Open the line"}
        </Link>
      )}
    </span>
  );
}

