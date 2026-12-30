"use client";

import Link from "next/link";
import { useEffect, useId, useState, type ReactNode } from "react";
import { PhoneOutgoing } from "lucide-react";

import { ActionButton, hasFailed, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import {
  FIELD_INLINE,
  FIELD_LABEL,
  NoticeBox,
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  formatCount,
  formatIST,
  istDateStamp,
} from "@/components/ui";
import { OWN_NUMBER_WAIT, OwnNumberTick, useOwnNumberTick } from "@/components/ownNumberTick";
import { paperworkKinds, usePaperwork } from "@/components/paperwork/context";
import { TestCallsPausedNote, useTestCallsPaused } from "@/components/phoneService";
import { AgentMark } from "@/components/console/agentMark";
import { InfoTip } from "@/components/console/infoTip";
import { TEXT_ACTION_SM } from "@/components/console/textAction";
import { canTestCall, isDeleted } from "@/lib/agentState";
import { useAgentJobs } from "@/lib/api/agentJobs";
import { useAgentLifecycle, useAgents } from "@/lib/api/agents";
import { ApiProblem } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { TEST_CALLS_PAUSED } from "@/lib/api/phoneService";
import { useClientRealm } from "@/lib/api/session";
import { useKeptState } from "@/lib/keptState";
import { lightGround } from "@/lib/light/palettes";
import { serverNow } from "@/lib/serverClock";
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
import { HOME, TRIAL } from "./_ui/copy";
import { Why } from "@/components/why";
import { say, sayCount, sayGiven } from "@/lib/words/say";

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
  const { session, href } = useClientRealm();
  // A test call rings a phone, which the server lets only the owner ask for.
  const mayCall = useWriteAccess(session, "leads:dispatch", say("place calls"));
  if (!trial?.on_trial) return null;
  return (
    <TrialCallCard
      trial={trial}
      creditsHref={canAddCredit ? href(`/c/${slug}/billing?tab=credits`) : null}
      agentsHref={href(`/c/${slug}/agents`)}
      newAgentHref={href(`/c/${slug}/agents/first`)}
      refusal={mayCall.unknown ? null : mayCall.reason}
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

/** One of the two white grounds on the card's light. */
const PANE = "@container min-w-0 rounded-[0.9375rem] bg-surface px-4 py-4 sm:px-6 sm:py-5";

/** More free minutes than this and a mark for each is too thin to see. */
const MARKS_MAX = 30;

/**
 * When the trial ends. Its last 24 hours are "today" or "tomorrow", as the strip over the page says:
 * the server counts days upwards, so "in 1 day" would stand there with an hour left.
 */
function endsWhen(trial: TrialPanel): string {
  if (trial.days_remaining === 1 && trial.ends_at) {
    return istDateStamp(new Date(trial.ends_at)) === istDateStamp(new Date(serverNow())) ? say("today") : say("tomorrow");
  }
  return TRIAL.endsIn(trial.days_remaining);
}

/** What is left of the trial, and the way out of it. */
function TrialLeft({ trial, creditsHref }: { trial: TrialPanel; creditsHref: string | null }) {
  const free = trial.free_minutes ?? null;
  // Null once it has ended, by its days or its minutes; `ends_at` may still be ahead then.
  const running = trial.days_remaining != null;
  const left = free === null || !running ? 0 : Math.max(0, Math.min(free, trial.minutes_left ?? free));
  // As in the bar at the top of the page: the last tenth is amber.
  const low = free !== null && left <= free / 10;
  const colour = low ? "bg-chart-warn" : "bg-(--place)";
  return (
    <div className={`${PANE} flex flex-col`}>
      {free === null ? (
        <h3 className="text-heading text-ink">{say("No minute limit")}</h3>
      ) : (
        <>
          <div className="flex items-end gap-3">
            <p aria-hidden className={`text-[2.875rem] leading-none font-semibold tracking-tight tabular-nums ${low ? "text-warn" : "text-(--place)"}`}>
              {formatCount(left)}
            </p>
            <div className="min-w-0">
              <h3 className="text-heading text-ink">
                <span className="sr-only">{formatCount(left)}</span> {TRIAL.freeLeft(left)}
              </h3>
              <p className="text-meta text-ink-muted">{TRIAL.ofFree(formatCount(free))}</p>
            </div>
          </div>
          {free > 0 ? (
            <div
              role="meter"
              aria-label={say("Free minutes")}
              aria-valuemin={0}
              aria-valuemax={free}
              aria-valuenow={left}
              aria-valuetext={TRIAL.minutesLeft(formatCount(left), formatCount(free))}
              className={`mt-4 flex h-3 overflow-hidden ${free <= MARKS_MAX ? "gap-[3px]" : "rounded-full bg-ink/[0.08]"}`}
            >
              {free <= MARKS_MAX ? (
                Array.from({ length: free }, (_, at) => (
                  <span key={at} className={`min-w-0 flex-1 rounded-[0.1875rem] forced-color-adjust-none ${at < left ? colour : "bg-ink/[0.08]"}`} />
                ))
              ) : (
                <span className={`rounded-full forced-color-adjust-none ${colour}`} style={{ width: `${(left / free) * 100}%` }} />
              )}
            </div>
          ) : null}
          {free > 0 && !running && trial.minutes_used >= free ? (
            <p className="mt-2 text-meta text-ink-muted">{creditsHref ? TRIAL.minutesUsedUp : say("Your free minutes are used up.")}</p>
          ) : null}
        </>
      )}
      <dl className="mt-4 grid grid-cols-2 gap-4">
        <div title={running && trial.ends_at ? say("Ends {endsAt} IST", { endsAt: formatIST(trial.ends_at) }) : undefined}>
          <dt className="text-meta text-ink-muted">{TRIAL.ends}</dt>
          <dd className="text-body font-semibold text-ink tabular-nums">{endsWhen(trial)}</dd>
        </div>
        <div>
          <dt className="text-meta text-ink-muted">{say("Test calls today")}</dt>
          <dd className="text-body font-semibold text-ink tabular-nums">{TRIAL.callsUsed(trial.calls_today, trial.daily_cap)}</dd>
        </div>
      </dl>
      <div className="mt-auto flex flex-wrap items-center justify-between gap-x-3 gap-y-2 pt-5">
        <p className="flex items-center gap-1 text-body font-semibold text-ink">
          {TRIAL.goLive}
          <InfoTip label={TRIAL.goLive} afterWords>
            {say("Ends the trial. Opens verification, your number, incoming calls and campaigns.")}
          </InfoTip>
        </p>
        {creditsHref ? (
          <Link href={creditsHref} className={SECONDARY_BUTTON_SM}>
            {TRIAL.goLiveAction}
          </Link>
        ) : (
          <p className="text-meta text-ink-muted">{HOME.creditOwner}</p>
        )}
      </div>
    </div>
  );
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
  refusal = null,
}: {
  trial: TrialPanel;
  /** Null for someone who may not add credit. */
  creditsHref: string | null;
  agentsHref: string;
  newAgentHref: string;
  /** Why this person may not place a test call, said in place of the form. */
  refusal?: string | null;
}) {
  const { session, href } = useClientRealm();
  const agents = useAgents(session);
  const place = usePlaceTrialCall(session);
  // Found again after a change to the agent: an owner tests, edits and tests again, from the same phone.
  const [agentId, setAgentId] = useKeptState(`trial-call:${session.orgSlug}:agent`, "");
  const [number, setNumber] = useKeptState(`trial-call:${session.orgSlug}:number`, "");
  const { mine: numberIsMine, ticked, setMine: setNumberIsMine, prove, wait: ownWait } = useOwnNumberTick(number);
  const offerPaperwork = usePaperwork();
  const agentBox = useId();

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
    // On the light of the trial's own place in the top bar, as Billing and Appointments wear theirs.
    <section
      aria-label={TRIAL.title}
      data-place="evening"
      style={lightGround("evening")}
      className="@container rounded-[1.375rem] p-2 sm:p-3 print:p-0"
    >
      <div className="grid grid-cols-1 gap-2 sm:gap-3 @4xl:grid-cols-[minmax(0,1fr)_19rem]">
        <div className={`${PANE} space-y-4`}>
          <div>
            <h2 className="text-heading text-ink">{TRIAL.title}</h2>
            {/* An ended trial makes no test calls, and the line below says so. */}
            {trial.days_remaining == null ? null : (
              <p className="text-meta text-ink-muted">{TRIAL.rules(minutesText(trial.max_call_seconds))}</p>
            )}
          </div>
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
              {sayGiven(trial.blocked_reason)}
            </p>
          )}

          {noLine ? (
            <TypeInstead reason={sayGiven(trial.blocked_reason ?? "")} agentId={chosen} />
          ) : refusal ? (
            <RestrictionNote reason={refusal} />
          ) : (
          <form
            className="grid grid-cols-1 gap-x-7 gap-y-4 @xl:grid-cols-2"
            noValidate
            onSubmit={(event) => {
              event.preventDefault();
              if (ready && callStatus !== "pending") call().catch(() => undefined);
            }}
          >
            <div className="min-w-0">
              <div className="flex h-5 items-center justify-between gap-3">
                <label htmlFor={agentBox} className={FIELD_LABEL}>
                  {TRIAL.agent}
                </label>
                {dialers !== undefined && dialers.length > 0 ? (
                  <Link href={agentsHref} className={`${TEXT_ACTION_SM} -mr-2`}>
                    {TRIAL.editAgents}
                  </Link>
                ) : null}
              </div>
              {agents.error && !agents.data ? (
                <span className="mt-1 flex items-center gap-3 text-sm text-ink-muted">
                  {TRIAL.agentsFailed}
                  <button type="button" onClick={() => void agents.refetch()} className={SECONDARY_BUTTON_SM}>
                    {HOME.tryAgain}
                  </button>
                </span>
              ) : dialers !== undefined && dialers.length === 0 ? (
                <span className="mt-1 flex flex-wrap items-center gap-3 text-sm text-ink-muted">
                  {TRIAL.noAgents}
                  <Link href={newAgentHref} className={SECONDARY_BUTTON_SM}>
                    {TRIAL.buildFirst}
                  </Link>
                </span>
              ) : (
                <span className="relative mt-1 block">
                  <AgentMark
                    id={chosen || null}
                    name={chosenAgent?.name}
                    size="md"
                    className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2"
                  />
                <select
                  id={agentBox}
                  value={chosen}
                  onChange={(event) => {
                    setAgentId(event.target.value);
                    place.reset();
                    prepare.reset();
                  }}
                  className={`${FIELD_INLINE} w-full pl-10.5! text-ellipsis`}
                >
                  {dialers?.map((agent) => (
                    <option key={agent.id} value={agent.id}>
                      {canTestCall(agent) ? agent.name : say("{name} (gets ready when you call)", { name: agent.name })}
                    </option>
                  ))}
                </select>
                </span>
              )}
            </div>
            <label className="block min-w-0">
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
                className={`${FIELD_INLINE} mt-1 w-full tabular-nums max-sm:placeholder:text-[0.8125rem]`}
              />
            </label>
            <div className="min-w-0">
              <OwnNumberTick
                mine={ticked}
                prove={prove}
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
                      mine: ticked,
                    }) ?? (prove && ownWait);
                return (
                  // After the tick, as in every other test-call form, with what it waits for beside it.
                  <div className="flex min-w-0 flex-wrap items-center gap-x-3 gap-y-1 max-sm:[&_button]:w-full @xl:flex-row-reverse @xl:justify-start">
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
              {sayGiven(place.data.blocked_reason) ?? TRIAL.blocked}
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
          <Why label={TRIAL.howItWorks}>
            <p>{say("Pick an agent, type an Indian number. It rings from a shared number.")}</p>
            {trial.days_remaining != null && trial.ends_at ? <p>{say("Your trial ends {endsAt} IST.", { endsAt: formatIST(trial.ends_at) })}</p> : null}
            <p>
              {say("It rings at any hour, because the number is your own. The do-not-call list still applies. The agent always says it is an AI when asked.")}
            </p>
          </Why>
        </div>
        <TrialLeft trial={trial} creditsHref={creditsHref} />
      </div>
    </section>
  );
}
