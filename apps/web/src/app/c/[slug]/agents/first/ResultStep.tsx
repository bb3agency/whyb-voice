"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { ArrowRight, Check, Link2, PencilLine, PhoneCall } from "lucide-react";

import type { CallAudioPlayerHandle } from "@/components/callAudioPlayer";
import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { VoiceWave } from "@/components/illustration/voiceWave";
import { Panel } from "@/components/console/panel";
import { TEXT_ACTION } from "@/components/console/section";
import {
  Disclosure,
  PRIMARY_BUTTON,
  ProblemNotice,
  SECONDARY_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatDuration,
} from "@/components/ui";
import type { Agent } from "@/lib/api/agents";
import type { CallSummary } from "@/lib/api/client";
import type { FirstRun } from "@/lib/api/firstRun";
import { useFinishFirstRun } from "@/lib/api/firstRun";
import { useGoLive, type GoLive } from "@/lib/api/goLive";
import { useCall } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useTrialPanel } from "@/lib/api/trialCalls";
import { callsLeft, jobOf, jobsTitle, workHref, type FirstWork } from "@/lib/firstAgent";
import { GO_LIVE_STEPS, type GoLiveStepId } from "@/lib/goLiveSteps";
import { lookup } from "@/lib/lookup";

import { CapturedDetails } from "../../calls/[callId]/CapturedDetails";
import { RecordingCard } from "../../calls/[callId]/RecordingCard";
import { useRecordingLink } from "../../calls/[callId]/transcriptAccess";
import { TestCallTranscript } from "../../TestCallTranscript";
import { Monogram, VoiceLine } from "./AgentTakingShape";
import { CallStage } from "./LiveStage";
import { WorkOpening } from "./OpeningLine";
import { StepScreen } from "./shell";
import { FIRST } from "../../_ui/copy";
import { Why } from "@/components/why";

/** A call that did not connect has nothing to show; it is called again instead. */
const NOT_CONNECTED: Record<string, string> = {
  no_answer: "You didn't pick up, so it couldn't talk to you.",
  busy: "Your line was busy.",
  failed: "The call didn't connect.",
  voicemail: "It reached your voicemail.",
};

/**
 * AFTER THE CALL (D-855): the reward, then the next step.
 *
 * One column read top to bottom (founder, 25 Oct 2026: the two-column version was "so messy"
 * for a new owner): how long it lasted, the summary, what it caught (the business's own
 * labels, values as the call page words them), the recording, the conversation behind a
 * disclosure, then a quiet way to change it. The step's one action is "Next: go live", with
 * "Call me again" beside it; the bar closes the column on a wide screen rather than sticking
 * over the details being read.
 */
export function ResultStep({
  agent,
  work,
  call,
  onCallAgain,
  onNext,
}: {
  agent: Agent;
  work: FirstWork;
  call: CallSummary;
  onCallAgain: () => void;
  onNext: () => void;
}) {
  const { session, href } = useClientRealm();
  const detail = useCall(session, call.id);
  const scriptHref = href(workHref(session.orgSlug, work));
  const missed = lookup(NOT_CONNECTED, call.status);

  if (missed) {
    return (
      <StepScreen title="The call didn't reach you" onBack={onCallAgain}>
        <CallStage
          phase="missed"
          agentId={agent.id}
          name={agent.name}
          title={missed}
          detail="Check your phone is on and has signal."
          actions={
            <button type="button" className={PRIMARY_BUTTON} onClick={onCallAgain}>
              <PhoneCall aria-hidden className="h-4 w-4" />
              Call me again
            </button>
          }
        />
      </StepScreen>
    );
  }

  const transcript = <TestCallTranscript callId={call.id} />;

  return (
    <StepScreen
      title={`That was ${agent.name}'s first call`}
      hint={FIRST.resultHint(call.duration_s === null ? null : formatDuration(call.duration_s))}
      onBack={onCallAgain}
      primary={
        <>
          Next: go live
          <ArrowRight aria-hidden className="h-4 w-4" />
        </>
      }
      onSubmit={onNext}
      aside={
        <button type="button" className={TEXT_ACTION} onClick={onCallAgain}>
          <PhoneCall aria-hidden className="h-4 w-4" />
          Call me again
        </button>
      }
    >
      {detail.isPending ? (
        <Skeleton rows={4} label="Reading your call" />
      ) : detail.isError ? (
        <ProblemNotice what="Your call did not load." error={detail.error} onRetry={() => void detail.refetch()} />
      ) : (
        <>
          {detail.data.summary ? (
            <section aria-labelledby="first-call-summary">
              <h3 id="first-call-summary" className="text-heading text-ink">
                In short
              </h3>
              <p className="mt-1 max-w-prose text-body text-ink">{detail.data.summary}</p>
            </section>
          ) : detail.data.summary_state === "pending" ? (
            <p role="status" className="text-meta text-ink-muted">
              <span className="text-shimmer">Reading your call…</span> The summary and what it caught appear here in a
              moment.
            </p>
          ) : null}
          <CapturedDetails detail={detail.data} />
          {detail.data.has_recording ? (
            <Recording callId={call.id} durationS={detail.data.duration_s ?? null} moments={detail.data.moments} />
          ) : null}
          {(detail.data.transcript ?? []).length > 0 ? (
            // The summary and the details above are what an owner needs now; the word-for-word
            // read is there for whoever wants it.
            <Disclosure
              variant="inline"
              headingLevel={3}
              title="Read the whole conversation"
              subtitle="Word for word, with personal details hidden."
              className="border-t"
            >
              {transcript}
            </Disclosure>
          ) : (
            transcript
          )}
          <ChangeIt
            scriptHref={scriptHref}
            speakHref={href(`/c/${session.orgSlug}/knowledge?tab=training`)}
            callHref={href(`/c/${session.orgSlug}/calls/${call.id}`)}
          />
        </>
      )}
    </StepScreen>
  );
}

function Recording({
  callId,
  durationS,
  moments,
}: {
  callId: string;
  durationS: number | null;
  moments: NonNullable<ReturnType<typeof useCall>["data"]>["moments"];
}) {
  const { session } = useClientRealm();
  const recording = useRecordingLink(session, callId);
  // The card shows its own pending face and the refusal under its button.
  useActionFeedback(recording, { errorDisplay: "inline" });
  const player = useRef<CallAudioPlayerHandle>(null);
  return (
    <RecordingCard
      recording={recording}
      playerRef={player}
      onTimeUpdate={() => undefined}
      durationS={durationS}
      moments={moments}
    />
  );
}

/**
 * The quiet ways to change it, after the reward and before the next step (Phase 3b): what this
 * work says, on the line's or the campaign's own page; and folded, because few need them now,
 * how every agent speaks and this call kept as a practice test.
 */
function ChangeIt({ scriptHref, speakHref, callHref }: { scriptHref: string; speakHref: string; callHref: string }) {
  return (
    <section aria-labelledby="first-call-change" className="space-y-3 pt-2">
      <div>
        <h3 id="first-call-change" className="text-heading text-ink">
          Want it to say something different?
        </h3>
        <p className="mt-1 text-meta text-ink-muted">What it says is written for this job.</p>
      </div>
      <Link href={scriptHref} className={SECONDARY_BUTTON}>
        <PencilLine aria-hidden className="h-4 w-4" />
        Change what it says
      </Link>
      <Disclosure variant="inline" headingLevel={4} title="More ways to change it">
        <ul className="space-y-3">
          <li>
            <Link href={speakHref} className={TEXT_ACTION}>
              Company training
            </Link>
            <p className="text-meta text-ink-muted">How all your agents speak.</p>
          </li>
          <li>
            <Link href={callHref} className={TEXT_ACTION}>
              Open this call
            </Link>
            <p className="text-meta text-ink-muted">Everything we kept from it.</p>
          </li>
        </ul>
      </Disclosure>
    </section>
  );
}

/**
 * AFTER THE STEPS (D-855): "{name} is on your team".
 *
 * What is done, what the trial has left (as calls where that can be said honestly), and the
 * next step: add credit to go live. No go-live reward: that is recorded as a possible feature
 * only (onboarding-vs-outpero §7).
 */
export function TeamStep({
  agent,
  run,
  work,
  onBack,
}: {
  agent: Agent;
  run: FirstRun;
  work: FirstWork | null;
  onBack: () => void;
}) {
  const { session, href } = useClientRealm();
  const panel = useTrialPanel(session);
  const finish = useFinishFirstRun(session);
  // Each button finishes the guide and then leaves for its page whatever the answer, so a
  // refusal is toasted (the stack outlives the navigation) and the state is on the button
  // that was pressed.
  const finishFeedback = useActionFeedback(finish, { errorTitle: "Could not finish the guide" });
  const [pressed, setPressed] = useState<string | null>(null);
  const router = useRouter();
  const trial = panel.data;
  const left = trial?.on_trial ? callsLeft(trial.minutes_left, trial.max_call_seconds) : null;
  const agentHref = href(`/c/${session.orgSlug}/agents/${agent.id}`);
  const finishThen = (to: string) => {
    setPressed(to);
    finish.mutate(null, { onSettled: () => router.push(to) });
  };
  const tourHref = `${agentHref}?tour=1`;
  const homeHref = href(`/c/${session.orgSlug}`);
  const statusOf = (to: string) => (pressed === to ? finishFeedback.status : "idle");
  const held = (to: string) => finish.isPending && pressed !== to;
  const chips = trial?.on_trial
    ? [
        FIRST.trialMinutes(trial.minutes_left ?? 0),
        left !== null ? FIRST.trialCalls(left) : null,
        trial.days_remaining !== null && trial.days_remaining !== undefined ? FIRST.trialDays(trial.days_remaining) : null,
      ].filter((chip): chip is string => chip !== null)
    : [];

  return (
    <StepScreen onCanvas title={`${agent.name} is on your team`} hint="Ready for test calls." onBack={onBack}>
      <div className="grid grid-cols-1 gap-(--panel-gap) lg:grid-cols-2 lg:items-start">
        <section aria-label={`${agent.name}, ready`}>
          <Panel>
            <div className="flex min-w-0 items-center gap-3">
              <Monogram id={agent.id} name={agent.name} />
              <div className="min-w-0 flex-1">
                <p className="break-words text-heading text-ink">{agent.name}</p>
                <p className="text-meta text-ink-muted">{jobsTitle(run.jobs) ?? jobOf(agent)}</p>
              </div>
            </div>
            <div className="mt-(--panel-y) space-y-4 border-t border-line pt-(--panel-y)">
              <VoiceLine agent={agent} note={null} named />
              <WorkOpening work={work} lang={agent.language_primary} />
            </div>
          </Panel>
        </section>

        <div className="space-y-(--panel-gap)">
          <GoLiveCard agentName={agent.name} chips={chips} statusOf={statusOf} held={held} onGo={finishThen} />
          {run.jobs.includes("call_new_leads") ? (
            <section aria-label={FIRST.leadForm}>
              <Panel className="flex items-start gap-3">
                <span aria-hidden className="grid h-8 w-8 shrink-0 place-items-center rounded-lg bg-brand-soft text-brand-strong">
                  <Link2 className="h-4 w-4" />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="text-body font-semibold text-ink">{FIRST.leadForm}</p>
                  <Why>New enquiries reach {agent.name} in minutes, so it calls while they are keen.</Why>
                </div>
                <Link href={href(`/c/${session.orgSlug}/lead-sources`)} className={`${SECONDARY_BUTTON_SM} shrink-0`}>
                  Connect
                </Link>
              </Panel>
            </section>
          ) : null}
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
        <ActionButton
          variant="secondary"
          status={statusOf(tourHref)}
          disabled={held(tourHref)}
          pendingLabel="Opening…"
          successLabel="Opening"
          onClick={() => finishThen(tourHref)}
        >
          <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">Show me around {agent.name}</span>
        </ActionButton>
        <ActionButton
          variant="text"
          status={statusOf(homeHref)}
          disabled={held(homeHref)}
          pendingLabel="Opening…"
          successLabel="Opening"
          onClick={() => finishThen(homeHref)}
        >
          Go to my dashboard
          <ArrowRight aria-hidden className="h-4 w-4" />
        </ActionButton>
      </div>
    </StepScreen>
  );
}

type StepState = "done" | "current" | "waiting" | "in_review" | "attention";

/** Where each step stands, from the go-live guide's own state: the same three steps it walks. */
export function goLiveSteps(
  guide: Pick<GoLive, "verify" | "number"> & Partial<Pick<GoLive, "agreements" | "switch_on">> | undefined,
): { id: GoLiveStepId; label: string; state: StepState }[] {
  const verify = guide?.verify ?? "todo";
  const done: Record<GoLiveStepId, boolean> = {
    // An agent goes live only once the agreements are accepted too, so they close this step with it.
    verify: verify === "done" && (guide?.agreements ?? "done") === "done",
    number: guide?.number === "done",
    switch_on: guide?.switch_on === "done",
  };
  const note = verify === "in_review" ? "in_review" : verify === "needs_attention" ? "attention" : "current";
  const current = GO_LIVE_STEPS.findIndex((step) => !done[step.id]);
  return GO_LIVE_STEPS.map((step, index) => ({
    ...step,
    state: done[step.id] ? "done" : index !== current ? "waiting" : step.id === "verify" ? note : "current",
  }));
}

const STEP_NOTE: Partial<Record<StepState, string>> = { in_review: "In review", attention: "Needs you" };

/**
 * THE GO LIVE CARD (D-918): the screen's one primary next step. Its picture is the auth pages'
 * voice field, contained (`VoiceWave contained`), with nothing on it: the steps and the button
 * sit below it on the panel. The steps come from `GET /v1/go-live`; the button does the first
 * one not done, and says so when that needs credit first.
 */
function GoLiveCard({
  agentName,
  chips,
  statusOf,
  held,
  onGo,
}: {
  agentName: string;
  /** What the free trial has left. */
  chips: readonly string[];
  statusOf: (to: string) => FeedbackStatus;
  held: (to: string) => boolean;
  onGo: (to: string) => void;
}) {
  const { session, href } = useClientRealm();
  const guide = useGoLive(session);
  const steps = goLiveSteps(guide.isError ? undefined : guide.data);
  const step = steps.find((entry) => entry.state !== "done" && entry.state !== "waiting") ?? null;
  const needsCredit = guide.data?.number === "add_credit" || (guide.data !== undefined && !guide.data.owed_at);
  const credit = step?.id === "number" && needsCredit;
  const to = href(credit ? `/c/${session.orgSlug}/billing?tab=credits` : `/c/${session.orgSlug}/go-live`);
  const label = credit
    ? "Add credit"
    : step?.state === "attention"
      ? "Open my business check"
      : step?.state === "in_review"
        ? "See your steps"
        : step?.id === "verify"
          ? "Verify my business"
          : step?.id === "number"
            ? "Get your number"
            : "Put it live";
  return (
    <section aria-labelledby="go-live-title">
      <Panel>
        {/* The band IS the picture: one voice talking, across the card. Nothing sits on it. */}
        <div className="relative mb-4 h-16 overflow-hidden rounded-md sm:h-20">
          <VoiceWave contained />
        </div>
        <h3 id="go-live-title" className="mb-3 text-heading text-ink">
          Go live
        </h3>
        {guide.isPending ? (
          <Skeleton rows={3} label="Checking where you are" />
        ) : (
          <ol className="space-y-3">
            {steps.map((entry, index) => (
              <li key={entry.id} className="flex items-center gap-3">
                <StepMark state={entry.state} index={index} />
                <span className={`min-w-0 flex-1 text-body ${entry.state === "waiting" ? "text-ink-muted" : "text-ink"}`}>
                  {entry.label}
                  {STEP_NOTE[entry.state] ? <span className="text-ink-muted"> · {STEP_NOTE[entry.state]}</span> : null}
                  {entry.id === "number" && entry.state !== "done" && needsCredit ? (
                    <span className="text-ink-muted"> · Needs credit</span>
                  ) : null}
                </span>
              </li>
            ))}
          </ol>
        )}
        {guide.isError ? (
          <ProblemNotice
            what="Your steps did not load."
            error={guide.error}
            onRetry={() => void guide.refetch()}
          />
        ) : null}
        {step && !guide.isPending ? (
          <ActionButton
            className="mt-4 max-sm:w-full"
            status={statusOf(to)}
            disabled={held(to)}
            pendingLabel="Opening…"
            successLabel="Opening"
            onClick={() => onGo(to)}
          >
            {label}
          </ActionButton>
        ) : null}
        {step ? <p className="mt-4 text-meta text-ink-muted">Until then, {agentName} only makes test calls to you.</p> : null}
        {chips.length > 0 ? (
          <ul className="mt-3 flex flex-wrap gap-2" aria-label="Your free trial">
            {chips.map((chip) => (
              <li key={chip} className="chip bg-surface-muted tabular-nums text-ink">
                {chip}
              </li>
            ))}
          </ul>
        ) : null}
      </Panel>
    </section>
  );
}

function StepMark({ state, index }: { state: StepState; index: number }) {
  if (state === "done")
    return (
      <span className="grid h-6 w-6 shrink-0 place-items-center rounded-full bg-brand-strong text-white">
        <span className="sr-only">Done: </span>
        <Check aria-hidden className="h-3.5 w-3.5" strokeWidth={3} />
      </span>
    );
  const current = state !== "waiting";
  return (
    <span
      className={`grid h-6 w-6 shrink-0 place-items-center rounded-full border text-meta font-semibold tabular-nums ${
        current ? "border-brand-strong text-brand-strong" : "border-line text-ink-faint"
      }`}
    >
      <span className="sr-only">{current ? "Next: " : "Later: "}</span>
      {index + 1}
    </span>
  );
}
