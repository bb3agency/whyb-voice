"use client";

import Link from "next/link";
import { useQueryClient } from "@tanstack/react-query";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { ArrowRight, PencilLine, PhoneCall, RotateCcw } from "lucide-react";

import { retryCanCure } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { PRIMARY_BUTTON, SECONDARY_BUTTON } from "@/components/ui";
import type { Agent } from "@/lib/api/agents";
import { ApiProblem, type CallSummary } from "@/lib/api/client";
import { TEST_CALLS_PAUSED, isPhoneServiceDown } from "@/lib/api/phoneServiceCodes";
import { useClientRealm } from "@/lib/api/session";
import { NO_TEST_LINE_RULE } from "@/lib/api/trialCalls";
import type { FirstWork } from "@/lib/firstAgent";
import { lookup } from "@/lib/lookup";
import { useBusinessSuggestions } from "@/lib/useVerticalExamples";

import { CallStage, limitIcon, type CallPhase } from "./LiveStage";
import { MeetSheet } from "./MeetSheet";
import { NoTestLine } from "./NoTestLine";
import { HowTheCallGoes } from "./SaysAndTry";
import type { TypedTalk } from "./TypeToIt";

/** A refusal that is a limit of the trial, not a fault: it gets the limit's own frame. */
export function isLimitRule(rule: string | null | undefined): boolean {
  return Boolean(rule && /daily_cap|minutes_used|trial_ended/.test(rule));
}

const WATCH_MS = 3000;
/** How long "Call ended" holds before the next step, so the end is seen, not skipped. */
const ENDED_HOLD_MS = 1600;

/** A call that ended without a conversation, in the owner's words. */
const NOT_CONNECTED: Record<string, string> = {
  no_answer: "You didn't pick up, so it couldn't talk to you.",
  busy: "Your line was busy.",
  failed: "The call didn't connect. Check your phone has signal.",
  voicemail: "It reached your voicemail.",
};

/** The phase the stage shows, from what has happened since the press. */
export function callPhaseOf({
  preparing,
  placing,
  placedStatus,
  callStatus,
  refused,
  failed,
  limit,
}: {
  preparing: boolean;
  placing: boolean;
  placedStatus: "queued" | "blocked" | null;
  callStatus: string | null;
  refused: boolean;
  failed: boolean;
  limit: boolean;
}): CallPhase {
  if (failed) return "error";
  if (refused || placedStatus === "blocked") return limit ? "limit" : "missed";
  if (preparing) return "preparing";
  if (placing || placedStatus === null) return "dialling";
  switch (callStatus) {
    case null:
    case "queued":
      return "dialling";
    case "ringing":
      return "ringing";
    case "in_progress":
      return "talking";
    case "completed":
      return "ended";
    default:
      return "missed";
  }
}

/**
 * The call from the press on. Its row is read every few seconds while it is live, because the
 * change stream slows to a safety poll when healthy and the owner is watching this one call.
 */
export function CallInProgress({
  title,
  intro,
  agent,
  calls,
  since,
  skip,
  preparing,
  placing,
  placed,
  refused,
  refusedRule,
  failure,
  onRetry,
  onRetryFailure,
  onStartOver,
  onEnded,
  onSkip,
  creditHref,
  changeHref,
  voiceHref,
  work,
  talk,
}: {
  /** The step's own heading, and what the call will be like. */
  title: string;
  intro: string;
  agent: Agent;
  calls: readonly CallSummary[] | undefined;
  since: number;
  skip: string | null;
  preparing: boolean;
  placing: boolean;
  placed: {
    status: "queued" | "blocked";
    call_id?: string | null;
    blocked_reason?: string | null;
    blocked_rule?: string | null;
  } | null;
  refused: string | null;
  refusedRule: string | null;
  failure: Error | null;
  onRetry: (skip: string | null) => void;
  onRetryFailure: () => void;
  onStartOver: () => void;
  onEnded: (call: CallSummary) => void;
  /** On without a call, when the press finds there is no line to ring from. */
  onSkip: () => void;
  creditHref: string;
  /** The work's own page, where what it says is changed. */
  changeHref: string;
  voiceHref: string;
  work: FirstWork;
  /** What was typed to it before the call, for when there turns out to be no line. */
  talk: TypedTalk;
}) {
  const { session } = useClientRealm();
  const queries = useQueryClient();
  // By the id the server gave the call it placed. `started_at` stays null until a call
  // connects, so matching on it alone left a ringing or unanswered call on "dialling".
  const call =
    placed?.status === "queued"
      ? calls?.find((row) =>
          placed.call_id
            ? row.id === placed.call_id
            : row.id !== skip && Date.parse(row.created_at ?? row.started_at ?? "") >= since - 60_000,
        )
      : undefined;
  // Some trial limits are checked only as the call is placed (the trial's Studio minutes, the
  // day's cap under the shared line's lock), so they arrive as a refusal rather than a
  // `blocked` answer. They are still limits: shown with the limit's own way forward, never as
  // an error whose "Try again" asks the same refusal again.
  const failedProblem = failure instanceof ApiProblem ? failure : null;
  const limitFailure = failedProblem !== null && isLimitRule(failedProblem.code);
  const rule = placed?.blocked_rule ?? refusedRule ?? (limitFailure ? failedProblem.code : null);
  const noTestLine = rule === NO_TEST_LINE_RULE;
  const limit = refused !== null || noTestLine || isLimitRule(rule);
  const phase = callPhaseOf({
    preparing,
    placing,
    placedStatus: placed?.status ?? null,
    callStatus: call?.status ?? null,
    refused: refused !== null || limitFailure,
    failed: failure !== null && !limitFailure,
    limit,
  });
  const failedWords = isPhoneServiceDown(failedProblem)
    ? TEST_CALLS_PAUSED
    : failedProblem
      ? [failedProblem.message, failedProblem.remediation].filter(Boolean).join(" ")
      : null;
  const live = phase === "dialling" || phase === "ringing" || phase === "talking";
  const [answeredAt, setAnsweredAt] = useState<number | null>(null);
  const [now, setNow] = useState(() => Date.now());
  const handedOn = useRef(false);

  useEffect(() => {
    if (!live || placed?.status !== "queued") return undefined;
    const timer = window.setInterval(
      () =>
        void queries.invalidateQueries({
          queryKey: ["calls", session.orgSlug],
        }),
      WATCH_MS,
    );
    return () => window.clearInterval(timer);
  }, [live, placed?.status, queries, session.orgSlug]);

  useEffect(() => {
    if (phase !== "talking") return undefined;
    if (answeredAt === null) setAnsweredAt(Date.now());
    const tick = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(tick);
  }, [phase, answeredAt]);

  const ended = phase === "ended" && call ? call : null;
  useEffect(() => {
    if (!ended || handedOn.current) return undefined;
    const timer = window.setTimeout(() => {
      handedOn.current = true;
      onEnded(ended);
    }, ENDED_HOLD_MS);
    return () => window.clearTimeout(timer);
  }, [ended, onEnded]);

  const talked =
    phase === "ended"
      ? (call?.duration_s ?? 0)
      : answeredAt === null
        ? 0
        : Math.max(0, Math.floor((now - answeredAt) / 1000));

  // No promise of a call beside the reason there is none, and Back to the number once it has
  // stopped, so a wrong one can be put right.
  const stopped = phase === "limit" || phase === "missed" || phase === "error";
  const onScreen = (stage: ReactNode, below: ReactNode = null) => (
    <MeetSheet
      title={title}
      hint={stopped ? undefined : intro}
      onBack={stopped ? onStartOver : undefined}
      sideLabel="Your test call"
      side={
        <>
          {stage}
          {below}
          {stopped || phase === "ended" ? null : <AskIt />}
        </>
      }
    >
      <HowTheCallGoes work={work} lang={agent.language_primary} changeable={stopped} />
    </MeetSheet>
  );
  const wrongNumber = (
    <p className="flex justify-center">
      <button type="button" className={TEXT_ACTION} onClick={onStartOver}>
        Wrong number? Change it
      </button>
    </p>
  );

  switch (phase) {
    case "preparing":
      return onScreen(
        <CallStage
          phase={phase}
          agentId={agent.id}
          name={agent.name}
          title={`Getting ${agent.name} ready`}
          detail="A few seconds, then it dials."
        />,
      );
    case "dialling":
      return onScreen(
        <CallStage
          phase={phase}
          agentId={agent.id}
          name={agent.name}
          detail="Keep your phone close. It rings in a moment."
        />,
        wrongNumber,
      );
    case "ringing":
      return onScreen(
        <CallStage
          phase={phase}
          agentId={agent.id}
          name={agent.name}
          title="Your phone is ringing"
          detail="Pick up and talk to it like a caller would."
        />,
        wrongNumber,
      );
    case "talking":
      return onScreen(
        <CallStage
          phase={phase}
          agentId={agent.id}
          name={agent.name}
          title={`You're talking to ${agent.name}`}
          seconds={talked}
        />,
      );
    case "ended":
      return onScreen(
        <CallStage
          phase={phase}
          agentId={agent.id}
          name={agent.name}
          seconds={talked}
          detail="Reading the call now."
          actions={
            ended ? (
              <button
                type="button"
                className={PRIMARY_BUTTON}
                onClick={() => {
                  handedOn.current = true;
                  onEnded(ended);
                }}
              >
                See what it caught
                <ArrowRight aria-hidden className="h-4 w-4" />
              </button>
            ) : null
          }
        />,
      );
    case "limit":
      if (noTestLine)
        return (
          <NoTestLine
            agent={agent}
            work={work}
            talk={talk}
            detail={refused ?? placed?.blocked_reason}
            onBack={onStartOver}
            onSkip={onSkip}
          />
        );
      return onScreen(
        <LimitStage
          agent={agent}
          rule={rule}
          detail={
            refused ??
            placed?.blocked_reason ??
            (limitFailure ? failedWords : null) ??
            "Your trial's test calls are used up for now."
          }
          creditHref={creditHref}
          voiceHref={voiceHref}
          changeHref={changeHref}
        />,
      );
    case "error":
      return onScreen(
        <CallStage
          phase={phase}
          agentId={agent.id}
          name={agent.name}
          detail={failedWords ?? "Check your connection, then try again."}
          actions={
            <>
              {retryCanCure(failure) ? (
                <button type="button" className={PRIMARY_BUTTON} onClick={onRetryFailure}>
                  <RotateCcw aria-hidden className="h-4 w-4" />
                  Try again
                </button>
              ) : null}
              <button type="button" className={SECONDARY_BUTTON} onClick={onStartOver}>
                Use another number
              </button>
            </>
          }
        />,
      );
    default:
      return onScreen(
        <CallStage
          phase="missed"
          agentId={agent.id}
          name={agent.name}
          detail={
            placed?.status === "blocked"
              ? (placed.blocked_reason ?? "This test call was not allowed.")
              : (lookup(NOT_CONNECTED, call?.status ?? "") ?? "The call didn't connect.")
          }
          actions={
            <>
              {placed?.status === "queued" ? (
                <button type="button" className={PRIMARY_BUTTON} onClick={() => onRetry(call?.id ?? null)}>
                  <PhoneCall aria-hidden className="h-4 w-4" />
                  Call me again
                </button>
              ) : null}
              <button type="button" className={SECONDARY_BUTTON} onClick={onStartOver}>
                Use another number
              </button>
            </>
          }
        />,
      );
  }
}

/** How many of the questions callers ask are held out to the owner while the phone rings. */
const ASK_SHOWN = 3;

/**
 * What to say to it, for an owner about to pick up with nothing in mind: the questions callers of
 * this business ask, from the account's own examples. Nothing at all before those exist.
 */
function AskIt() {
  const questions = useBusinessSuggestions().exampleQuestions.slice(0, ASK_SHOWN);
  if (questions.length === 0) return null;
  return (
    <section aria-labelledby="ask-it" className="mt-6 border-t border-brand/20 pt-5 text-center">
      <h3 id="ask-it" className="text-heading text-ink">
        You could ask
      </h3>
      <ul className="mt-2 space-y-1.5">
        {questions.map((question) => (
          <li key={question} className="break-words text-body text-ink">
            “{question}”
          </li>
        ))}
      </ul>
    </section>
  );
}

/** A limit of the trial, with that limit's own ways on. */
export function LimitStage({
  agent,
  rule,
  detail,
  creditHref,
  voiceHref,
  changeHref,
}: {
  agent: Agent;
  rule: string | null;
  detail: string;
  creditHref: string;
  voiceHref: string;
  changeHref: string;
}) {
  const minutes = /minutes_used|trial_ended/.test(rule ?? "");
  const studio = rule === "trial_studio_minutes_used";
  return (
    <CallStage
      phase="limit"
      agentId={agent.id}
      name={agent.name}
      icon={limitIcon(rule)}
      detail={detail}
      actions={
        <>
          {studio ? (
            <Link href={voiceHref} className={PRIMARY_BUTTON}>
              Choose a Clear voice
            </Link>
          ) : null}
          {minutes ? (
            <Link href={creditHref} className={studio ? SECONDARY_BUTTON : PRIMARY_BUTTON}>
              Add credit
            </Link>
          ) : null}
          <Link href={changeHref} className={SECONDARY_BUTTON}>
            <PencilLine aria-hidden className="h-4 w-4" />
            Change what it says
          </Link>
        </>
      }
    />
  );
}
