"use client";

import Link from "next/link";
import { useId, useState } from "react";
import { Bot, PhoneCall, Sprout, Target } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { useOwnNumberTick } from "@/components/ownNumberTick";
import { useTestCallsPaused } from "@/components/phoneService";
import {
  Disclosure,
  FIELD_GROUP,
  FIELD_GROUP_AFFIX,
  FIELD_GROUP_INPUT,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  Skeleton,
} from "@/components/ui";
import { isAcceptanceStale, needsAction, useAcceptAgreement, useAgreementsReadiness } from "@/lib/api/agreements";
import type { Agent } from "@/lib/api/agents";
import { useCampaignTestCall } from "@/lib/api/campaignWorkspace";
import type { CallSummary } from "@/lib/api/client";
import type { FirstRunJob } from "@/lib/api/firstRun";
import { useMe } from "@/lib/api/hooks";
import { useLineTestCall } from "@/lib/api/inboundLines";
import { TEST_CALLS_PAUSED } from "@/lib/api/phoneServiceCodes";
import { useClientRealm } from "@/lib/api/session";
import { NO_TEST_LINE_RULE, useTrialPanel } from "@/lib/api/trialCalls";
import { useAcceptPledge, useOutboundPledge } from "@/lib/api/verifyBusiness";
import { callIntroFor, trialMinutesLine, workHref, type FirstWork } from "@/lib/firstAgent";

import { AgentSays } from "./AgentSays";
import { AGREEMENTS_TICK, AgreementsTick } from "./AgreementsTick";
import { CallInProgress, LimitStage } from "./CallInProgress";
import { MeetSheet, useTwoHalves } from "./MeetSheet";
import { NoTestLine } from "./NoTestLine";
import { HowTheCallGoes } from "./SaysAndTry";
import { StepScreen, TICK_LIST, TickRow } from "./shell";
import { TypeToIt, useTypedTalk } from "./TypeToIt";
import { FIRST } from "../../_ui/copy";

export { callPhaseOf, isLimitRule } from "./CallInProgress";

/** The three things a new owner should know before they hear their agent (D-855). */
export const HONEST_WORDS = [
  { icon: Bot, line: "It is an AI, and says so when asked." },
  {
    icon: Target,
    line: "It only knows what you told it.",
  },
  {
    icon: Sprout,
    line: "This is version one. You improve it next.",
  },
] as const;

/** Said while Pip writes a work that already has a script again (after a language change). */
export const WORK_REWRITING = "Pip is writing it again. The new words show here in a moment.";

/**
 * STEP 4, HEAR IT (D-855, Phase 3b): one screen before the call, then the call itself on the
 * stage.
 *
 * Before the call: the agent says its first words and can be typed to (no call needed), and
 * beside it the number and only the ticks still outstanding: the agreements not yet accepted as
 * one tick whose documents open in place (W1.5), the no-cold-calls pledge, and "this number
 * is mine", each of those two its own. Then the number and the button. No code is sent to
 * the phone.
 *
 * The button accepts what was ticked (`POST /v1/legal/acceptances` per document, the pledge),
 * then rings the number through the first work's own engine agent: the draft line's test
 * call (`POST /v1/inbound-lines/{id}/test-call`, which readies the line as a test holder) or
 * the draft campaign's (`POST /v1/campaigns/{id}/test-call`). Every gate a test call keeps
 * (the daily cap, the trial's minutes and Studio minutes; calling hours only without the
 * own-number tick) is the one that answers, in its own words. From the press on, the stage
 * shows the call as the call: getting ready, dialling, ringing, talking with a clock, ended;
 * or why it did not connect, with a way to try again. There is no live transcript, so none
 * is pretended.
 */
export function HearItStep({
  agent,
  work,
  jobs,
  calls,
  readyMade = false,
  onBack,
  onEnded,
  onSkip,
}: {
  agent: Agent;
  work: FirstWork;
  jobs: readonly FirstRunJob[];
  calls: readonly CallSummary[] | undefined;
  /** Pip was not available, so the work starts from the ready-made script for its job. */
  readyMade?: boolean;
  onBack: () => void;
  onEnded: (call: CallSummary) => void;
  /** On without a call, where none can be placed. */
  onSkip: () => void;
}) {
  const { session } = useClientRealm();
  const panel = useTrialPanel(session);
  const me = useMe(session);
  const business = me.data?.organization?.name ?? "your business";

  if (panel.isPending || (panel.isError && !panel.data))
    return (
      <StepScreen title={`Hear ${agent.name} on your phone`} onBack={onBack}>
        {panel.isPending ? (
          <Skeleton rows={4} label="Checking your test calls" />
        ) : (
          <ProblemNotice
            what="Your test calls did not load."
            error={panel.error}
            onRetry={() => void panel.refetch()}
          />
        )}
      </StepScreen>
    );
  return (
    <CallYou agent={agent} work={work} jobs={jobs} calls={calls} business={business} readyMade={readyMade} onBack={onBack} onEnded={onEnded} onSkip={onSkip} />
  );
}

/**
 * The work's test call: the line's or the campaign's, the same answer either way. From the
 * press on, the call stage IS its feedback (preparing, dialling, ringing, or the refusal in its
 * own words with a way to try again), so a failure is shown there, not toasted, and nothing
 * offers Undo: a call placed cannot be.
 */
function useWorkTestCall(work: FirstWork) {
  const { session } = useClientRealm();
  const line = useLineTestCall(session, work.kind === "line" ? work.id : "");
  const campaign = useCampaignTestCall(session, work.kind === "campaign" ? work.id : "");
  useActionFeedback(line, { errorDisplay: "inline" });
  useActionFeedback(campaign, { errorDisplay: "inline" });
  return work.kind === "line" ? line : campaign;
}

function CallYou({
  agent,
  work,
  jobs,
  calls,
  business,
  readyMade,
  onBack,
  onEnded,
  onSkip,
}: {
  agent: Agent;
  work: FirstWork;
  jobs: readonly FirstRunJob[];
  calls: readonly CallSummary[] | undefined;
  business: string;
  readyMade: boolean;
  onBack: () => void;
  onEnded: (call: CallSummary) => void;
  onSkip: () => void;
}) {
  const { session, href } = useClientRealm();
  const panel = useTrialPanel(session);
  const readiness = useAgreementsReadiness(session);
  const pledge = useOutboundPledge(session);
  const acceptAgreement = useAcceptAgreement(session);
  const acceptPledge = useAcceptPledge(session);
  const place = useWorkTestCall(work);
  const talk = useTypedTalk(work);
  const twoHalves = useTwoHalves();
  // On a phone the number to ring comes before anything to type, so typing waits behind one tap.
  const [typing, setTyping] = useState(false);
  // The call stage below is these actions' feedback too (`useWorkTestCall`): each failure is
  // shown there, not toasted.
  useActionFeedback(acceptAgreement, { errorDisplay: "inline" });
  useActionFeedback(acceptPledge, { errorDisplay: "inline" });
  const numberId = useId();
  const [number, setNumber] = useState("");
  const [ticked, setTicked] = useState<Set<string>>(() => new Set());
  // "This number is my own" starts ticked for a number this account already said was its
  // own, as on every other test-call screen; changing the number drops the choice.
  const own = useOwnNumberTick(number);
  // The press of "Call me now": from then on the stage, not the form, is the screen.
  // `dialled`: the ring was asked for (before it, the agreements and the draft are being
  // made ready). `skip`: the call this attempt replaces, so "Call me again" never shows the
  // missed call's row as the new one.
  const [attempt, setAttempt] = useState<{
    at: number;
    refused: string | null;
    /** The rule behind `refused`, so that refusal gets its own way on. */
    refusedRule?: string | null;
    dialled: boolean;
    skip: string | null;
  } | null>(null);
  // Counts the presses, so focus goes to the heading again on each one and not in between.
  const [press, setPress] = useState(0);
  const trial = panel.data;

  const tick = (key: string, on: boolean) =>
    setTicked((current) => {
      const next = new Set(current);
      if (on) next.add(key);
      else next.delete(key);
      return next;
    });

  const viewing = Boolean(session.impersonateOrg);
  const docs = (readiness.data?.documents ?? []).filter(needsAction);
  const pledgeOutstanding = pledge.data !== undefined && !pledge.data.is_current;
  const canAccept = readiness.data?.can_accept === true && !viewing;
  // The agreements are one tick (W1.5); each is still accepted on its own at the press, one
  // ledger row per document and version. The pledge and "this number is mine" stay their own.
  const outstanding = [...(docs.length > 0 ? [AGREEMENTS_TICK] : []), ...(pledgeOutstanding ? ["pledge"] : [])];
  const allTicked = own.mine && outstanding.every((key) => ticked.has(key));
  const busy = acceptAgreement.isPending || acceptPledge.isPending || place.isPending;
  const loading = readiness.isPending || pledge.isPending;
  const voice = href(`/c/${session.orgSlug}/agents/${agent.id}?section=voice`);
  const { paused } = useTestCallsPaused(place.error);
  const waitingFor = busy
    ? null
    : paused
      ? TEST_CALLS_PAUSED
      : loading
      ? "Checking what is left to agree."
      : docs.length > 0 && !canAccept
        ? viewing
          ? FIRST.viewOnly
          : "Only the account's owner can accept its agreements."
        : !agent.engine_voice_id
          ? (
              <>
                {agent.name} needs a voice before it can ring you.{" "}
                <Link href={voice} className="font-emphasis text-brand-strong underline underline-offset-2">
                  Choose one
                </Link>
              </>
            )
        : number.trim().length < 8
          ? "Enter your mobile number."
          : !allTicked
            ? "Tick each box above."
            : null;
  const failure = acceptAgreement.error ?? acceptPledge.error ?? place.error;
  // The agreements or the pledge were republished while this screen was open: both are read
  // again and every tick is asked for again, on the form, since there is nothing to retry.
  const [changed, setChanged] = useState(false);
  const readAgain = () => {
    acceptAgreement.reset();
    acceptPledge.reset();
    void readiness.refetch();
    void pledge.refetch();
    setTicked(new Set());
    setChanged(true);
    setAttempt(null);
  };

  const dial = (skip: string | null = null) => {
    setAttempt({ at: Date.now(), refused: null, dialled: true, skip });
    place.mutate({
      number: number.trim(),
      numberIsMine: true,
    });
  };

  const ring = async () => {
    setChanged(false);
    setPress((count) => count + 1);
    setAttempt({ at: Date.now(), refused: null, dialled: false, skip: null });
    const statement = readiness.data?.acceptance_statement_version;
    for (const doc of docs) {
      if (!statement) break;
      await acceptAgreement.mutateAsync({
        slug: doc.slug,
        version: doc.version,
        statementVersion: statement,
      });
    }
    if (pledgeOutstanding && pledge.data) {
      await acceptPledge.mutateAsync({
        version: pledge.data.version,
        text_sha256: pledge.data.text_sha256,
      });
    }
    const fresh = await panel.refetch();
    if (fresh.data?.can_call === false && fresh.data.blocked_reason) {
      setAttempt({
        at: Date.now(),
        refused: fresh.data.blocked_reason,
        refusedRule: fresh.data.blocked_rule ?? null,
        dialled: false,
        skip: null,
      });
      return;
    }
    dial();
  };

  const dialAgain = (skip: string | null = null) => {
    setPress((count) => count + 1);
    dial(skip);
  };

  const startOver = () => {
    place.reset();
    acceptAgreement.reset();
    acceptPledge.reset();
    setAttempt(null);
  };

  const intro = callIntroFor(jobs, business);

  const credit = href(`/c/${session.orgSlug}/billing?tab=credits`);
  const change = href(workHref(session.orgSlug, work));

  if (attempt !== null) {
    return (
        <CallInProgress
          key={press}
          title={`Hear ${agent.name} on your phone`}
          intro={intro}
          agent={agent}
          calls={calls}
          since={attempt.at}
          skip={attempt.skip}
          preparing={!attempt.dialled}
          placing={place.isPending}
          placed={place.data ?? null}
          refused={attempt.refused}
          refusedRule={attempt.refusedRule ?? null}
          failure={failure}
          onRetry={dialAgain}
          onStartOver={startOver}
          // A refused ring is asked again as it was; a failure before it starts the form over,
          // since the agreements or the draft may not have gone through.
          onRetryFailure={
            place.error
              ? () => {
                  place.reset();
                  dialAgain();
                }
              : startOver
          }
          onEnded={onEnded}
          onSkip={onSkip}
          creditHref={credit}
          changeHref={change}
          voiceHref={voice}
          work={work}
          talk={talk}
        />
    );
  }

  // A paying account whose test would ring from the unset shared number is refused at the press
  // too, so the missing line is said up front on either kind of account.
  const noTestLine = trial?.can_call === false && trial.blocked_rule === NO_TEST_LINE_RULE;
  const blocked =
    (trial?.on_trial || noTestLine) && !trial?.can_call && trial?.blocked_reason ? trial.blocked_reason : null;

  if (blocked && noTestLine)
    return <NoTestLine agent={agent} work={work} talk={talk} detail={blocked} onBack={onBack} onSkip={onSkip} />;
  // Nothing to fill in or tick for a call that cannot be made: the reason and its way on, alone.
  if (blocked)
    return (
      <MeetSheet
        title={`Hear ${agent.name} on your phone`}
        onBack={onBack}
        sideLabel="Your test call"
        side={
          <LimitStage
            agent={agent}
            rule={trial?.blocked_rule ?? null}
            detail={blocked}
            creditHref={credit}
            voiceHref={voice}
            changeHref={change}
          />
        }
      >
        <HowTheCallGoes work={work} lang={agent.language_primary} />
      </MeetSheet>
    );

  return (
    <MeetSheet
      title={`Hear ${agent.name} on your phone`}
      hint={intro}
      onBack={onBack}
      primary={
        <>
          <PhoneCall aria-hidden className="h-4 w-4" />
          Call me now
        </>
      }
      pending={busy}
      pendingLabel="Calling…"
      waitingFor={waitingFor}
      onSubmit={() =>
        void ring().catch((error: unknown) => {
          if (isAcceptanceStale(error)) readAgain();
        })
      }
      sideLabel={`${agent.name}, before the call`}
      side={
        <div className="space-y-5">
          <AgentSays agent={agent} work={work} sayWhyNot />
          {work.ready && work.writing ? (
            <p role="status" className="text-meta text-ink-muted">
              {WORK_REWRITING}
            </p>
          ) : null}
          {readyMade ? <p className="text-meta text-ink-muted">{FIRST.workReadyMade}</p> : null}
          {twoHalves || typing ? (
            <TypeToIt agent={agent} talk={talk} />
          ) : (
            <button type="button" className={TEXT_ACTION} onClick={() => setTyping(true)}>
              Type to it first
            </button>
          )}
          <HowTheCallGoes work={work} lang={agent.language_primary} folded />
        </div>
      }
    >
      {viewing ? (
        <RestrictionNote reason={FIRST.viewOnly} />
      ) : readiness.data && !readiness.data.can_accept && docs.length > 0 ? (
        <RestrictionNote
          reason={readiness.data.can_accept_reason ?? "Only the account's owner can accept its agreements."}
        />
      ) : null}

      <div>
        <label htmlFor={numberId} className="text-heading text-ink">
          Your mobile number
        </label>
        <div className={`${FIELD_GROUP} mt-2 sm:max-w-xs`}>
          <span aria-hidden className={FIELD_GROUP_AFFIX}>
            +91
          </span>
          <input
            id={numberId}
            type="tel"
            inputMode="tel"
            autoComplete="tel-national"
            enterKeyHint="go"
            maxLength={20}
            value={number}
            placeholder="98765 43210"
            onChange={(event) => setNumber(event.target.value)}
            className={`${FIELD_GROUP_INPUT} pl-16 font-mono text-[16px]`}
          />
        </div>
        {trial?.on_trial ? <p className="mt-2 text-meta text-ink-muted">{trialMinutesLine(trial)}</p> : null}
      </div>

      {loading ? (
        <Skeleton rows={2} label="Checking what is left to agree" />
      ) : (
        <fieldset>
          <legend className="text-heading text-ink">Before it rings</legend>
          {changed ? (
            <div className="mt-2">
              <NoticeBox tone="stop" title="This changed">
                <p role="alert">Read it and tick again.</p>
              </NoticeBox>
            </div>
          ) : null}
          {readiness.isError ? (
            <ProblemNotice
              what="Your agreements did not load."
              error={readiness.error}
              onRetry={() => void readiness.refetch()}
            />
          ) : null}
          {pledge.isError ? (
            <ProblemNotice
              what="The no-cold-calls pledge did not load."
              error={pledge.error}
              onRetry={() => void pledge.refetch()}
            />
          ) : null}
          <ul className={`mt-1 ${TICK_LIST}`}>
            {docs.length > 0 ? (
              <AgreementsTick
                docs={docs}
                checked={ticked.has(AGREEMENTS_TICK)}
                onChange={(on) => tick(AGREEMENTS_TICK, on)}
              />
            ) : null}
            {pledgeOutstanding && pledge.data ? (
              <TickRow
                name="pledge"
                checked={ticked.has("pledge")}
                onChange={(on) => tick("pledge", on)}
                label="I take the no-cold-calls pledge"
                hint="It only calls people who asked to hear from you."
              />
            ) : null}
            <TickRow
              name="mine"
              checked={own.mine}
              onChange={own.setMine}
              label="This number is my own"
              hint="Test calls only ring a phone you own."
            />
          </ul>
          {docs.length > 0 && readiness.data?.acceptance_statement ? (
            <p className="mt-2 text-meta text-ink-faint">{readiness.data.acceptance_statement}</p>
          ) : null}
          {pledgeOutstanding && pledge.data ? (
            <Disclosure variant="inline" headingLevel={3} title="Read the pledge" className="mt-1">
              <p className="whitespace-pre-line text-meta text-ink-muted">{pledge.data.pledge_text}</p>
            </Disclosure>
          ) : null}
        </fieldset>
      )}

      <ul className="space-y-1.5">
        {HONEST_WORDS.map(({ icon: Icon, line }) => (
          <li key={line} className="flex items-start gap-2.5 text-meta text-ink-muted">
            <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-brand-strong" />
            {line}
          </li>
        ))}
      </ul>
    </MeetSheet>
  );
}
