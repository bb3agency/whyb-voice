"use client";

/**
 * WHAT IS NOTED, the client's page (founder, 1 Jan 2027): what their agent writes down, in three
 * parts. The details every call takes, by the names they chose; what each campaign and line adds
 * and how its calls can end, read here and changed on its own page alone, so a list has one editor;
 * and what a new one starts with. The operator's page for a client is `LeadDetailsView`.
 */

import { useId, useRef, useState, type ReactNode } from "react";
import Link from "next/link";
import {
  ChevronRight,
  Clock,
  Languages,
  Megaphone,
  MessageCircle,
  NotebookPen,
  Pencil,
  Phone,
  PhoneIncoming,
  Plus,
  Sparkles,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import type { UseQueryResult } from "@tanstack/react-query";

import { OutcomeDot } from "@/app/c/[slug]/calls/callColumns";
import { CampaignStatusPill } from "@/app/c/[slug]/campaigns/campaignStatus";
import { MESSAGE_SECTION } from "@/app/c/[slug]/campaigns/campaignSections";
import { LineStatusPill } from "@/app/c/[slug]/inbound/lineStatus";
import { EmptyState } from "@/components/console/emptyState";
import { CardName, LightBand, LightTile, turnOf } from "@/components/console/lightCards";
import { Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { ShowAll } from "@/components/showAll";
import { NoticeBox, ProblemNotice, RestrictionNote, SECONDARY_BUTTON, SECONDARY_BUTTON_SM, Skeleton, formatCount } from "@/components/ui";
import type { CallOutcomes, CallOutcomesJob } from "@/lib/api/callOutcomes";
import { useCampaigns } from "@/lib/api/campaigns";
import type { JobKind } from "@/lib/api/campaignWorkspace";
import { useWriteAccess } from "@/lib/api/hooks";
import { useInboundLines } from "@/lib/api/inboundLines";
import type { LeadFields, LeadFieldsJob } from "@/lib/api/leadFields";
import { useLeadSuggestions } from "@/lib/api/leadSuggestions";
import { useStageLabel } from "@/lib/api/leadStages";
import { usePhoneServiceDown } from "@/lib/api/phoneService";
import { useClientRealm } from "@/lib/api/session";
import { businessOutcomeKind } from "@/lib/callReview";
import { lookup } from "@/lib/lookup";
import type { Place } from "@/lib/places";
import { useScrollToHash } from "@/lib/scrollToHash";

import { originLine } from "./CallOutcomesView";
import { CoreNamesForm, coreMeaning, useCoreNames } from "./CoreDetails";
import {
  DraftOffer,
  DraftReview,
  Drafting,
  StartAgainPanel,
  draftToCheck,
  isDrafting,
  offersDraft,
  origin,
  type LeadDetailsWrites,
} from "./StartingSet";

const STARTING_SET = "new-ones-start-with";

/** A job's card here, and its list on its own page (`CampaignNotes.JobNotes`): one id for both. */
const jobNotesAnchor = (job: Pick<LeadFieldsJob, "kind" | "id">) => `${job.kind}-notes-${job.id}`;

export function WhatIsNoted({
  data,
  outcomes,
  canWrite,
  writeReason,
  writes,
}: {
  data: LeadFields;
  outcomes: UseQueryResult<CallOutcomes>;
  canWrite: boolean;
  writeReason: string | null;
  writes: LeadDetailsWrites;
}) {
  // A card's height is known once its endings are read or have failed.
  useScrollToHash(!outcomes.isLoading);
  const waiting = draftToCheck(data)?.fields.length ?? 0;
  return (
    <>
      <RestrictionNote reason={writeReason} />
      {canWrite && waiting > 0 ? (
        <NoticeBox
          tone="info"
          action={
            <a href={`#${STARTING_SET}`} className={SECONDARY_BUTTON_SM}>
              Check {waiting === 1 ? "it" : "them"}
            </a>
          }
        >
          {waiting === 1 ? "1 drafted detail waits for you." : `${formatCount(waiting)} drafted details wait for you.`}
        </NoticeBox>
      ) : null}
      <EveryCall data={data} canWrite={canWrite} writes={writes} />
      <EachJob data={data} outcomes={outcomes} canWrite={canWrite} />
      <NewOnes data={data} canWrite={canWrite} writes={writes} />
    </>
  );
}

const CORE_SIGN: Readonly<Record<string, { icon: LucideIcon; place: Place }>> = {
  name: { icon: UserRound, place: "evening" },
  need: { icon: MessageCircle, place: "sunrise" },
  preferred_time: { icon: Clock, place: "sea" },
  other_number: { icon: Phone, place: "rose" },
  language: { icon: Languages, place: "garden" },
  notes: { icon: NotebookPen, place: "festival" },
};

function EveryCall({ data, canWrite, writes }: { data: LeadFields; canWrite: boolean; writes: LeadDetailsWrites }) {
  const edit = useCoreNames({ data, rename: writes.nameCore, reload: writes.reload });
  const count = edit.fields.length;
  return (
    <section id="always-captured" aria-labelledby="always-captured-name" className="scroll-mt-24">
      <LightBand light="festival">
        <LightTile className="gap-5">
          <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
            <div className="min-w-0">
              <h2 id="always-captured-name" className="text-title text-ink">
                Written down after every call
              </h2>
              <p className="text-body text-ink-muted">
                Your agent listens for {count === 1 ? "this" : `these ${formatCount(count)}`}, whoever it talks to.
              </p>
            </div>
            {canWrite && !edit.editing ? (
              <button type="button" className={SECONDARY_BUTTON} onClick={edit.start}>
                <Pencil aria-hidden className="size-4" />
                Rename
              </button>
            ) : null}
          </div>
          {edit.editing ? (
            <CoreNamesForm edit={edit} audience="client" />
          ) : (
            <ul aria-label="Details of every call" className="grid grid-cols-1 gap-x-6 gap-y-4 sm:grid-cols-2 page-lg:grid-cols-3">
              {edit.fields.map((field, at) => {
                const { icon: Icon, place } = lookup(CORE_SIGN, field.key) ?? { icon: NotebookPen, place: turnOf(at) };
                const holds = coreMeaning(field.key);
                return (
                  <li key={field.key} data-place={place} className="flex min-w-0 items-start gap-3">
                    <span aria-hidden className="mt-0.5 grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-(--place-tint) text-(--place)">
                      <Icon className="size-4.5" />
                    </span>
                    <span className="min-w-0 [overflow-wrap:anywhere]">
                      <span className="block text-body font-semibold text-ink">{field.label}</span>
                      {holds ? <span className="block text-body text-ink-muted">{holds}</span> : null}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </LightTile>
      </LightBand>
    </section>
  );
}

/** Cards before "Show all": an account can have dozens, finished ones too. */
export const JOBS_SHOWN = 4;

/** Running now, then what is still to run, then what is over; the server's order within each. */
function inOrder(jobs: readonly LeadFieldsJob[]): LeadFieldsJob[] {
  const rank = (job: LeadFieldsJob) => (job.live ? 0 : job.status === "completed" || job.status === "cancelled" ? 2 : 1);
  return [...jobs].sort((a, b) => rank(a) - rank(b));
}

const ENDINGS_INFO =
  "Missed, Hung up early, Call-back booked, Transferred and Needs you come from what happened on the call, so they are not listed here.";

function EachJob({ data, outcomes, canWrite }: { data: LeadFields; outcomes: UseQueryResult<CallOutcomes>; canWrite: boolean }) {
  const { session, href } = useClientRealm();
  const jobs = inOrder(data.jobs);
  const listId = useId();
  // A link that names a card past the first few shows them all, or it would land on nothing.
  const [all, setAll] = useState(() =>
    jobs.slice(JOBS_SHOWN).some((job) => `#${jobNotesAnchor(job)}` === window.location.hash),
  );
  return (
    <div id="how-calls-end" className="scroll-mt-24">
      <Section
        title="What each campaign and line adds"
        description="Changed on its own page, so there is one place for it."
        descriptionOnPhone
        info={jobs.length > 0 ? ENDINGS_INFO : undefined}
      >
        {jobs.length === 0 ? (
          <EmptyState
            align="start"
            message="No campaigns or lines yet"
            hint="Each can ask for more than the details above."
            action={
              canWrite ? (
                <div className="flex flex-wrap gap-2">
                  <Link href={href(`/c/${session.orgSlug}/campaigns/new`)} className={SECONDARY_BUTTON}>
                    <Plus aria-hidden className="h-4 w-4" />
                    New campaign
                  </Link>
                  <Link href={href(`/c/${session.orgSlug}/inbound`)} className={SECONDARY_BUTTON}>
                    <Plus aria-hidden className="h-4 w-4" />
                    New line
                  </Link>
                </div>
              ) : undefined
            }
          />
        ) : (
          <div className="space-y-3">
            {outcomes.error ? (
              <ProblemNotice what="How calls end did not load." error={outcomes.error} onRetry={() => void outcomes.refetch()} />
            ) : null}
            <ul id={listId} aria-label="Campaigns and lines" className="grid grid-cols-1 gap-3 page-lg:grid-cols-2">
              {(all ? jobs : jobs.slice(0, JOBS_SHOWN)).map((job) => (
                <JobCard key={`${job.kind}:${job.id}`} job={job} outcomes={outcomes} canWrite={canWrite} />
              ))}
            </ul>
            <ShowAll count={jobs.length} shown={JOBS_SHOWN} all={all} onChange={setAll} listId={listId} />
          </div>
        )}
      </Section>
    </div>
  );
}

const KIND: Record<JobKind, { icon: LucideIcon; place: Place; noun: string; does: string; open: string }> = {
  campaign: { icon: Megaphone, place: "rose", noun: "Campaign", does: "calls", open: "Open the campaign" },
  line: { icon: PhoneIncoming, place: "sea", noun: "Inbound line", does: "answers", open: "Open the line" },
};

function JobCard({ job, outcomes, canWrite }: { job: LeadFieldsJob; outcomes: UseQueryResult<CallOutcomes>; canWrite: boolean }) {
  const { session, href } = useClientRealm();
  const { icon: Icon, place, noun, does, open } = KIND[job.kind];
  const plays = job.plays_message;
  // A campaign's list is changed by whoever may run it; a line's, and how calls end, by the owner.
  const runs = useWriteAccess(session, "leads:dispatch", "change what a campaign notes").allowed;
  const changes = !plays && (canWrite || (job.kind === "campaign" && runs));
  const page = job.kind === "campaign" ? "campaigns" : "inbound";
  const section = plays ? MESSAGE_SECTION : jobNotesAnchor(job);
  return (
    <li id={jobNotesAnchor(job)} data-place={place} className="flex min-w-0 scroll-mt-24 flex-col gap-4 rounded-[1.125rem] border border-line bg-surface p-4 sm:p-4.5">
      <div className="flex items-center gap-3">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-(--place-tint) text-(--place)">
          <Icon className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
          <h3 className="text-body font-semibold text-ink">{job.name}</h3>
          <p className="text-meta text-ink-muted">{plays ? `${noun}, plays a message` : `${noun}, ${job.agent_name} ${does}`}</p>
        </div>
        <span className="shrink-0">
          <JobState job={job} />
        </span>
      </div>
      {plays ? (
        <p className="text-body text-ink-muted">Nobody talks on its calls, so it asks nothing.</p>
      ) : (
        <>
          <Chips name="It also asks" none="Nothing more than the details above.">
            {job.fields.map((field) => (
              <li key={field.key} className={`${CHIP} bg-(--place-tint)`}>
                {field.label}
              </li>
            ))}
          </Chips>
          <Endings read={outcomes} job={job} />
        </>
      )}
      <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-1">
        <Link href={href(`/c/${session.orgSlug}/${page}/${job.id}#${section}`)} className={TEXT_ACTION}>
          <span>
            {changes ? "Change these" : open}
            <span className="sr-only">: {job.name}</span>
          </span>
          <ChevronRight aria-hidden className="size-4" />
        </Link>
        {plays ? null : <Suggested job={job} />}
      </div>
    </li>
  );
}

const CHIP = "flex min-w-0 max-w-full items-center gap-1.5 rounded-[0.875rem] px-2.5 py-1 text-meta text-ink [overflow-wrap:anywhere]";

/** A named run of chips, or the words for an empty one. */
function Chips({ name, none, children }: { name: string; none: string; children: ReactNode[] }) {
  const id = useId();
  return (
    <div>
      <p id={id} className="text-meta text-ink-muted">
        {name}
      </p>
      {children.length > 0 ? (
        <ul aria-labelledby={id} className="mt-1.5 flex flex-wrap gap-1.5">
          {children}
        </ul>
      ) : (
        <p className="mt-0.5 text-body text-ink">{none}</p>
      )}
    </div>
  );
}

/** The job's state as its own list says it. Both take their own read, which alone says why a campaign
 *  paused or that it waits for people: nothing is said until that is known. */
function JobState({ job }: { job: LeadFieldsJob }) {
  const { session } = useClientRealm();
  const phoneServiceDown = usePhoneServiceDown(session);
  const lines = useInboundLines(session, job.kind === "line");
  const campaigns = useCampaigns(session, job.kind === "campaign");
  if (job.kind === "campaign") {
    if (campaigns.isLoading) return null;
    // That read stops at the newest campaigns, so an old one may not be on it.
    const campaign = campaigns.data?.find((one) => one.id === job.id);
    return (
      <CampaignStatusPill
        status={campaign?.status ?? job.status}
        pauseReason={campaign?.pause_reason}
        startsAt={campaign?.scheduled_start_at}
        phoneServiceDown={phoneServiceDown}
        waitingForPeople={campaign?.waiting_for_people}
      />
    );
  }
  const line = lines.data?.find((one) => one.id === job.id);
  return line ? <LineStatusPill line={line} /> : null;
}

const jobState = (job: LeadFieldsJob) => <JobState job={job} />;

/** How its calls can end, each with the dot and the stage it has on the job's own page. */
function Endings({ read, job }: { read: UseQueryResult<CallOutcomes>; job: LeadFieldsJob }) {
  const stage = useStageLabel();
  // The list that failed is said once, over the cards.
  if (!read.data) return read.error ? null : <Skeleton rows={1} label="Loading how its calls can end" />;
  const own: CallOutcomesJob | undefined = read.data.jobs.find((each) => each.kind === job.kind && each.id === job.id);
  // The endings' list stops at the newest jobs (`MAX_JOBS`), so an old one may not be on it.
  if (!own) return <p className="text-body text-ink-muted">How its calls can end is on its own page.</p>;
  return (
    <div>
      <Chips name="A call can end as" none="No endings of its own.">
        {own.outcomes.map((outcome) => (
          <li key={outcome.key} className={`${CHIP} bg-ink/[0.05]`} title={`Moves them to ${stage(outcome.lead_status)}`}>
            <OutcomeDot kind={businessOutcomeKind(outcome.key, outcome.lead_status)} />
            <span className="min-w-0">
              {outcome.label}
              <span className="sr-only">, moves them to {stage(outcome.lead_status)}</span>
            </span>
          </li>
        ))}
      </Chips>
      {own.starting ? <p className="mt-1.5 text-meta text-ink-muted">{originLine(own)}</p> : null}
    </div>
  );
}

/** Changes suggested to its list, which wait on its own page. */
function Suggested({ job }: { job: LeadFieldsJob }) {
  const { session } = useClientRealm();
  const count = useLeadSuggestions(session, job.kind, job.id).query.data?.suggestions.length ?? 0;
  if (count === 0) return null;
  return (
    <span data-place="festival" className="rounded-[7px] bg-(--place-tint) px-2 py-0.5 text-meta font-semibold text-(--place)">
      {count === 1 ? "1 suggestion" : `${formatCount(count)} suggestions`}
    </span>
  );
}

function NewOnes({ data, canWrite, writes }: { data: LeadFields; canWrite: boolean; writes: LeadDetailsWrites }) {
  const [using, setUsing] = useState(false);
  const use = useRef<HTMLButtonElement>(null);
  const draft = draftToCheck(data);
  const offering = offersDraft(data);
  const fields = data.starting_fields;
  const settled = !isDrafting(data) && !draft && !offering;
  // Said of a draft or a standard set; otherwise the card's name says it all.
  const from = !offering && (data.draft || data.has_standard_set) ? origin(data, "your") : undefined;
  return (
    <section
      id={STARTING_SET}
      aria-labelledby={`${STARTING_SET}-name`}
      data-place="garden"
      className="flex scroll-mt-24 flex-col gap-3 rounded-[1.125rem] bg-(--place-tint) p-4 sm:p-4.5"
    >
      <div className="flex flex-col gap-3 sm:flex-row sm:items-center sm:justify-between sm:gap-6">
        <div className="flex min-w-0 flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:gap-x-5">
          <div id={`${STARTING_SET}-name`}>
            <CardName icon={Sparkles} place="garden" tinted heading="h2">
              New ones start with
            </CardName>
          </div>
          {!settled ? null : fields.length > 0 ? (
            <ul aria-label="Starting details" className="flex min-w-0 flex-wrap gap-1.5">
              {fields.map((field) => (
                <li key={field.key} className={`${CHIP} bg-surface`}>
                  {field.label}
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-body text-ink">Only the details every call takes.</p>
          )}
        </div>
        {settled && canWrite && fields.length > 0 && data.jobs.length > 0 ? (
          <button
            ref={use}
            type="button"
            aria-expanded={using}
            className={`${SECONDARY_BUTTON} shrink-0 max-sm:w-full`}
            onClick={() => setUsing(!using)}
          >
            Use on campaigns and lines
          </button>
        ) : null}
      </div>
      {from ? <p className="text-meta text-ink-muted">{from}</p> : null}
      {isDrafting(data) ? (
        <Panel>
          <Drafting audience="client" />
        </Panel>
      ) : draft ? (
        <Panel>
          <DraftReview draft={draft} jobs={data.jobs} canWrite={canWrite} review={writes.review} audience="client" state={jobState} />
        </Panel>
      ) : offering ? (
        <Panel>
          <DraftOffer data={data} canWrite={canWrite} draft={writes.draft} audience="client" />
        </Panel>
      ) : using ? (
        <Panel>
          <StartAgainPanel
            jobs={data.jobs}
            fields={fields}
            replace={writes.replace}
            state={jobState}
            onClose={() => {
              setUsing(false);
              use.current?.focus();
            }}
          />
        </Panel>
      ) : null}
    </section>
  );
}
