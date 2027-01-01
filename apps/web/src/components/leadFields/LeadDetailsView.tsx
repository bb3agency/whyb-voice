"use client";

/**
 * WHAT IS NOTED, as an operator reads and changes it for one client. The client's own page is
 * `WhatIsNoted`.
 *
 * Founder decision 15 (10 Oct 2026): every lead carries a fixed core whatever the business,
 * which the client names in their own words. D-1028/D-1029 (22 Nov 2026): what else a call
 * notes belongs to its campaign or inbound line, so each job is a row that opens the same "What it
 * notes" editor the job's own page shows (`campaigns/CampaignNotes.JobNotes`). Above them, the
 * business's starting set (`StartingSet`).
 *
 * The per-job reads and writes come from a `JobNotesSource`, the operator's twins of the client's.
 */

import { useState, type ReactNode } from "react";
import { ChevronRight, Lock, Pencil } from "lucide-react";
import type { UseMutationResult } from "@tanstack/react-query";

import {
  JobNotes,
  JobNotesSourceProvider,
  lineNotesTakeEffect,
  notesTakeEffect,
  type JobNotesSource,
  type OfferedSet,
} from "@/app/c/[slug]/campaigns/CampaignNotes";
import { Drawer } from "@/components/console/drawer";
import { EmptyState } from "@/components/console/emptyState";
import { InOrder, PageColumns } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { RestrictionNote } from "@/components/ui";
import type { JobKind } from "@/lib/api/campaignWorkspace";
import type { CoreLabelsIn, LeadFields, LeadFieldsJob } from "@/lib/api/leadFields";

import { JobStatusPill } from "./ApplyToJobs";
import { CoreNamesForm, coreMeaning, useCoreNames } from "./CoreDetails";
import {
  DraftOffer,
  DraftReview,
  Drafting,
  StartAgainPanel,
  draftToCheck,
  isDrafting,
  keptDraft,
  offersDraft,
  origin,
  type LeadDetailsWrites,
} from "./StartingSet";

export function LeadDetailsView({
  data,
  canWrite,
  writeReason,
  writes,
  source,
  side,
}: {
  data: LeadFields;
  canWrite: boolean;
  writeReason: string | null;
  writes: LeadDetailsWrites;
  source: JobNotesSource;
  /** Under "Always captured", beside the lists. Passing it lays the panels out in two columns. */
  side?: ReactNode;
}) {
  const core = <CoreFields data={data} reload={writes.reload} canWrite={canWrite} rename={writes.nameCore} />;
  const ofKind = (kind: JobKind) => (
    <JobList
      kind={kind}
      jobs={data.jobs.filter((job) => job.kind === kind)}
      data={data}
      canWrite={canWrite}
      writeReason={writeReason}
      source={source}
    />
  );
  const lists = (
    <>
      <Section panel title="New campaigns and lines start with" description={origin(data, "this client's")}>
        <StartingSet data={data} canWrite={canWrite} writes={writes} />
      </Section>
      <JobNotesSourceProvider source={source}>
        {ofKind("campaign")}
        {ofKind("line")}
      </JobNotesSourceProvider>
    </>
  );
  const refusal = writeReason ? <RestrictionNote reason={writeReason} /> : null;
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

/** What the screen is for, in one line: over the operator's view. */
export const LEAD_DETAILS_LINE = "What agents write down on each call.";

function CoreFields({
  data,
  reload,
  canWrite,
  rename,
}: {
  data: LeadFields;
  reload: () => Promise<LeadFields>;
  canWrite: boolean;
  rename: UseMutationResult<LeadFields, Error, CoreLabelsIn>;
}) {
  const edit = useCoreNames({ data, rename, reload });
  return (
    <Section
      panel
      title="Always captured"
      description="On every call, by the names they use."
      action={
        canWrite && !edit.editing ? (
          <button type="button" className={TEXT_ACTION} onClick={edit.start}>
            <Pencil aria-hidden className="h-3.5 w-3.5" />
            Rename
          </button>
        ) : undefined
      }
    >
      {edit.editing ? (
        <CoreNamesForm edit={edit} audience="operator" />
      ) : (
        <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(11rem,100%),1fr))] gap-x-8 gap-y-3">
          {edit.fields.map((field) => (
            <li key={field.key} className="flex min-w-0 items-start gap-2">
              <Lock aria-hidden className="mt-0.5 h-3.5 w-3.5 shrink-0 text-ink-faint" />
              <span className="min-w-0">
                <span className="block text-body font-semibold text-ink">{field.label}</span>
                {coreMeaning(field.key, "operator") && (
                  <span className="block text-meta text-ink-muted">{coreMeaning(field.key, "operator")}</span>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
    </Section>
  );
}

function StartingSet({ data, canWrite, writes }: { data: LeadFields; canWrite: boolean; writes: LeadDetailsWrites }) {
  if (isDrafting(data)) return <Drafting audience="operator" />;
  const offering = offersDraft(data);
  const draft = draftToCheck(data);
  return (
    <div className="space-y-6">
      {offering && <DraftOffer data={data} canWrite={canWrite} draft={writes.draft} audience="operator" />}
      {draft ? (
        <DraftReview draft={draft} jobs={data.jobs} canWrite={canWrite} review={writes.review} audience="operator" />
      ) : (
        // The offer above already says there is nothing here yet.
        !offering && <StartAgain data={data} canWrite={canWrite} replace={writes.replace} />
      )}
    </div>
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

const LIST_COPY: Record<JobKind, { title: string; empty: string; hint: string }> = {
  campaign: { title: "Campaigns", empty: "No campaigns yet", hint: "Each campaign notes its own list." },
  line: { title: "Inbound lines", empty: "No Inbound lines yet", hint: "Each line notes its own list." },
};

function JobList({
  kind,
  jobs,
  data,
  canWrite,
  writeReason,
  source,
}: {
  kind: JobKind;
  jobs: LeadFieldsJob[];
  data: LeadFields;
  canWrite: boolean;
  writeReason: string | null;
  source: JobNotesSource;
}) {
  const copy = LIST_COPY[kind];
  const offered = data.starting_fields.length
    ? { label: data.has_standard_set && !keptDraft(data) ? `Standard ${data.business_type_label.toLowerCase()} details` : "The starting details", fields: data.starting_fields }
    : null;
  return (
    <Section panel title={copy.title} description={copy.hint}>
      {jobs.length === 0 ? (
        <EmptyState align="start" message={copy.empty} hint="The client has none yet." />
      ) : (
        <JobRows source={source} jobs={jobs} canWrite={canWrite} refusal={writeReason ?? undefined} offered={offered} />
      )}
    </Section>
  );
}

/**
 * The operator's list: a client can have dozens of these, so each is one row that opens its
 * list in a drawer.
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
