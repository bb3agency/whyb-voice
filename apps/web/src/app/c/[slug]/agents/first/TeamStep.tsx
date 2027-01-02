"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState } from "react";
import { Check, Phone } from "lucide-react";

import { useOpenPage } from "@/components/leaveGuard";
import { PART } from "@/components/onboarding/stage";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import { Why } from "@/components/why";
import type { Agent } from "@/lib/api/agents";
import { useFinishFirstRun, type FirstRun } from "@/lib/api/firstRun";
import { useGoLive, type GoLive } from "@/lib/api/goLive";
import { useCheckNeedsCredit } from "@/lib/api/kyc";
import { useClientRealm } from "@/lib/api/session";
import { useTrialPanel } from "@/lib/api/trialCalls";
import { jobOf, jobsTitle, type FirstWork } from "@/lib/firstAgent";
import { GO_LIVE_STEPS, type GoLiveStepId } from "@/lib/goLiveSteps";

import { CallCard, CardFoot } from "@/components/onboarding/callCard";
import { AgentSays, LIST_ROW, VoiceRow } from "./AgentSays";
import { MeetStep } from "./MeetStep";
import { VoiceBars } from "./VoiceBars";
import { FIRST, GO_LIVE } from "../../_ui/copy";

/**
 * AFTER THE STEPS (D-855): "{name} is on your team".
 *
 * What is done, what the trial has left (as calls where that can be said honestly), and the
 * next step: add credit to go live. No go-live reward: that is recorded as a possible feature
 * only (onboarding-vs-competitor-a §7).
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
  const openPage = useOpenPage();
  const way = useGoLiveWay();
  const live = way.live;
  const trial = panel.data;
  const agentHref = href(`/c/${session.orgSlug}/agents/${agent.id}`);
  const finishThen = (to: string) => {
    if (run.finished_at) {
      openPage(to);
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
        trial.days_remaining !== null && trial.days_remaining !== undefined ? FIRST.trialDays(trial.days_remaining) : null,
      ].filter((line): line is string => line !== null)
    : [];

  const job = jobsTitle(run.jobs) ?? jobOf(agent);
  const trialFoot =
    left.length > 0 ? (
      <CardFoot icon={<Phone />} title="Your free trial">
        {left.join(", ")}
      </CardFoot>
    ) : null;
  const goTo = (to: string, label: string) => (
    <ActionButton
      variant="text"
      status={statusOf(to)}
      disabled={held(to)}
      pendingLabel="Opening…"
      successLabel="Opening"
      onClick={() => finishThen(to)}
    >
      <span className="min-w-0 whitespace-normal [overflow-wrap:anywhere]">{label}</span>
    </ActionButton>
  );
  return (
    <MeetStep
      title={`${agent.name} is on your team`}
      hint={live ? GO_LIVE.liveHint : FIRST.untilLive}
      onBack={onBack}
      asForm={false}
      side={
        work ? (
          <AgentSays agent={agent} work={work} foot={trialFoot} />
        ) : (
          <CallCard name={agent.name} status={job} live strip={<VoiceBars bars={60} className="h-10" />} foot={trialFoot} />
        )
      }
      // Going live is the next thing to do; once there is nothing left of it, the dashboard is.
      primary={way.to ? way.label : "Go to Dashboard"}
      status={statusOf(way.to ?? homeHref)}
      disabled={held(way.to ?? homeHref)}
      pendingLabel="Opening…"
      successLabel="Opening"
      onSubmit={() => finishThen(way.to ?? homeHref)}
      aside={way.to ? goTo(homeHref, "Go to Dashboard") : null}
    >
      <ProblemNotice error={finish.error} />
      <GoLivePath way={way} />
      <div className="border-t border-line">
        <VoiceRow agent={agent} />
        {run.jobs.includes("call_new_leads") ? (
          <section aria-label={FIRST.leadForm} className={LIST_ROW}>
            <div className="min-w-0 grow">
              <h3 className="text-base! leading-6! font-normal! text-ink">{FIRST.leadForm}</h3>
              <Why>New enquiries reach {agent.name} in minutes, so it calls while they are keen.</Why>
            </div>
            <Link href={href(`/c/${session.orgSlug}/lead-sources`)} className={SECONDARY_BUTTON_SM}>
              Connect
            </Link>
          </section>
        ) : null}
        <div className={LIST_ROW}>{goTo(tourHref, `Show me around ${agent.name}`)}</div>
      </div>
    </MeetStep>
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

/** What each step asks for, in the fewest words. */
const STEP_LINE: Record<GoLiveStepId, string> = {
  verify: "With Aadhaar or PAN.",
  number: "Take a new one, or forward yours.",
  switch_on: "Customers can reach it from then on.",
};

/**
 * THE WAY TO GOING LIVE (D-918), from `GET /v1/go-live`: the guide's own three steps, and where the
 * step's button leads, which is that guide, or the credit page when the first step not done needs
 * credit.
 */
function useGoLiveWay() {
  const { session, href } = useClientRealm();
  const guide = useGoLive(session);
  const steps = goLiveSteps(guide.data);
  const step = steps.find((entry) => entry.state !== "done" && entry.state !== "waiting") ?? null;
  const needsCredit = guide.data?.number === "add_credit" || (guide.data !== undefined && !guide.data.owed_at);
  const checkNeedsCredit = useCheckNeedsCredit(session, guide.data?.verify === "todo");
  const credit = (step?.id === "number" && needsCredit) || (step?.id === "verify" && checkNeedsCredit);
  const wantsCredit = (entry: (typeof steps)[number]) =>
    (entry.id === "number" && entry.state !== "done" && needsCredit) ||
    (entry.id === "verify" && entry.state === "current" && checkNeedsCredit);
  return {
    guide,
    steps: steps.map((entry) => ({ ...entry, needsCredit: wantsCredit(entry) })),
    live: guide.data?.switch_on === "done",
    to:
      step && !guide.isPending
        ? href(credit ? `/c/${session.orgSlug}/billing?tab=credits&from=go-live` : `/c/${session.orgSlug}/go-live`)
        : null,
    // The guide has the step's own button, so this one says only that it leads there.
    label: credit ? "Add credit" : "See your steps",
  };
}

function GoLivePath({ way }: { way: ReturnType<typeof useGoLiveWay> }) {
  const { guide, steps, live } = way;
  return (
    <section aria-labelledby="go-live-title">
      <h3 id="go-live-title" className={PART}>
        {live ? GO_LIVE.liveTitle : "Go live"}
      </h3>
      {guide.isPending ? (
        <Skeleton rows={3} label="Checking where you are" />
      ) : (
        <ol className="mt-1">
          {steps.map((entry, index) => (
            <li key={entry.id} className="flex gap-4 border-b border-line py-4 last:border-0 last:pb-0">
              <StepMark state={entry.state} index={index} />
              <span className="min-w-0 grow">
                <span className="block text-base leading-6 font-emphasis text-ink">
                  {entry.label}
                  {STEP_NOTE[entry.state] ? <span className="font-normal text-ink-muted"> · {STEP_NOTE[entry.state]}</span> : null}
                </span>
                {entry.state === "done" ? null : (
                  <span className="block text-base leading-6 text-pretty text-ink-muted">
                    {entry.needsCredit ? "Needs credit first." : STEP_LINE[entry.id]}
                  </span>
                )}
              </span>
            </li>
          ))}
        </ol>
      )}
      {guide.isError ? (
        <ProblemNotice what="Your steps did not load." error={guide.error} onRetry={() => void guide.refetch()} />
      ) : null}
    </section>
  );
}

function StepMark({ state, index }: { state: StepState; index: number }) {
  if (state === "done")
    return (
      <span className="grid size-9 shrink-0 place-items-center rounded-full bg-action text-on-action">
        <span className="sr-only">Done: </span>
        <Check aria-hidden className="size-5" strokeWidth={2.5} />
      </span>
    );
  const current = state !== "waiting";
  return (
    <span
      className={`grid size-9 shrink-0 place-items-center rounded-full text-base font-emphasis tabular-nums ${
        current ? "bg-brand-soft text-brand-strong" : "bg-app text-ink-muted"
      }`}
    >
      <span className="sr-only">{current ? "Next: " : "Later: "}</span>
      {index + 1}
    </span>
  );
}
