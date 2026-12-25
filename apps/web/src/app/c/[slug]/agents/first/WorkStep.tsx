"use client";

import Link from "next/link";
import { Check, RotateCw } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { PRIMARY_BUTTON, ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import type { Agent } from "@/lib/api/agents";
import { useRequestCampaignScript } from "@/lib/api/campaignWorkspace";
import { useStartFirstWork, type FirstRun } from "@/lib/api/firstRun";
import { useRequestLineScript } from "@/lib/api/inboundLines";
import { useClientRealm } from "@/lib/api/session";
import { jobFromBrief, workHref, type FirstWork, type FirstWorkJob } from "@/lib/firstAgent";

import { BookOpen } from "lucide-react";
import { CALLER_SAYS, CallCard, CardFoot, NOT_SAID_YET } from "@/components/onboarding/callCard";
import { languageShortLabel } from "@/lib/firstAgent";
import { useExampleQuestions } from "@/lib/useVerticalExamples";
import { DoneMark, GuideStep } from "./guide";
import { JOB_GROUP, JobChoices } from "./JobChoice";
import { WorkingStage } from "./LiveStage";
import { MeetStep } from "./MeetStep";
import { VoiceBars } from "./VoiceBars";
import { FIRST } from "../../_ui/copy";

/**
 * WHAT FIRST? (Phase 3b), NOW ONLY A FALLBACK: the first card picks the job and Name and
 * voice posts it, so this screen is reached only when that pick was lost (another device,
 * cleared storage) and the agent has no work. It is never on the rail. Two cards: "Answer my
 * calls" drafts an inbound line in the agent's voice, with no number needed; "Call people"
 * drafts a campaign. Either way Pip writes what it says from the owner's words and saves it,
 * and the step waits on the screen until it has, so the test call has something to say.
 *
 * The card pressed is the server's (`run.jobs`); pressing the other drafts that work too, so
 * going back never loses a script already written.
 */
export function WorkStep({
  run,
  agent,
  work,
  readError = null,
  onRetryRead,
  onBack,
  onDone,
}: {
  run: FirstRun;
  agent: Agent;
  work: FirstWork | null;
  /** The work's own read failed: its script is unknown, not still being written. */
  readError?: Error | null;
  onRetryRead?: () => void;
  onBack: () => void;
  onDone: () => void;
}) {
  const { session, href } = useClientRealm();
  const start = useStartFirstWork(session);
  const startFeedback = useActionFeedback(start, { errorDisplay: "inline" });
  const chosen = (run.jobs[0] as FirstWorkJob | undefined) ?? null;
  // Before any work is drafted, the one the brief already asks for is ticked, and Continue
  // drafts it; the other card still drafts its own work in one tap. Nothing is drafted until
  // the owner presses, because drafting spends a Pip writing.
  const suggested = work === null && chosen === null ? jobFromBrief(run.brief) : null;
  // Pip was not available (no AI allowance left, or its draft failed), so the server gave the
  // work the ready-made script for its job (`first_run/work.save_ready_made`).
  const readyMade = run.build.steps.some((step) => step.step === "script" && step.state === "ready_made");
  const pick = (job: FirstWorkJob) => {
    if (job !== chosen || work === null) start.mutate({ job });
  };

  return (
    <GuideStep
      title={`What should ${agent.name} do first?`}
      hint={FIRST.workHint}
      onBack={onBack}
      primary={
        work?.ready ? "Hear it" : suggested ? "Continue" : undefined
      }
      status={startFeedback.status}
      pendingLabel="Starting…"
      onSubmit={work?.ready ? onDone : suggested ? () => pick(suggested) : undefined}
    >
      <fieldset className={JOB_GROUP}>
        <legend className="sr-only">Its first work</legend>
        <JobChoices
          name="work"
          chosen={work !== null ? chosen : suggested}
          disabled={start.isPending}
          onPick={pick}
        />
      </fieldset>
      {suggested ? <p className="text-meta text-ink-muted">{FIRST.workSuggested}</p> : null}

      {work && !work.ready ? <WorkWriting work={work} readError={readError} onRetryRead={onRetryRead} /> : null}
      {work?.ready && readyMade ? (
        <div role="status" className="space-y-2">
          <p className="text-body text-ink">{FIRST.workReadyMade}</p>
          <Link href={href(workHref(session.orgSlug, work))} className={SECONDARY_BUTTON}>
            Change what it says
          </Link>
        </div>
      ) : work?.ready ? (
        <p role="status" className="inline-flex items-center gap-1.5 text-meta text-ink-muted">
          <Check aria-hidden className="h-3.5 w-3.5 text-brand-strong" />
          Written. Hear it next.
        </p>
      ) : null}

      {start.error ? <ProblemNotice error={start.error} /> : null}
    </GuideStep>
  );
}

/** Where Pip is with a work's script: writing, failed with the way to write it, or a read
 *  that failed (unknown, which must not read as still writing). */
export function WorkWriting({
  work,
  readError = null,
  onRetryRead,
}: {
  work: FirstWork;
  readError?: Error | null;
  onRetryRead?: () => void;
}) {
  const { session, href } = useClientRealm();
  if (readError)
    return <ProblemNotice what="What it says did not load." error={readError} onRetry={onRetryRead} />;
  if (work.drafted)
    return (
      <div role="status" className="space-y-3">
        <p className="text-body text-ink">{FIRST.workDrafted}</p>
        <Link href={href(workHref(session.orgSlug, work))} className={PRIMARY_BUTTON}>
          {FIRST.workOpen}
        </Link>
      </div>
    );
  if (work.failed) return <WritingFailed work={work} />;
  return <WorkingStage title={FIRST.workWriting} />;
}

/**
 * Pip could not write it. Asking again here is the work's own request, since the guide's own
 * (`POST /v1/first-run/work`) does nothing for a work that exists. That draft is not saved by
 * itself: on a line, saving it puts it live, which is the owner's press on the work's page.
 */
function WritingFailed({ work }: { work: FirstWork }) {
  const { session, href } = useClientRealm();
  const line = useRequestLineScript(session, work.kind === "line" ? work.id : "");
  const campaign = useRequestCampaignScript(session, work.kind === "campaign" ? work.id : "");
  const lineFeedback = useActionFeedback(line, { errorDisplay: "inline" });
  const campaignFeedback = useActionFeedback(campaign, { errorDisplay: "inline" });
  const [ask, feedback] = work.kind === "line" ? [line, lineFeedback] : [campaign, campaignFeedback];
  return (
    <div role="alert" className="space-y-3">
      <p className="text-body text-ink">{FIRST.workFailed}</p>
      <div className="flex flex-wrap items-center gap-2">
        <ActionButton
          status={feedback.status}
          pendingLabel="Asking…"
          successLabel="Asked"
          onClick={() => ask.mutate({})}
        >
          <RotateCw aria-hidden className="h-4 w-4" />
          {FIRST.workAskAgain}
        </ActionButton>
        <Link href={href(workHref(session.orgSlug, work))} className={SECONDARY_BUTTON}>
          {FIRST.workOpenAndWrite}
        </Link>
      </div>
      <ProblemNotice error={ask.error} />
    </div>
  );
}

/**
 * HEAR IT, BEFORE THERE IS ANYTHING TO HEAR: the job went to the server on Name and voice, and Pip may
 * still be writing what it says. The list says what is on hand and what is being written; the call
 * form takes its place when the script lands.
 */
export function WritingStep({
  agent,
  work,
  brief,
  readError,
  onRetryRead,
  onBack,
}: {
  agent: Agent;
  work: FirstWork;
  brief: string | null;
  readError: Error | null;
  onRetryRead: () => void;
  onBack: () => void;
}) {
  const asked = useExampleQuestions()[0] ?? null;
  const writing = !readError && !work.failed && !work.drafted;
  const parts = [
    ...(brief?.trim() ? [{ part: "Your description", done: true }] : []),
    { part: "Its voice", done: Boolean(agent.engine_voice_id) },
    { part: "What it says first", done: false },
    { part: "How the call goes", done: false },
  ];
  return (
    <MeetStep
      title={writing ? `Writing what ${agent.name} says` : `Hear ${agent.name} on your phone`}
      hint={writing ? "From what you told us." : "It can ring you once its words are written."}
      onBack={onBack}
      side={
        <CallCard
          name={agent.name}
          status={writing ? "Getting ready" : "Not on calls yet"}
          live={writing}
          right={languageShortLabel(agent.language_primary)}
          strip={<VoiceBars live={writing} bars={60} className="h-10" />}
          foot={
            <CardFoot icon={<BookOpen />} title="What it knows">
              {brief?.trim() ? "Your description" : "Your business profile"}
            </CardFoot>
          }
        >
          {asked ? <p className={CALLER_SAYS}>{asked}</p> : null}
          <p className={NOT_SAID_YET}>Its first words land here.</p>
        </CallCard>
      }
    >
      {writing ? (
        <>
          <p role="status" className="sr-only">
            {FIRST.workWriting}
          </p>
          <ul>
            {parts.map(({ part, done }) => (
              <li key={part} className="flex min-h-14 items-center gap-3 border-b border-line text-base leading-6 last:border-0">
                <DoneMark done={done} working={!done} />
                <span className={done ? "text-ink" : "text-ink-muted"}>
                  {part}
                  <span className="sr-only">{done ? ", ready" : ", being written"}</span>
                </span>
              </li>
            ))}
          </ul>
        </>
      ) : (
        <WorkWriting work={work} readError={readError} onRetryRead={onRetryRead} />
      )}
    </MeetStep>
  );
}
