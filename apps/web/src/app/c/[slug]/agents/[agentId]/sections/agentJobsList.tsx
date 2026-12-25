"use client";

/**
 * ITS JOBS: every campaign and Inbound line in this agent's voice (`GET /v1/agents/{id}/jobs`),
 * drawn twice. `JobRows` stands first on the agent's page, one line each, and opens the job.
 * `JobOpenings` is in the Opening row: the first thing it says on each, and the way to where
 * those words are changed.
 *
 * Neither edits in place: a campaign's or a line's script has one editor, on its page (D-997), and
 * a second one here would be two places for one script. The campaign link asks for its Script tab.
 *
 * The first thing it says comes from the job's own script: a line's from the account's line
 * list (one read for every row), a campaign's from its workspace read, the same cached query
 * the campaign page opens with. A campaign's calls open on `opening_line`
 * (`campaigns/scenarioModel.openingOf`, a campaign runs as outbound).
 */

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type ReactNode } from "react";
import { ChevronRight, Megaphone, Phone, PhoneIncoming, Plus } from "lucide-react";

import { ActionButton, useActionFeedback, useOnePress } from "@/components/arc/feedback";
import { Section, TEXT_ACTION_SM } from "@/components/console/section";
import { ShowAll } from "@/components/showAll";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount, formatPhone } from "@/components/ui";
import { useAgentJobs, type AgentJob } from "@/lib/api/agentJobs";
import type { Agent } from "@/lib/api/agents";
import { useCampaignWorkspace } from "@/lib/api/campaignWorkspace";
import { useWriteAccess } from "@/lib/api/hooks";
import { useCreateInboundLine, useInboundLines, type InboundLine } from "@/lib/api/inboundLines";
import { useClientRealm } from "@/lib/api/session";

import { CampaignStatusPill } from "../../../campaigns/campaignStatus";
import { AGENT_PARAM } from "../../../campaigns/NewCampaignScreen";
import { LineStatusPill } from "../../../inbound/lineStatus";

/** Jobs before "Show all": each campaign's row reads that campaign for its first words. */
export const JOBS_SHOWN = 6;

/** Where a job's words are changed. */
export function jobScriptPath(slug: string, job: Pick<AgentJob, "id" | "kind">): string {
  return job.kind === "inbound_line"
    ? `/c/${slug}/inbound/${job.id}`
    : `/c/${slug}/campaigns/${job.id}?tab=script`;
}

/**
 * The jobs as rows of the page's one card, and at their foot the way to give it another. A part of
 * `FoldGroup rows` by its `data-fold-row`, so the rows that fold follow straight on.
 */
export function JobRows({ agent, slug }: { agent: Agent; slug: string }) {
  const { session } = useClientRealm();
  const jobs = useAgentJobs(session, agent.id);
  const hasLine = jobs.isSuccess && jobs.data.jobs.some((job) => job.kind === "inbound_line");
  const lines = useInboundLines(session, hasLine);
  const [all, setAll] = useState(false);
  const listId = useId();
  const some = jobs.isSuccess && jobs.data.jobs.length > 0;
  return (
    <section data-fold-row className="divide-y divide-line overflow-hidden border-line bg-surface">
      <h2 className="sr-only">Its jobs</h2>
      {jobs.isPending ? (
        <div className="px-(--panel-x) py-3">
          <Skeleton rows={2} label="Finding its campaigns and Inbound lines" />
        </div>
      ) : jobs.isError ? (
        <div className="px-(--panel-x) py-3">
          <ProblemNotice what="Its jobs did not load." error={jobs.error} onRetry={() => void jobs.refetch()} />
        </div>
      ) : (
        <>
          {some ? (
            <ul id={listId} aria-label="Its jobs" className="divide-y divide-line">
              {(all ? jobs.data.jobs : jobs.data.jobs.slice(0, JOBS_SHOWN)).map((job) => (
                <JobLine key={`${job.kind}:${job.id}`} job={job} slug={slug} lines={lines} />
              ))}
            </ul>
          ) : null}
          {jobs.data.jobs.length > JOBS_SHOWN || jobs.data.total > jobs.data.jobs.length ? (
            <div className="px-(--panel-x) py-2 [&>p]:pb-0">
              <ShowAll count={jobs.data.jobs.length} shown={JOBS_SHOWN} all={all} onChange={setAll} listId={listId} />
              <MoreJobs total={jobs.data.total} listed={jobs.data.jobs.length} slug={slug} />
            </div>
          ) : null}
          <NewJob agent={agent} slug={slug} another={some} />
        </>
      )}
    </section>
  );
}

/** One job, the same line as a folded row: what it is, what it does, and how it stands. */
function JobLine({ job, slug, lines }: { job: AgentJob; slug: string; lines: ReturnType<typeof useInboundLines> }) {
  const { href } = useClientRealm();
  const answers = job.kind === "inbound_line";
  const line = answers ? lines.data?.find((one) => one.id === job.id) : undefined;
  const numbers = line?.numbers ?? [];
  const Icon = answers ? PhoneIncoming : Megaphone;
  return (
    <li data-place={answers ? "sea" : "rose"}>
      <Link
        href={href(answers ? `/c/${slug}/inbound/${job.id}` : `/c/${slug}/campaigns/${job.id}`)}
        className="flex min-h-14.5 items-center gap-x-3 px-(--panel-x) py-2.5 transition-colors duration-(--duration-fast) hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand"
      >
        <span aria-hidden className="inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-(--place-tint) text-(--place)">
          <Icon className="size-4.25" />
        </span>
        {/* A name is as long as its owner made it: it gives way to two lines before the state does. */}
        <span className="line-clamp-2 min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere] max-sm:flex-1 sm:max-w-[50%] sm:min-w-25.5">{job.name}</span>
        <span className="min-w-0 flex-1 truncate text-body text-ink-muted max-sm:hidden">
          {!answers
            ? "Calls people"
            : numbers.length > 0
              ? `Answers ${formatPhone(numbers[0].e164)}${numbers.length > 1 ? ` and ${formatCount(numbers.length - 1)} more` : ""}`
              : line
                ? "Answers calls, no number yet"
                : "Answers calls"}
        </span>
        <span className="shrink-0">{answers ? line ? <LineStatusPill line={line} /> : null : <CampaignStatusPill status={job.status} />}</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-faint" />
      </Link>
    </li>
  );
}

/** What it says first on each job. */
export function JobOpenings({ agent, slug }: { agent: Agent; slug: string }) {
  const { session } = useClientRealm();
  const jobs = useAgentJobs(session, agent.id);
  const hasLine = jobs.isSuccess && jobs.data.jobs.some((job) => job.kind === "inbound_line");
  const [all, setAll] = useState(false);
  const listId = useId();
  // One read for every line row; not asked for when the agent answers no line.
  const lines = useInboundLines(session, hasLine);

  return (
    <Section panel headingLevel={3} title="First words on each job">
      {jobs.isPending ? (
        <Skeleton rows={2} label="Finding its campaigns and Inbound lines" />
      ) : jobs.isError ? (
        <ProblemNotice what="Its jobs did not load." error={jobs.error} onRetry={() => void jobs.refetch()} />
      ) : jobs.data.jobs.length === 0 ? (
        <p className="text-body text-ink-muted">No job yet. It says nothing until it has one.</p>
      ) : (
        <>
          <ul id={listId} aria-label="First words on each job" className="-my-3.5 divide-y divide-line">
            {(all ? jobs.data.jobs : jobs.data.jobs.slice(0, JOBS_SHOWN)).map((job) => (
              <li key={`${job.kind}:${job.id}`}>
                {job.kind === "inbound_line" ? (
                  <LineRow job={job} slug={slug} lines={lines} />
                ) : (
                  <CampaignRow job={job} slug={slug} />
                )}
              </li>
            ))}
          </ul>
          <ShowAll count={jobs.data.jobs.length} shown={JOBS_SHOWN} all={all} onChange={setAll} listId={listId} />
          <MoreJobs total={jobs.data.total} listed={jobs.data.jobs.length} slug={slug} />
        </>
      )}
    </Section>
  );
}

/** Its jobs past the most the server lists are said, with the two places that hold them all. */
export function MoreJobs({ total, listed, slug }: { total: number; listed: number; slug: string }) {
  const { href } = useClientRealm();
  if (total <= listed) return null;
  return (
    <p className="flex flex-wrap items-center gap-x-3 pb-3.5 text-meta text-ink-muted">
      <span>{formatCount(total - listed)} more not shown here.</span>
      <Link href={href(`/c/${slug}/inbound`)} className={`${TEXT_ACTION_SM} -mx-2`}>
        Inbound
      </Link>
      <Link href={href(`/c/${slug}/campaigns`)} className={`${TEXT_ACTION_SM} -mx-2`}>
        Campaigns
      </Link>
    </p>
  );
}

function CampaignRow({ job, slug }: { job: AgentJob; slug: string }) {
  const { session } = useClientRealm();
  const workspace = useCampaignWorkspace(session, job.id);
  const opening = workspace.data?.script?.opening_line.trim() ?? "";
  return (
    <JobRow
      job={job}
      slug={slug}
      kind="Calls people"
      state={<CampaignStatusPill status={job.status} />}
      opening={workspace.isPending ? null : opening}
      failed={workspace.isError}
    />
  );
}

function LineRow({
  job,
  slug,
  lines,
}: {
  job: AgentJob;
  slug: string;
  lines: ReturnType<typeof useInboundLines>;
}) {
  const line: InboundLine | undefined = lines.data?.find((one) => one.id === job.id);
  const opening = line?.script?.opening_line.trim() ?? "";
  return (
    <JobRow
      job={job}
      slug={slug}
      kind="Answers calls"
      state={line ? <LineStatusPill line={line} /> : null}
      opening={lines.isPending ? null : opening}
      failed={lines.isError}
    />
  );
}

/**
 * One job. `opening` is null while its read is on the way; an empty string is a job whose
 * script has no first words yet, which is said as such rather than left blank.
 */
function JobRow({
  job,
  slug,
  kind,
  state,
  opening,
  failed,
}: {
  job: AgentJob;
  slug: string;
  kind: string;
  state: ReactNode;
  opening: string | null;
  failed: boolean;
}) {
  const { href } = useClientRealm();
  const Icon = job.kind === "inbound_line" ? PhoneIncoming : Phone;
  return (
    <div className="flex flex-col gap-3 py-3.5 sm:flex-row sm:items-start sm:justify-between sm:gap-6">
      <div className="flex min-w-0 gap-3">
        <Icon aria-hidden className="mt-1 h-4 w-4 shrink-0 text-ink-muted" />
        <div className="min-w-0 space-y-1">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <p className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere]">{job.name}</p>
          <span className="text-meta text-ink-muted">{kind}</span>
          {state}
        </div>
        {failed ? (
          <p className="text-meta text-ink-muted">Could not read its first words.</p>
        ) : opening === null ? (
          <Skeleton rows={1} label="Reading its first words" />
        ) : opening ? (
          <p className="max-w-prose text-body text-ink-muted [overflow-wrap:anywhere]">
            <span className="text-ink">First thing it says: </span>
            &ldquo;{opening}&rdquo;
          </p>
        ) : (
          <p className="text-meta text-ink-muted">No first words written yet.</p>
        )}
        </div>
      </div>
      <Link href={href(jobScriptPath(slug, job))} aria-label={`Change what it says: ${job.name}`} className={`${SECONDARY_BUTTON_SM} shrink-0 self-start max-sm:ml-7`}>
        Change what it says
        <ChevronRight aria-hidden className="h-3.5 w-3.5" />
      </Link>
    </div>
  );
}

/**
 * Give it a job: calling people is a new campaign that starts with this agent (the new
 * campaign screen's `?agent=`), answering calls is a new Inbound line in its voice, made
 * here and opened. Each is offered only where the agent's direction allows it.
 */
function NewJob({ agent, slug, another }: { agent: Agent; slug: string; another: boolean }) {
  const { session, href } = useClientRealm();
  const router = useRouter();
  const create = useCreateInboundLine(session);
  const feedback = useActionFeedback(create, { errorDisplay: "inline" });
  const onePress = useOnePress();
  const write = useWriteAccess(session, "org:manage", "give this agent a job");
  const calls = agent.direction !== "inbound";
  const answers = agent.direction !== "outbound";
  return (
    <div className="px-(--panel-x) py-2.5">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <span aria-hidden data-place="green" className="inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] bg-(--place-tint) text-(--place)">
          <Plus className="size-4.25" />
        </span>
        <p className="min-w-0 text-body text-ink-muted">
          <span className="font-semibold text-ink">{another ? "Give it another job" : "Give it a job"}</span>
          {another ? null : <span className="block text-meta">It says nothing until it has one.</span>}
        </p>
        <div className="flex flex-wrap gap-2 sm:ml-auto">
        {calls && (
          <Link
            href={href(`/c/${slug}/campaigns/new?${AGENT_PARAM}=${encodeURIComponent(agent.id)}`)}
            className={SECONDARY_BUTTON_SM}
          >
            <Phone aria-hidden className="h-3.5 w-3.5" />
            Call people
          </Link>
        )}
        {answers && (
          <ActionButton
            variant="secondary-sm"
            status={feedback.status}
            pendingLabel="Making the line…"
            disabled={!write.allowed || create.isPending}
            title={write.reason ?? undefined}
            onClick={() =>
              onePress((release) =>
                create.mutate(
                  { agent_id: agent.id },
                  { onSuccess: (line) => router.push(href(`/c/${slug}/inbound/${line.id}`)), onError: release },
                ),
              )
            }
          >
            <PhoneIncoming aria-hidden className="h-3.5 w-3.5" />
            Answer calls
          </ActionButton>
        )}
        </div>
      </div>
      {create.error != null && (
        <div className="mt-2">
          <ProblemNotice error={create.error} />
        </div>
      )}
    </div>
  );
}
