"use client";

import Link from "next/link";
import { useEffect, useState, type ReactNode } from "react";
import { PhoneOutgoing } from "lucide-react";

import { ActionButton, hasFailed, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import {
  FIELD_INLINE,
  FIELD_LABEL,
  NoticeBox,
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  formatIST,
} from "@/components/ui";
import { OWN_NUMBER_WAIT, OwnNumberTick, useOwnNumberTick } from "@/components/ownNumberTick";
import { paperworkKinds, usePaperwork } from "@/components/paperwork/context";
import { TestCallsPausedNote, useTestCallsPaused } from "@/components/phoneService";
import { RowLink } from "@/components/console/checklist";
import { Section } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { canTestCall, isDeleted } from "@/lib/agentState";
import { useAgentJobs } from "@/lib/api/agentJobs";
import { useAgentLifecycle, useAgents } from "@/lib/api/agents";
import { ApiProblem } from "@/lib/api/client";
import { TEST_CALLS_PAUSED } from "@/lib/api/phoneService";
import { useClientRealm } from "@/lib/api/session";
import { useKeptState } from "@/lib/keptState";
import {
  NO_TEST_LINE_RULE,
  testCallIsLive,
  testCallPollMs,
  usePlaceTrialCall,
  useRecentTestCalls,
  useTestCall,
  type TrialPanel,
} from "@/lib/api/trialCalls";

import { LifecycleError } from "./agents/AgentLifecycle";
import { EarlierTestCalls, TestCallFollow } from "./TestCallStatus";
import { FreeMinutesMeter } from "./TrialBanner";
import { HOME, TRIAL } from "./_ui/copy";
import { Why } from "@/components/why";
import { say, sayCount } from "@/lib/words/say";
import { windowWords } from "./campaigns/callingWindow";

/**
 * THE FREE TRIAL, on the dashboard (D-697): what is left of it, a test call, and the one
 * step that ends it.
 *
 * A trial account builds agents and places test calls to a number it types, from a shared
 * WHYB Voice number, and nothing else. Everything a business goes live with — verifying the
 * business, its own phone number, answering calls and calling its leads — opens once it
 * adds credit, and the panel says so in that order.
 *
 * The trial comes WITH the dashboard read (`DashboardOut.trial`, D-787) rather than from its
 * own `GET /v1/trial`, so the card renders in the same paint as the rest of the dashboard:
 * a read of its own would be a second round trip, and a card that arrives late pushes the
 * dashboard down. Renders NOTHING for an account that is not on a trial — a placeholder on
 * every other dashboard would be noise — and the dashboard says its own read's failure.
 *
 * A paying account has no card here: its test calls are placed per agent, on the agent's
 * What it knows (`agents/[agentId]/sections/tryIt.tsx`, D-859; founder, 4 Nov 2026).
 */
export function TrialCallPanel({
  slug,
  trial,
  canAddCredit,
}: {
  slug: string;
  trial: TrialPanel | null | undefined;
  /** The credit page is the owner's; to anyone else the card offers no way there. */
  canAddCredit: boolean;
}) {
  const { href } = useClientRealm();
  if (!trial?.on_trial) return null;
  return (
    <TrialCallCard
      trial={trial}
      creditsHref={canAddCredit ? href(`/c/${slug}/billing?tab=credits`) : null}
      agentsHref={href(`/c/${slug}/agents`)}
      newAgentHref={href(`/c/${slug}/agents/first`)}
    />
  );
}

/**
 * Why "Make a test call" cannot be pressed yet, in one short line, or null. Exported for the
 * test. `canCall` false is said by the trial's own lines above the form, so not again here.
 */
export function callWait({
  onCall,
  agentsLoading,
  number,
  canCall,
  mine,
}: {
  onCall: boolean;
  agentsLoading: boolean;
  number: string;
  canCall: boolean;
  /** "This number is my own" is ticked: a test call rings only the caller's own phone. */
  mine: boolean;
}): string | null {
  if (!canCall) return null;
  if (onCall) return say("Wait for this call to end");
  if (agentsLoading) return say("Waiting for your agents to load");
  if (number.trim() === "") return say("Type a number to call");
  if (number.replace(/\D/g, "").length < 10) return say("Type the whole number");
  if (!mine) return OWN_NUMBER_WAIT();
  return null;
}

/**
 * Hands its child whether the followed test call is still ringing or talking. It reads the
 * same query the follow card polls, so it adds no request. Only while that card still polls:
 * a call the engine never closed stops holding the button when the follow window ends, so
 * the button cannot stay grey forever.
 */
function LiveCallGate({
  callId,
  placed,
  children,
}: {
  callId: string | null;
  /** Placed by this press: it holds the button from then on, before its first read arrives. */
  placed: boolean;
  children: (onCall: boolean) => ReactNode;
}) {
  if (callId === null) return <>{children(false)}</>;
  return (
    <FollowedCallGate callId={callId} placed={placed}>
      {children}
    </FollowedCallGate>
  );
}

function FollowedCallGate({
  callId,
  placed,
  children,
}: {
  callId: string;
  placed: boolean;
  children: (onCall: boolean) => ReactNode;
}) {
  const { session } = useClientRealm();
  const read = useTestCall(session, callId);
  const call = read.data;
  const live = call !== undefined && testCallIsLive(call);
  // Re-read the clock while live: the follow window can end between two polls.
  const [, tick] = useState(0);
  useEffect(() => {
    if (!live) return undefined;
    const timer = window.setInterval(() => tick((n) => n + 1), 5_000);
    return () => window.clearInterval(timer);
  }, [live]);
  if (placed && read.isPending) return <>{children(true)}</>;
  return <>{children(live && call !== undefined && testCallPollMs(call) !== false)}</>;
}

/** A status chip: a fact at a glance, never a sentence (the card's days and calls today). */
function Chip({ children, title }: { children: React.ReactNode; title?: string }) {
  return (
    <li title={title} className="tabular-nums">
      <StatusPill>{children}</StatusPill>
    </li>
  );
}

/** The free minutes, from the trial the dashboard read. */
function TrialMinutes({ trial }: { trial: TrialPanel }) {
  const free = trial.free_minutes ?? 0;
  const left = Math.max(0, Math.min(free, trial.minutes_left ?? free));
  return <FreeMinutesMeter free={free} left={left} usedUp={TRIAL.minutesUsedUp} />;
}

function minutesText(seconds: number): string {
  const minutes = Math.max(1, Math.round(seconds / 60));
  return sayCount(minutes, "{minutes} minute", "{minutes} minutes", { minutes });
}

/**
 * The refusal of a Studio test call once the trial's Studio minutes are used
 * (`compliance/trial_access.TRIAL_STUDIO_MINUTES_USED_RULE`). Its remediation names two ways
 * on: the card already offers Add credit, so this adds the other, the agent's voice.
 */
export const STUDIO_MINUTES_USED = "trial_studio_minutes_used";

/**
 * In place of the test-call form while no line is set up for it: why, and the way to try the
 * agent that works now, typing to it on its first job's own page, where its script answers.
 */
function TypeInstead({ reason, agentId }: { reason: string; agentId: string }) {
  const { session, href } = useClientRealm();
  const job = useAgentJobs(session, agentId).data?.jobs[0];
  const to = job
    ? `/c/${session.orgSlug}/${job.kind === "inbound_line" ? "inbound" : "campaigns"}/${job.id}`
    : `/c/${session.orgSlug}/agents/${agentId}?section=training`;
  return (
    <div className="space-y-3">
      <p role="status" className="text-body text-ink-muted">
        {reason}
      </p>
      <Link href={href(to)} className={SECONDARY_BUTTON_SM}>
        {TRIAL.typeInstead}
      </Link>
    </div>
  );
}

/** The card itself, separate from the read so it can be tested with a fixed answer. */
export function TrialCallCard({
  trial,
  creditsHref,
  agentsHref,
  newAgentHref,
}: {
  trial: TrialPanel;
  /** Null for someone who may not add credit. */
  creditsHref: string | null;
  agentsHref: string;
  newAgentHref: string;
}) {
  const { session, href } = useClientRealm();
  const agents = useAgents(session);
  const place = usePlaceTrialCall(session);
  // Found again after a change to the agent: an owner tests, edits and tests again, from the same phone.
  const [agentId, setAgentId] = useKeptState(`trial-call:${session.orgSlug}:agent`, "");
  const [number, setNumber] = useKeptState(`trial-call:${session.orgSlug}:number`, "");
  const { mine: numberIsMine, setMine: setNumberIsMine } = useOwnNumberTick(number);
  const offerPaperwork = usePaperwork();

  // Every agent can be test-called, including a draft and one that only answers calls: a
  // draft is got ready first (the same `/prepare` the first run uses), and the server says in
  // its own words what stops that.
  const dialers = agents.data?.filter((agent) => !isDeleted(agent));
  const chosen = dialers?.some((agent) => agent.id === agentId) ? agentId : (dialers?.[0]?.id ?? "");
  const chosenAgent = dialers?.find((agent) => agent.id === chosen);
  const prepare = useAgentLifecycle(session, chosen);
  // Both failures are said beside the form (ProblemNotice below), so neither is toasted.
  const prepareFeedback = useActionFeedback(prepare, { errorDisplay: "inline" });
  const placeFeedback = useActionFeedback(place, { errorDisplay: "inline" });
  const { paused, errorIsPause } = useTestCallsPaused(place.error);
  // Nothing in the form can be used until our own line is set up, so it is not shown.
  const noLine = !trial.can_call && trial.blocked_rule === NO_TEST_LINE_RULE && chosen !== "";
  const ready = trial.can_call && chosen !== "" && number.trim() !== "" && numberIsMine;
  // The paperwork dialog asks for what these refusals are missing, so the card says nothing of them.
  const prepareInDialog = paperworkKinds(prepare.error).length > 0;
  const placeInDialog = paperworkKinds(place.error).length > 0;
  /* One button runs both steps, so it shows the step in flight. Once the call is placed the
     block below says where it is, and a refusal (`blocked`) is the status line's to give, so
     neither is ticked here. */
  const shown =
    prepareFeedback.status === "pending" || (hasFailed(prepareFeedback.status) && !prepareInDialog)
      ? prepareFeedback.status
      : placeFeedback.status;
  const callStatus: FeedbackStatus =
    shown === "success" || (hasFailed(shown) && placeInDialog) ? "idle" : shown;

  const call = async (): Promise<void> => {
    if (chosenAgent && !canTestCall(chosenAgent)) {
      try {
        await prepare.mutateAsync("prepare");
      } catch (refused) {
        // Getting the agent ready can be refused for paperwork; once it is accepted, the
        // whole press runs again, the ready step and the call.
        offerPaperwork(refused, () => void call().catch(() => undefined));
        throw refused;
      }
    }
    placeFeedback.run({ agentId: chosen, number: number.trim(), numberIsMine });
  };

  // The call just placed is followed by its id; with none placed in this visit, the day's
  // newest test call is, so a reload or a trip to another page loses nothing (D-885).
  const recent = useRecentTestCalls(session);
  const placedId = place.data?.status === "queued" ? (place.data.call_id ?? null) : null;
  const newest = recent.data !== undefined && recent.data.length > 0 ? recent.data[0] : null;
  const followedId = placedId ?? newest?.id ?? null;
  const earlier = recent.data?.filter((row) => row.id !== followedId).slice(0, 2);

  return (
    <Section
      panel
      title={TRIAL.title}
      action={
        <ul className="flex flex-wrap gap-2" aria-label={say("Your trial at a glance")}>
          <Chip title={trial.ends_at ? say("Ends {endsAt} IST", { endsAt: formatIST(trial.ends_at) }) : undefined}>
            {TRIAL.daysLeft(trial.days_remaining)}
          </Chip>
          <Chip>{TRIAL.callsToday(trial.calls_today, trial.daily_cap)}</Chip>
        </ul>
      }
    >
      <div className="@container">
        {/* The call on the left; what is left of the trial, and the way out of it, beside it. */}
        <div className="grid grid-cols-1 gap-x-8 gap-y-5 @4xl:grid-cols-[minmax(0,1fr)_20rem]">
          <div className="min-w-0 space-y-4">
            {!trial.pledge_accepted && (
              <NoticeBox
                tone="warn"
                title={TRIAL.pledgeTitle}
                action={
                  <button
                    type="button"
                    className={PRIMARY_BUTTON_SM}
                    onClick={() => offerPaperwork("outbound_pledge_missing")}
                  >
                    {TRIAL.pledgeAction}
                  </button>
                }
              />
            )}

            {trial.blocked_reason && trial.pledge_accepted && !noLine && (
              <p role="status" className="text-sm text-warn">
                {trial.blocked_reason}
              </p>
            )}

            {noLine ? (
              <TypeInstead reason={trial.blocked_reason ?? ""} agentId={chosen} />
            ) : (
            <form
              className="flex flex-wrap items-start gap-3"
              noValidate
              onSubmit={(event) => {
                event.preventDefault();
                if (ready && callStatus !== "pending") call().catch(() => undefined);
              }}
            >
              <label className="block w-full min-w-0 sm:w-auto">
                <span className={FIELD_LABEL}>{TRIAL.agent}</span>
                {agents.error && !agents.data ? (
                  <span className="mt-1 flex items-center gap-3 text-sm text-ink-muted">
                    {TRIAL.agentsFailed}
                    <button type="button" onClick={() => void agents.refetch()} className={SECONDARY_BUTTON_SM}>
                      {HOME.tryAgain}
                    </button>
                  </span>
                ) : agents.data !== undefined && agents.data.length === 0 ? (
                  <span className="mt-1 flex flex-wrap items-center gap-3 text-sm text-ink-muted">
                    {TRIAL.noAgents}
                    <Link href={newAgentHref} className={SECONDARY_BUTTON_SM}>
                      {TRIAL.buildFirst}
                    </Link>
                  </span>
                ) : (
                  <select
                    value={chosen}
                    onChange={(event) => {
                      setAgentId(event.target.value);
                      place.reset();
                      prepare.reset();
                    }}
                    className={`${FIELD_INLINE} mt-1 w-full sm:w-auto sm:min-w-48`}
                  >
                    {dialers?.map((agent) => (
                      <option key={agent.id} value={agent.id}>
                        {canTestCall(agent) ? agent.name : say("{name} (gets ready when you call)", { name: agent.name })}
                      </option>
                    ))}
                  </select>
                )}
              </label>
              <label className="block w-full min-w-0 sm:w-auto">
                <span className={FIELD_LABEL}>{TRIAL.number}</span>
                <input
                  value={number}
                  onChange={(event) => {
                    setNumber(event.target.value);
                    place.reset();
                  }}
                  minLength={8}
                  maxLength={20}
                  inputMode="tel"
                  autoComplete="off"
                  placeholder={say("9876543210 or +919876543210")}
                  className={`${FIELD_INLINE} mt-1 w-full tabular-nums max-sm:placeholder:text-[0.8125rem] sm:w-72`}
                />
              </label>
              <div className="basis-full">
                <OwnNumberTick
                  mine={numberIsMine}
                  onChange={(on) => {
                    setNumberIsMine(on);
                    place.reset();
                  }}
                />
              </div>
              <LiveCallGate callId={followedId} placed={placedId !== null}>
                {(onCall) => {
                  const wait = paused
                    ? TEST_CALLS_PAUSED
                    : callWait({
                        onCall,
                        agentsLoading: agents.isPending,
                        number,
                        canCall: trial.can_call,
                        mine: numberIsMine,
                      });
                  return (
                    // After the tick, as in every other test-call form, with what it waits for beside it.
                    <div className="flex basis-full flex-wrap items-center gap-x-3 gap-y-1">
                      <ActionButton
                        type="submit"
                        // What `callWait` does not name is said by the lines above the form.
                        disabled={wait === null && !ready}
                        waitingFor={wait}
                        status={callStatus}
                        pendingLabel={prepare.isPending ? say("Getting it ready") : say("Starting")}
                      >
                        <PhoneOutgoing aria-hidden className="h-4 w-4" />
                        {say("Call me")}
                      </ActionButton>
                    </div>
                  );
                }}
              </LiveCallGate>
            </form>
            )}

            {place.data?.status === "blocked" && paperworkKinds(place.data).length === 0 && (
              <p role="status" className="text-sm text-warn">
                {place.data.blocked_reason ?? TRIAL.blocked}
              </p>
            )}
            {prepareInDialog ? null : <LifecycleError error={prepare.error} />}
            {place.error && errorIsPause && !paused && <TestCallsPausedNote className="" />}
            {place.error && !errorIsPause && !placeInDialog && <ProblemNotice what={say("Could not make the test call.")} error={place.error} />}
            {place.error instanceof ApiProblem && place.error.code === STUDIO_MINUTES_USED && (
              <Link href={href(`/c/${session.orgSlug}/agents/${chosen}?section=voice`)} className={PRIMARY_BUTTON_SM}>
                {say("Choose a Clear voice")}
              </Link>
            )}

            {followedId !== null ? (
              <TestCallFollow
                key={followedId}
                callId={followedId}
                callerNumber={followedId === placedId ? place.data?.caller_number : null}
                paid={false}
                heading={followedId === placedId ? say("This test call") : say("Your last test call")}
              />
            ) : null}
            {recent.isError && !recent.data ? (
              <ProblemNotice what={say("Your earlier test calls did not load.")} error={recent.error} onRetry={() => void recent.refetch()} />
            ) : earlier !== undefined ? (
              <EarlierTestCalls calls={earlier} />
            ) : null}
          </div>
          <div className="min-w-0 space-y-4 @max-4xl:border-t @max-4xl:border-line @max-4xl:pt-4 @4xl:border-l @4xl:border-line @4xl:pl-8">
            <TrialMinutes trial={trial} />
            {/* The rules a test call keeps, one line; the whole of them behind a tap. */}
            <div>
              <p className="text-meta text-ink-muted">
                {TRIAL.rules(minutesText(trial.max_call_seconds))}
              </p>
              <Why label={TRIAL.howItWorks}>
                <p>
                  {say("Pick an agent, type an Indian number. It rings from a shared number.")}
                </p>
                {trial.ends_at ? <p>{say("Your trial ends {endsAt} IST.", { endsAt: formatIST(trial.ends_at) })}</p> : null}
                <p>
                  {say("The do-not-call list still applies. Calls go out {windowWords} unless the number is your own. The agent always says it is an AI when asked.", { windowWords: windowWords() })}
                </p>
              </Why>
            </div>
            {dialers !== undefined && dialers.length > 0 ? (
              <Link href={agentsHref} className={SECONDARY_BUTTON_SM}>
                {TRIAL.editAgents}
              </Link>
            ) : null}
            <NoticeBox
              tone="neutral"
              title={TRIAL.goLive}
              action={creditsHref ? <RowLink href={creditsHref}>{TRIAL.goLiveAction}</RowLink> : undefined}
              info={say("Ends the trial. Opens verification, your number, incoming calls and campaigns.")}
            />
          </div>
        </div>
      </div>
    </Section>
  );
}
