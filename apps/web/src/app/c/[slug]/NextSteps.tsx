"use client";

import Link from "next/link";
import type { UseQueryResult } from "@tanstack/react-query";
import {
  CalendarCheck,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  CircleAlert,
  LoaderCircle,
  MessageCircleQuestion,
  PhoneMissed,
  Store,
  Target,
  Wallet,
  Wrench,
  X,
  type LucideIcon,
} from "lucide-react";
import { useState, type ReactNode } from "react";

import { READINESS_BANDS, type GaugeBand } from "@/components/arc/gauge";
import { useActionFeedback } from "@/components/arc/feedback";
import { ActionRow, ActionRows } from "@/components/console/actionRow";
import { InfoTip } from "@/components/console/infoTip";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { useEnterClass } from "@/components/live/arrivals";
import {
  PRIMARY_BUTTON_SM,
  QUIET_ICON_BUTTON,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  type NoticeTone,
} from "@/components/ui";
import type { useAttention } from "@/lib/api/attention";
import {
  STEPS,
  setupHref,
  stepStates,
  useSetupAction,
  type BusinessProfile,
} from "@/lib/api/businessProfile";
import type { Dashboard, Session } from "@/lib/api/client";
import { goLiveOffered, type GoLive } from "@/lib/api/goLive";
import type { useKnowledgeGaps } from "@/lib/api/knowledgeGaps";
import type { AccountReadiness, ReadinessFix } from "@/lib/api/readiness";
import { QUESTION_PARAM, QUESTIONS_TAB } from "@/lib/api/teachQuestions";
import { activeTrial, walletState, type useWallet } from "@/lib/api/wallet";
import { useOwnWords } from "@/lib/api/ownWords";
import { useStageLabels } from "@/lib/api/leadStages";
import { goalReachedWords, stageLabel } from "@/lib/goalStage";
import { lookup } from "@/lib/lookup";
import type { Place } from "@/lib/places";
import { say, sayGiven } from "@/lib/words/say";

import { readinessBand } from "./agents/AgentReadiness";
import { HOME, READINESS_WHY } from "./_ui/copy";
import { HOME_ROW, HOME_ROW_LINK, HomeRows } from "./homeRows";

/**
 * Most urgent first: what has stopped, then getting the account working, then what needs a
 * look, then opportunities, then improvements. Each row opens with its kind in a coloured word,
 * so a glance down the list sorts it before any sentence is read.
 */
type Rank = "stopped" | "onboarding" | "look" | "opportunity" | "improve";
const RANK: Record<Rank, number> = { stopped: 0, onboarding: 1, look: 2, opportunity: 3, improve: 4 };

/** The most readiness fixes shown here; the rest are on each agent's own page. */
const MAX_FIXES = 2;

/** Something to set up: its colour says only that it waits. */
const TO_DO = { tone: "neutral", label: HOME.chipToDo } as const;

/** The meter's fill, the same colour per band as the ring on each agent's page. */
const BAND_FILL: Record<GaugeBand["tone"], string> = {
  danger: "bg-danger",
  warn: "bg-chart-warn",
  good: "bg-brand",
};
const BAND_INK: Record<GaugeBand["tone"], string> = {
  danger: "text-danger",
  warn: "text-warn",
  good: "text-brand-strong",
};

type Step = {
  key: string;
  rank: Rank;
  /** One coloured word for the kind of thing this is. None on a read that failed. */
  chip?: { tone: NoticeTone; label: string };
  text: ReactNode;
  /** One short line under the text. */
  detail?: ReactNode;
  /** The text says what is wrong but not what to do, so a line without a button says that too. */
  sayAction?: true;
  /** Where the step is done, realm-relative ("/leads"). Without it, or a `retry`, the row has no button. */
  to?: string;
  /**
   * The problem the step fixes, when two sources can report the same one under different
   * links (an unanswered caller question is a gap, a readiness fix and a setup reason).
   * Steps without one are told apart by where they lead.
   */
  problem?: string;
  /** Other problems this step also fixes, so no second step is listed for them. */
  covers?: readonly string[];
  label: string;
  /** A failed read's retry, in place of a link. */
  retry?: () => void;
  /** A quiet control after the action (hiding the setup step). */
  extra?: ReactNode;
};

/** Two steps that send the owner to the same place are one step: the page and tab they
 *  open, ignoring which question or filter is pre-selected. */
function destination(to: string): string {
  const [path, query = ""] = to.split("?");
  const section = new URLSearchParams(query).get("section");
  return section ? `${path}#${section}` : path;
}

/** What the owner does next about going live. While a step waits on us there is nothing for them to
 *  do in it, and a button that named the step sent them to a page saying so. */
function goLiveLabel(guide: GoLive): string {
  if (guide.current === "verify" && guide.verify === "in_review") return HOME.goLiveAction.move;
  if (guide.current === "number" && guide.number !== "choose") return HOME.goLiveNumber[guide.number] ?? HOME.goLiveAction.done;
  return HOME.goLiveAction[guide.current];
}

const GO_LIVE_ORDER: readonly GoLive["current"][] = ["verify", "number", "switch_on"];

/** Setup steps whose answers are the "what it knows" the readiness score counts (D-968). */
const KNOWLEDGE_STEPS: ReadonlySet<string> = new Set(["services", "faqs"]);

/** The business details no agent goes live without: one thing to do, whichever row says it. */
const GO_LIVE_DETAILS = "go-live-details";
const setupPage = destination(setupHref((path) => path));

/** A readiness fix's problem and button. The server's sentence says why; the button says
 *  what it opens, so no two rows share a "Fix" that tells the owner nothing. */
function fixShape(fix: ReadinessFix, agentId: string | undefined): { problem?: string; label: string } {
  const training = destination(fix.href).endsWith("#training");
  switch (fix.component) {
    case "missed":
      return { problem: "unanswered", label: HOME.readinessAction.missed };
    case "knowledge":
      // With too little on file it opens Knowledge to add more; with enough, the agent's
      // What it knows row, to answer what it was asked (`agents/readiness.score`).
      return training
        ? { problem: "unanswered", label: HOME.readinessAction.answerQuestions }
        : { problem: "knowledge", label: HOME.readinessAction.addKnowledge };
    case "job":
      return { problem: `job:${agentId ?? fix.href}`, label: HOME.readinessAction.job };
    case "live":
      // Not live, and the business details it needs for that are missing (`agents/readiness.score`).
      if (destination(fix.href) === setupPage) return { problem: GO_LIVE_DETAILS, label: HOME.readinessAction.addKnowledge };
      return { problem: `live:${agentId ?? fix.href}`, label: HOME.readinessAction.live };
  }
}

/**
 * NEXT STEPS, called "Needs you" once the account is set up: the one ranked list on the dashboard of what to do now. It folds what used to
 * be five stacked cards (the first agent, go live, business setup, what needs you, and the
 * readiness fixes), so a problem that two of them both report is shown once, and the owner
 * reads one list. While the account is being set up its top step has the page's one filled
 * button; afterwards that is the page's own main action.
 *
 * In the order an owner asks: what do I do first, what else (split into what needs them now and
 * what makes the agents better), and how ready am I (the meter, with how far is left).
 *
 * Built only from reads the dashboard already makes; nothing here is inferred beyond what
 * those say. A read that FAILED is a row with a retry, never an all-clear (§52). The
 * attention queue keeps its own page, Needs attention, which is the full list.
 */
export function NextSteps({
  data,
  attention,
  wallet,
  gaps,
  readiness,
  profile,
  guide,
  retryGuide,
  firstAgent,
  canHideSetup,
  canAddCredit,
  session,
  href,
  folded = false,
}: {
  data: Dashboard;
  attention: ReturnType<typeof useAttention>;
  wallet: ReturnType<typeof useWallet>;
  gaps: ReturnType<typeof useKnowledgeGaps>;
  readiness: UseQueryResult<AccountReadiness>;
  profile: BusinessProfile | undefined;
  guide: GoLive | undefined;
  /** Asks for the guide again, when it did not load. */
  retryGuide?: () => void;
  /** `null` when the account has an agent or this person may not create one. */
  firstAgent: { started: boolean } | null;
  canHideSetup: boolean;
  /** Adding credit is the owner's: anyone else is told who can, not sent to a page closed to them. */
  canAddCredit: boolean;
  session: Session;
  href: (path: string) => string;
  /**
   * Once the account is set up the list stands beside the figures, as "Needs you": one line per
   * thing, each the way to it, and the set-up bar. It can be folded to one line (how many things,
   * how ready).
   */
  folded?: boolean;
}) {
  const [open, setOpen] = useState(true);
  const own = useOwnWords();
  const stageLabels = useStageLabels();
  const steps: Step[] = [];
  const hide = useSetupAction(session);
  // On success the step leaves with the button that hid it, so the toast is the only place
  // the result can be said, with where to find the questions again.
  const hideFeedback = useActionFeedback(hide, {
    errorTitle: say("Could not hide the setup step"),
    successToast: say("Setup step hidden"),
    successDescription: say("It is always under Settings, Business details."),
  });

  if (wallet.data && activeTrial(wallet.data) === null) {
    const state = walletState(wallet.data);
    if (state === "low" || state === "stopped") {
      steps.push({
        key: "credit",
        rank: state === "stopped" ? "stopped" : "look",
        chip: state === "stopped" ? { tone: "stop", label: HOME.chipStopped } : { tone: "warn", label: HOME.chipCredit },
        // The minutes left are on the credit tile; this row says only what to do.
        text: state === "stopped" ? HOME.creditStopped : HOME.creditLow,
        detail: canAddCredit ? undefined : HOME.creditOwner,
        to: canAddCredit ? "/billing?tab=credits" : undefined,
        label: HOME.creditAction,
        sayAction: true,
      });
    }
  }

  if (firstAgent) {
    steps.push({
      key: "first-agent",
      rank: "onboarding",
      chip: TO_DO,
      text: HOME.meetTitle,
      detail: HOME.meetSteps.join(", "),
      to: "/agents/first",
      label: firstAgent.started ? HOME.meetContinue : HOME.meetStart,
    });
  }

  if (goLiveOffered(guide) && !(firstAgent && guide!.current === "switch_on")) {
    const at = GO_LIVE_ORDER.indexOf(guide!.current);
    steps.push({
      key: "go-live",
      rank: "onboarding",
      chip: TO_DO,
      text: at >= 0 ? HOME.goLiveStepOf(at + 1, GO_LIVE_ORDER.length) : HOME.goLiveTitle,
      to: "/go-live",
      label: goLiveLabel(guide!),
    });
  }

  if (guide === undefined && retryGuide) {
    steps.push({ key: "go-live-failed", rank: "look", text: HOME.goLiveFailed, label: HOME.tryAgain, retry: retryGuide });
  }

  const unanswered = gaps.data?.open_count ?? 0;

  // The business's facts, while the server says they belong on the dashboard: the first
  // day, or later when calls show a missing step cost something (`setup.nudges`). It waits
  // while the first agent is still to meet: the owner's first job is the agent.
  if (profile && profile.setup.on_dashboard && !firstAgent?.started) {
    const states = stepStates(profile);
    const left = STEPS.filter((step) => states[step.id] !== "done");
    const blocking = new Set(profile.blockers.map((blocker) => blocker.step));
    // An unanswered question is listed below as its own step, and answering it there also
    // closes this reason; saying it here too is the same problem twice.
    const nudges = profile.setup.nudges.filter(
      (nudge) => !(unanswered > 0 && nudge.cause === "unanswered_questions"),
    );
    const onlyForCoveredReasons = profile.setup.nudges.length > 0 && nudges.length === 0 && blocking.size === 0;
    const nudge = nudges[0];
    const next = nudge?.step ?? left.find((step) => blocking.has(step.id))?.id ?? left[0]?.id;
    if (next !== undefined && !onlyForCoveredReasons) {
      const needed = blocking.size > 0;
      steps.push({
        key: "setup",
        rank: needed || nudge ? "look" : "onboarding",
        chip: needed || nudge ? { tone: "warn", label: HOME.chipToDo } : TO_DO,
        text: nudge ? sayGiven(nudge.message) : HOME.setupTitle,
        detail: needed ? HOME.setupNeeded : HOME.setupLeft(left.length, STEPS.length),
        to: setupHref((path) => path, next),
        // While what the business offers or is often asked is still to answer, this list
        // is where it gets added, so it stands for the readiness fix that asks for both.
        problem: left.some((step) => KNOWLEDGE_STEPS.has(step.id)) ? "knowledge" : undefined,
        covers: needed ? [GO_LIVE_DETAILS] : undefined,
        label: HOME.setupAction[next],
        sayAction: true,
        extra: canHideSetup ? (
          <HideSetup onHide={() => hideFeedback.run({ action: "dismiss" })} pending={hide.isPending} />
        ) : null,
      });
    }
  }

  if (attention.isError) {
    steps.push({
      key: "queue-failed",
      rank: "look",
      text: HOME.queueFailed,
      label: HOME.tryAgain,
      retry: () => void attention.refetch(),
    });
  }
  // What was read last still waits, whatever became of the read after it. The same below.
  if (attention.data && attention.data.total > 0) {
    steps.push({
      key: "queue",
      rank: "look",
      chip: TO_DO,
      text: (
        <>
          <span className="font-semibold tabular-nums">{formatCount(attention.data.total)}</span>{" "}
          {HOME.queue(attention.data.total)}
        </>
      ),
      to: "/attention",
      label: HOME.queueAction,
    });
  }

  const today = data.daily_7d.at(-1);
  const missed = today ? today.failed + today.no_answer : 0;
  if (today && missed > 0) {
    // `status=missed` is the count's own set (no answer, busy, voicemail and failed), on the
    // day the count is for and without test calls, as the count is.
    steps.push({
      key: "missed",
      rank: "look",
      chip: { tone: "stop", label: HOME.chipMissed },
      text: (
        <>
          <span className="font-semibold tabular-nums">{formatCount(missed)}</span> {HOME.missed(missed)}
        </>
      ),
      to: `/calls?status=missed&day=${today.ist_date}&test_calls=false`,
      label: HOME.missedAction,
    });
  }

  if (data.hot_leads_open > 0) {
    steps.push({
      key: "hot",
      rank: "opportunity",
      // Green, as on the call log: a goal reached is good news that wants a follow-up.
      chip: { tone: "ok", label: stageLabel("hot", stageLabels) },
      // With no chip beside it, the line names the stage itself.
      text: (
        <>
          <span className="font-semibold tabular-nums">{formatCount(data.hot_leads_open)}</span>{" "}
          {folded
            ? HOME.goalReached(
                data.hot_leads_open,
                own.person,
                own.people,
                goalReachedWords(stageLabels),
              )
            : HOME.goalWaiting(data.hot_leads_open, own.person, own.people)}
        </>
      ),
      // Only the people counted here, as Improve's own row opens them.
      to: "/leads?status=hot&waiting=true",
      label: HOME.goalReachedAction,
    });
  }

  if (unanswered > 0) {
    // One agent's gaps open on its What it knows row, which leads with its Questions to answer
    // (D-826, D-893); several agents' open the same list, account-wide, on Knowledge. One
    // topic opens on that question, never on a blank page.
    const complete = gaps.data?.items.length === unanswered;
    const agentIds = new Set(gaps.data?.items.map((gap) => gap.agent_id));
    const topics = new Set(gaps.data?.items.map((gap) => gap.topic_key));
    const [only] = agentIds;
    const [topic] = topics;
    const oneAgent = only !== undefined && agentIds.size === 1 && complete;
    const focus =
      complete && topic !== undefined && topics.size === 1
        ? `${QUESTION_PARAM}=${encodeURIComponent(topic)}`
        : null;
    const agentName = oneAgent ? gaps.data?.items[0]?.agent_name : undefined;
    steps.push({
      key: "gaps",
      rank: "improve",
      chip: { tone: "info", label: HOME.chipQuestion },
      text: (
        <>
          <span className="font-semibold tabular-nums">{formatCount(unanswered)}</span> {HOME.gaps(unanswered)}
        </>
      ),
      detail: agentName ? HOME.forAgent(agentName) : undefined,
      to: oneAgent
        ? `/agents/${only}?section=training${focus ? `&${focus}` : ""}`
        : `/knowledge?${focus ?? QUESTIONS_TAB}`,
      problem: "unanswered",
      label: HOME.gapsAction(unanswered),
    });
  }
  if (gaps.error) {
    steps.push({
      key: "gaps-failed",
      rank: "improve",
      text: HOME.gapsFailed,
      label: HOME.tryAgain,
      retry: () => void gaps.refetch(),
    });
  }

  // How ready the agents are for real calls (D-870): the server's biggest fixes, each
  // naming the agent it is for, matched on the id its link carries.
  const scored = readiness.data;
  if (readiness.error) {
    steps.push({
      key: "readiness-failed",
      rank: "improve",
      text: HOME.readinessFailed,
      label: HOME.tryAgain,
      retry: () => void readiness.refetch(),
    });
  }
  if (scored && scored.agents.length > 0) {
    const names = new Map(scored.agents.map((agent) => [agent.agent_id, agent.agent_name]));
    // A job is given on the Inbound or Campaigns page, so that link names no agent. The account's
    // list repeats each agent's own, so its nth such fix is for the nth agent that has one.
    const jobless = scored.agents.flatMap((agent) =>
      agent.fixes.filter((fix) => fix.component === "job").map((fix) => ({ href: fix.href, id: agent.agent_id })),
    );
    const takeJobless = (href: string) => {
      const at = jobless.findIndex((one) => one.href === href);
      return at < 0 ? undefined : jobless.splice(at, 1)[0]!.id;
    };
    for (const fix of scored.top_fixes) {
      const agentId =
        fix.component === "job" ? takeJobless(fix.href) : /^\/agents\/([^/?#]+)/.exec(fix.href)?.[1];
      const agentName = agentId === undefined ? undefined : names.get(agentId);
      steps.push({
        key: `fix:${fix.component}:${agentId ?? fix.href}`,
        rank: "improve",
        chip: { tone: "neutral", label: HOME.chipFix },
        text: sayGiven(fix.action),
        detail: agentName ? HOME.forAgent(agentName) : undefined,
        to: fix.href,
        ...fixShape(fix, agentId),
      });
    }
  }

  const ranked = dedupe(steps.sort((a, b) => RANK[a.rank] - RANK[b.rank]));
  // A row that appears while the dashboard is open (a lead turned hot, credit ran low)
  // enters softly (D-774); the rows present on load do not.
  const enter = useEnterClass(ranked.map((step) => step.key));
  const allClear =
    ranked.length === 0 && guide !== undefined && attention.data !== undefined && gaps.data !== undefined && readiness.data !== undefined;
  // The folded line counts the rows, so it waits for all of them: a read still out, or never sent,
  // must not come out as "Nothing to do".
  const counting =
    attention.isLoading || gaps.isLoading || readiness.isLoading || (ranked.length === 0 && !allClear);
  const score = scored && scored.agents.length > 0 && scored.score !== null ? scored.score : null;
  // Every fix across every agent, not only the few listed here, so "to reach 100%" counts
  // what is really left.
  const fixesLeft = scored ? scored.agents.reduce((sum, agent) => sum + agent.fixes.length, 0) : 0;

  // A fix another row stands for is on the list too.
  const listed = new Set(ranked.flatMap(identities));
  const fixesHere = steps.filter((step) => step.key.startsWith("fix:") && identities(step).some((id) => listed.has(id))).length;

  const [top, ...rest] = ranked;
  const now = rest.filter((step) => step.rank !== "improve");
  const better = rest.filter((step) => step.rank === "improve");
  // A heading over the only group left says nothing the section title does not.
  const headed = now.length > 0 && better.length > 0;

  if (folded) {
    return (
      <Section
        panel
        title={HOME.needsTitle}
        action={
          <span className="flex items-center gap-1">
            {ranked.length > 0 && !counting ? (
              <span className="rounded-[7px] bg-danger-soft px-2 py-0.5 text-meta font-semibold tabular-nums text-danger">
                <span aria-hidden>{ranked.length}</span>
                <span className="sr-only">{HOME.nextSummary(ranked.length)}</span>
              </span>
            ) : null}
            <button
              type="button"
              aria-expanded={open}
              aria-controls="next-steps-list"
              aria-label={`${open ? HOME.nextHide : HOME.nextShow} ${HOME.needsTitle}`}
              onClick={() => setOpen(!open)}
              className={`${QUIET_ICON_BUTTON} -my-0.5 -mr-2 touch:-my-2.5 touch:-mr-3.5`}
            >
              <ChevronDown aria-hidden className={`size-4 transition-transform ${open ? "rotate-180" : ""}`} />
            </button>
          </span>
        }
      >
        {open ? (
          <div id="next-steps-list">
            {ranked.length > 0 ? (
              <HomeRows>
                {ranked.map((step) => (
                  <StepLine key={step.key} step={step} href={href} className={enter(step.key)} />
                ))}
              </HomeRows>
            ) : counting ? (
              <p className="text-body text-ink-muted">{HOME.nextCounting}</p>
            ) : (
              <AllClear />
            )}
            {score !== null ? (
              <div className={ranked.length > 0 ? "-mx-(--panel-x) border-t border-line px-(--panel-x) pt-3" : "mt-3"}>
                <SetUpBar score={score} fixesLeft={fixesLeft} fixesHere={fixesHere} />
              </div>
            ) : readiness.isLoading ? (
              <div className="mt-3">
                <Skeleton rows={1} label={HOME.readinessLoading} />
              </div>
            ) : null}
          </div>
        ) : (
          <p id="next-steps-list" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-body text-ink-muted">
            <span>{counting ? HOME.nextCounting : HOME.nextSummary(ranked.length)}</span>
            {score !== null ? <span className="tabular-nums">{HOME.nextReady(Math.round(score))}</span> : null}
          </p>
        )}
      </Section>
    );
  }

  const row = (step: Step) => (
    <StepRow key={step.key} step={step} primary={step === top && !step.retry} href={href} className={enter(step.key)} />
  );

  return (
    <Section
      panel
      title={HOME.nextTitle}
      action={
        // Only when the attention queue holds something: it is the full list of problems, not of
        // these steps, so offering it with an empty queue would contradict this list.
        attention.data && attention.data.total > 0 ? (
          <Link href={href("/attention")} className={TEXT_ACTION}>
            {HOME.seeAll}
          </Link>
        ) : undefined
      }
    >
      <div id="next-steps-list" className="space-y-4">
        {headed ? (
          <>
            <ActionRows>{row(top)}</ActionRows>
            <StepGroup title={HOME.groupNow}>{now.map(row)}</StepGroup>
            <StepGroup title={HOME.groupBetter}>{better.map(row)}</StepGroup>
          </>
        ) : ranked.length > 0 ? (
          <ActionRows>{ranked.map(row)}</ActionRows>
        ) : null}

        {allClear ? <AllClear /> : null}

        {score !== null ? (
          <div className={ranked.length > 0 ? "border-t border-line pt-4" : ""}>
            <ReadinessMeter score={score} fixesLeft={fixesLeft} fixesHere={fixesHere} />
          </div>
        ) : readiness.isLoading ? (
          <Skeleton rows={1} label={HOME.readinessLoading} />
        ) : null}
      </div>
    </Section>
  );
}

function AllClear() {
  return (
    <p className="flex items-center gap-2 text-body text-ink-muted">
      <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-brand-strong" />
      {HOME.allClear}
    </p>
  );
}

/** Each kind of thing in its own colour and sign. A read that failed has neither. */
const LINE_LOOK: Readonly<Record<string, { place: Place; icon: LucideIcon }>> = {
  credit: { place: "sunrise", icon: Wallet },
  setup: { place: "green", icon: Store },
  queue: { place: "sunrise", icon: Target },
  missed: { place: "rose", icon: PhoneMissed },
  hot: { place: "garden", icon: CalendarCheck },
  gaps: { place: "evening", icon: MessageCircleQuestion },
  fix: { place: "sea", icon: Wrench },
};

/** One thing that waits, on one line of "Needs you": the line itself opens where it is done. */
function StepLine({ step, href, className }: { step: Step; href: (path: string) => string; className: string }) {
  const look = lookup(LINE_LOOK, step.key.split(":")[0]!);
  const Icon = look?.icon ?? CircleAlert;
  const stopped = step.rank === "stopped";
  const said = step.to !== undefined && step.sayAction === true;
  return (
    <li data-step={step.key} className={`flex ${HOME_ROW} ${className}`}>
      <span
        aria-hidden
        data-place={look?.place}
        className={`inline-flex size-8 shrink-0 items-center justify-center rounded-[9px] ${
          stopped ? "bg-danger-soft text-danger" : look ? "bg-(--place-tint) text-(--place)" : "bg-surface-muted text-ink-muted"
        }`}
      >
        <Icon className="size-4.25" />
      </span>
      <div className="min-w-0 flex-1 [overflow-wrap:anywhere]">
        <p className={`text-body ${stopped ? "font-semibold text-danger" : "text-ink"}`}>
          {step.to !== undefined ? (
            <Link href={href(step.to)} className={HOME_ROW_LINK}>
              {step.text}
              {said ? null : <span className="sr-only">. {step.label}</span>}
            </Link>
          ) : (
            step.text
          )}
        </p>
        {said || step.detail ? (
          <p className="text-meta text-ink-muted">
            {said ? `${step.label}${step.detail ? ". " : ""}` : null}
            {step.detail}
          </p>
        ) : null}
      </div>
      {step.retry ? (
        <button type="button" onClick={step.retry} className={`${SECONDARY_BUTTON_SM} shrink-0`}>
          {step.label}
        </button>
      ) : null}
      {step.extra ? <span className="relative shrink-0">{step.extra}</span> : null}
      {step.to !== undefined ? <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-faint" /> : null}
    </li>
  );
}

type Readiness = { score: number; fixesLeft: number; fixesHere: number };

/** The share as a whole number in 0 to 100, and its band (the same bands as the ring on each agent). */
function readiness100(score: number) {
  const value = Math.max(0, Math.min(100, Math.round(score)));
  return { value, band: readinessBand(value, READINESS_BANDS) };
}

/** How many fixes are left, and how many of them this list shows. */
function fixesWords(value: number, { fixesLeft, fixesHere }: Readiness): string | null {
  if (fixesLeft > 0) return HOME.readinessLeft(fixesLeft, fixesHere);
  return value >= 100 ? HOME.readinessDone : null;
}

function ReadinessBar({ value, band }: ReturnType<typeof readiness100>) {
  return (
    <div
      role="meter"
      aria-label={HOME.readinessTitle}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      aria-valuetext={say("{value} out of 100{label}", { value, label: band ? `, ${band.label}` : "" })}
      className="mt-2 h-2 overflow-hidden rounded-full bg-surface-muted"
    >
      <div
        className={`h-full rounded-full forced-color-adjust-none ${band ? BAND_FILL[band.tone] : "bg-brand"} motion-safe:transition-[width] motion-safe:duration-(--duration-slow) motion-safe:ease-out`}
        style={{ width: `${value}%` }}
      />
    </div>
  );
}

/** The foot of "Needs you": the share and its bar on two lines. What it means, how many fixes are
 *  left and how it is worked out are behind the ⓘ. */
function SetUpBar(readiness: Readiness) {
  const reading = readiness100(readiness.score);
  const fixes = fixesWords(reading.value, readiness);
  return (
    <div>
      <div className="flex items-center justify-between gap-3 text-body text-ink">
        <span className="flex items-center gap-1">
          {say("Set up")}
          <InfoTip label={HOME.readinessHow}>
            {reading.band ? <p className="font-semibold">{reading.band.label}</p> : null}
            {fixes ? <p>{fixes}</p> : null}
            <p>{READINESS_WHY()}</p>
          </InfoTip>
        </span>
        <span className="font-semibold tabular-nums">{HOME.readinessScore(reading.value)}</span>
      </div>
      <ReadinessBar {...reading} />
    </div>
  );
}

/**
 * How ready the agents are, as a reading with its meaning beside it: the share, the band
 * in words, a bar, and how many fixes are left.
 * The band's word travels with its colour, so colour is never the only signal.
 */
function ReadinessMeter(readiness: Readiness) {
  const { value, band } = readiness100(readiness.score);
  const fixes = fixesWords(value, readiness);
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1">
        <div className="flex items-center gap-1">
          <p className="text-body font-emphasis text-ink">{HOME.readinessTitle}</p>
          <InfoTip label={HOME.readinessHow}>
            <p>{READINESS_WHY()}</p>
          </InfoTip>
        </div>
        <p className="flex items-baseline gap-2">
          <span className="text-title tabular-nums text-ink">{HOME.readinessScore(value)}</span>
          {band ? <span className={`text-meta font-emphasis ${BAND_INK[band.tone]}`}>{band.label}</span> : null}
        </p>
      </div>
      <ReadinessBar value={value} band={band} />
      {fixes ? <p className="mt-2 text-meta text-ink-muted">{fixes}</p> : null}
    </div>
  );
}

function StepAction({ step, primary, href }: { step: Step; primary: boolean; href: (path: string) => string }) {
  const look = primary ? PRIMARY_BUTTON_SM : SECONDARY_BUTTON_SM;
  return (
    <span className="flex shrink-0 items-center gap-1">
      {step.retry ? (
        <button type="button" onClick={step.retry} className={look}>
          {step.label}
        </button>
      ) : (
        <Link href={href(step.to!)} className={look}>
          {step.label}
        </Link>
      )}
      {step.extra}
    </span>
  );
}

function StepRow({
  step,
  primary,
  href,
  className,
}: {
  step: Step;
  primary: boolean;
  href: (path: string) => string;
  className: string;
}) {
  return (
    <ActionRow
      data-step={step.key}
      wide
      className={className}
      lead={
        step.chip ? (
          <StatusPill wrap tone={step.chip.tone}>{step.chip.label}</StatusPill>
        ) : (
          <CircleAlert aria-hidden className="h-4 w-4 text-ink-muted" />
        )
      }
      title={step.text}
      detail={step.detail}
      action={step.to || step.retry ? <StepAction step={step} primary={primary} href={href} /> : undefined}
    />
  );
}

function StepGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="border-t border-line pt-4">
      <h3 className="mb-3 text-meta font-semibold text-ink-muted">{title}</h3>
      <ActionRows>{children}</ActionRows>
    </div>
  );
}

/** What a step is about: its problem or, without one, where it leads. */
function identity(step: Step): string | undefined {
  if (step.problem !== undefined) return `problem:${step.problem}`;
  return step.to !== undefined ? `to:${destination(step.to)}` : undefined;
}

/** Every problem the step answers for: its own and the ones it covers. */
function identities(step: Step): string[] {
  const own = identity(step);
  return [...(own === undefined ? [] : [own]), ...(step.covers ?? []).map((problem) => `problem:${problem}`)];
}

/** The first step for each problem (or, without one, each destination), and at most
 *  `MAX_FIXES` readiness fixes. */
function dedupe(steps: Step[]): Step[] {
  const seen = new Set<string>();
  let fixes = 0;
  return steps.filter((step) => {
    const isFix = step.key.startsWith("fix:");
    if (isFix && fixes >= MAX_FIXES) return false;
    const own = identity(step);
    if (own !== undefined && seen.has(own)) return false;
    identities(step).forEach((id) => seen.add(id));
    if (isFix) fixes += 1;
    return true;
  });
}

/** An icon button, so not `ActionButton` (its variants are labelled buttons); it keeps the
 *  same convention by hand: spins while hiding, `aria-disabled` and a refused press. */
function HideSetup({ onHide, pending }: { onHide: () => void; pending: boolean }) {
  return (
    <button
      type="button"
      onClick={() => {
        if (!pending) onHide();
      }}
      aria-disabled={pending || undefined}
      aria-busy={pending || undefined}
      aria-label={HOME.setupHide}
      title={HOME.setupHide}
      className={`${QUIET_ICON_BUTTON} ${pending ? "cursor-progress" : ""}`}
    >
      {pending ? (
        <LoaderCircle aria-hidden className="h-4 w-4 motion-safe:animate-spin" />
      ) : (
        <X aria-hidden className="h-4 w-4" />
      )}
    </button>
  );
}
