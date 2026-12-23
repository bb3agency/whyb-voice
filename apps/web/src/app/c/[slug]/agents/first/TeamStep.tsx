"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { ArrowRight, Check } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import { Why } from "@/components/why";
import type { Agent } from "@/lib/api/agents";
import { useFinishFirstRun, type FirstRun } from "@/lib/api/firstRun";
import { useGoLive, type GoLive } from "@/lib/api/goLive";
import { useCheckNeedsCredit } from "@/lib/api/kyc";
import { useClientRealm } from "@/lib/api/session";
import { useTrialPanel } from "@/lib/api/trialCalls";
import { callsLeft, jobOf, jobsTitle, type FirstWork } from "@/lib/firstAgent";
import { GO_LIVE_STEPS, type GoLiveStepId } from "@/lib/goLiveSteps";

import { AgentHead, AgentSays } from "./AgentSays";
import { VoiceLine } from "./AgentTakingShape";
import { MeetSheet } from "./MeetSheet";
import { FIRST, GO_LIVE } from "../../_ui/copy";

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
  // Each button finishes the guide and then leaves for its page, with the state on the button that
  // was pressed. Refused, it stays: the dashboard sends an owner whose guide is still open back here.
  const finishFeedback = useActionFeedback(finish, { errorDisplay: "inline" });
  const [pressed, setPressed] = useState<string | null>(null);
  const router = useRouter();
  const live = useGoLive(session).data?.switch_on === "done";
  const trial = panel.data;
  const calls = trial?.on_trial ? callsLeft(trial.minutes_left, trial.max_call_seconds) : null;
  const agentHref = href(`/c/${session.orgSlug}/agents/${agent.id}`);
  const finishThen = (to: string) => {
    if (run.finished_at) {
      router.push(to);
      return;
    }
    setPressed(to);
    finish.mutate(null, { onSuccess: () => router.push(to) });
  };
  const tourHref = `${agentHref}?tour=1`;
  const homeHref = href(`/c/${session.orgSlug}`);
  const statusOf = (to: string) => (pressed === to ? finishFeedback.status : "idle");
  const held = (to: string) => finish.isPending && pressed !== to;
  const left = trial?.on_trial
    ? [
        FIRST.trialMinutes(trial.minutes_left ?? 0),
        calls !== null ? FIRST.trialCalls(calls) : null,
        trial.days_remaining !== null && trial.days_remaining !== undefined ? FIRST.trialDays(trial.days_remaining) : null,
      ].filter((line): line is string => line !== null)
    : [];

  const job = jobsTitle(run.jobs) ?? jobOf(agent);
  return (
    <MeetSheet
      title={`${agent.name} is on your team`}
      hint={live ? GO_LIVE.liveHint : "Ready for test calls."}
      onBack={onBack}
      asForm={false}
      sideLabel="Going live"
      sideLast
      side={<GoLivePath agentName={agent.name} statusOf={statusOf} held={held} onGo={finishThen} />}
      foot={
        <>
          <ProblemNotice error={finish.error} />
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
              Go to Dashboard
              <ArrowRight aria-hidden className="h-4 w-4" />
            </ActionButton>
          </div>
        </>
      }
    >
      <section aria-label={`${agent.name}, ready`}>
        {work ? (
          <AgentSays agent={agent} work={work} job={job} onWhite />
        ) : (
          <AgentHead agent={agent}>
            <p className="text-meta text-ink-muted">{job}</p>
            <VoiceLine agent={agent} note={null} named />
          </AgentHead>
        )}
      </section>
      {left.length > 0 ? (
        <section aria-labelledby="first-trial-left">
          <h3 id="first-trial-left" className="text-heading text-ink">
            Your free trial
          </h3>
          <ul className="mt-1 flex flex-wrap gap-x-6 gap-y-1 text-body tabular-nums text-ink-muted">
            {left.map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
        </section>
      ) : null}
      {run.jobs.includes("call_new_leads") ? (
        <section aria-label={FIRST.leadForm} className="flex items-start gap-4 border-t border-line pt-5">
          <div className="min-w-0 flex-1">
            <h3 className="text-heading text-ink">{FIRST.leadForm}</h3>
            <Why>New enquiries reach {agent.name} in minutes, so it calls while they are keen.</Why>
          </div>
          <Link href={href(`/c/${session.orgSlug}/lead-sources`)} className={`${SECONDARY_BUTTON_SM} shrink-0`}>
            Connect
          </Link>
        </section>
      ) : null}
    </MeetSheet>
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
 * THE WAY TO GOING LIVE (D-918): the screen's one primary next step, drawn as the same kind of path
 * the call was. The steps come from `GET /v1/go-live`; the button opens that guide, or the credit
 * page when the first step not done needs credit.
 */
function GoLivePath({
  agentName,
  statusOf,
  held,
  onGo,
}: {
  agentName: string;
  statusOf: (to: string) => FeedbackStatus;
  held: (to: string) => boolean;
  onGo: (to: string) => void;
}) {
  const { session, href } = useClientRealm();
  const guide = useGoLive(session);
  const steps = goLiveSteps(guide.data);
  const step = steps.find((entry) => entry.state !== "done" && entry.state !== "waiting") ?? null;
  const needsCredit = guide.data?.number === "add_credit" || (guide.data !== undefined && !guide.data.owed_at);
  const checkNeedsCredit = useCheckNeedsCredit(session, guide.data?.verify === "todo");
  const credit = (step?.id === "number" && needsCredit) || (step?.id === "verify" && checkNeedsCredit);
  const to = href(credit ? `/c/${session.orgSlug}/billing?tab=credits&from=go-live` : `/c/${session.orgSlug}/go-live`);
  // The guide has the step's own button, so this one says only that it leads there.
  const label = credit ? "Add credit" : "See your steps";
  return (
    <section aria-labelledby="go-live-title">
      <h3 id="go-live-title" className="text-title text-ink">
        {guide.data?.switch_on === "done" ? GO_LIVE.liveTitle : "Go live"}
      </h3>
      {step ? <p className="mt-1 text-body text-ink-muted">Until then, {agentName} only makes test calls to you.</p> : null}
      {guide.isPending ? (
        <Skeleton rows={3} label="Checking where you are" />
      ) : (
        <ol className="mt-5">
          {steps.map((entry, index) => (
            <li key={entry.id} className={`relative flex items-start gap-3 ${index === steps.length - 1 ? "" : "pb-5"}`}>
              {index === steps.length - 1 ? null : (
                <span
                  aria-hidden
                  className={`absolute bottom-0 left-[13px] top-7 w-0.5 ${entry.state === "done" ? "bg-brand-strong" : "bg-brand/25"}`}
                />
              )}
              <StepMark state={entry.state} index={index} />
              <span className={`min-w-0 flex-1 pt-0.5 text-body ${entry.state === "waiting" ? "text-ink-muted" : "font-semibold text-ink"}`}>
                {entry.label}
                {STEP_NOTE[entry.state] ? <span className="font-normal text-ink-muted"> · {STEP_NOTE[entry.state]}</span> : null}
                {(entry.id === "number" && entry.state !== "done" && needsCredit) ||
                (entry.id === "verify" && entry.state === "current" && checkNeedsCredit) ? (
                  <span className="font-normal text-ink-muted"> · Needs credit</span>
                ) : null}
              </span>
            </li>
          ))}
        </ol>
      )}
      {guide.isError ? (
        <ProblemNotice what="Your steps did not load." error={guide.error} onRetry={() => void guide.refetch()} />
      ) : null}
      {step && !guide.isPending ? (
        <ActionButton
          variant="primary-lg"
          className="mt-6 w-full"
          status={statusOf(to)}
          disabled={held(to)}
          pendingLabel="Opening…"
          successLabel="Opening"
          onClick={() => onGo(to)}
        >
          {label}
        </ActionButton>
      ) : null}
    </section>
  );
}

function StepMark({ state, index }: { state: StepState; index: number }) {
  if (state === "done")
    return (
      <span className="relative grid size-7 shrink-0 place-items-center rounded-full bg-brand-strong text-white">
        <span className="sr-only">Done: </span>
        <Check aria-hidden className="h-3.5 w-3.5" strokeWidth={3} />
      </span>
    );
  const current = state !== "waiting";
  return (
    <span
      className={`relative grid size-7 shrink-0 place-items-center rounded-full border bg-surface text-meta font-semibold tabular-nums ${
        current ? "border-2 border-brand-strong text-brand-strong" : "border-line text-ink-muted"
      }`}
    >
      <span className="sr-only">{current ? "Next: " : "Later: "}</span>
      {index + 1}
    </span>
  );
}
