"use client";

import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { OnboardingStage, STAGE_COLUMN } from "@/components/onboarding/stage";
import { CopilotPanel } from "@/components/copilot/CopilotPanel";
import { focusMain } from "@/components/copilot/workspace/AssistantWorkspace";
import { PRIMARY_BUTTON, ProblemNotice, RestrictionNote, SECONDARY_BUTTON } from "@/components/ui";
import { startLanguageOf, useAgentLanguages } from "@/lib/api/agentLanguages";
import { agentKeys, useAgents, type Agent } from "@/lib/api/agents";
import type { CallSummary } from "@/lib/api/client";
import { useDismissFirstRun, useFirstRun, type FirstRun, type FirstRunDocument } from "@/lib/api/firstRun";
import { useCalls, useWriteAccess } from "@/lib/api/hooks";
import type { SiteOut } from "@/lib/api/knowledgeReading";
import { useClientRealm } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { pipLocked, usePipConsent } from "@/lib/copilot/conversation";
import { fallbackSurface } from "@/lib/copilot/fallback";
import { resolveDestination } from "@/lib/copilot/navigate";
import { useCopilotSurface, useCopilotSurfaceHolder, type SurfaceHolder } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { useCampaignWorkspace } from "@/lib/api/campaignWorkspace";
import { useInboundLine } from "@/lib/api/inboundLines";
import type { LightName } from "@/lib/light/palettes";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import {
  documentLine,
  firstAgentOf,
  firstWorkOf,
  introFor,
  piecesOf,
  quickRepliesFor,
  isFirstWorkJob,
  readCardPick,
  resumeStage,
  stepIndexOf,
  voicePickNote,
  type FirstWork,
  type Piece,
  type Stage,
  siteLine,
} from "@/lib/firstAgent";

import { AgentStep } from "./AgentStep";
import { AgentTakingShape, type Heard } from "./AgentTakingShape";
import { NO_DRAFT } from "./BriefKnowledge";
import { BriefStep } from "./BriefStep";
import { HearItStep } from "./HearItStep";
import { QuestionsStep, type GivenAnswers } from "./QuestionsStep";
import { ResultStep, TeamStep } from "./ResultStep";
import { GuideNote, GuideOpening, GuideRail, LeaveGuide } from "./guide";
import { StepBack } from "./shell";
import { FIRST } from "../../_ui/copy";
import { WorkStep, WritingStep } from "./WorkStep";

/** The route this screen declares to Pip; the server's first-agent guide is keyed on it. */
export const FIRST_AGENT_ROUTE = "/c/{slug}/agents/first";

/** Each step's light, from the owner's own words to our green where the agent can go live. */
const LIGHT_OF: Readonly<Record<Stage, LightName>> = {
  brief: "festival",
  questions: "festival",
  agent: "garden",
  work: "garden",
  hear: "sea",
  result: "evening",
  team: "green",
};

/** Where a finished step on the rail goes back to, by its index in `STEPS`. */
const RAIL_STAGES: readonly Stage[] = ["brief", "agent", "hear"];

/**
 * "MEET YOUR AGENT" (D-855, founder 23 Oct 2026): a new owner's first run.
 *
 * Three steps on a rail: the first card (the brief, its language and what it does first) → Name and
 * voice → Hear it, then the result and going live, on the stage the business was set up on
 * (`OnboardingStage`): the home page's light with the call card on it, which is this agent taking
 * shape (founder, 25 Dec 2026). The console's menu and bar are not drawn round it
 * (`isFirstAgentGuide` in the layout). The agent is staff, a name and a voice; what it says belongs
 * to the first work it is given, a draft inbound line or a draft campaign, which Pip writes. The
 * card's job is posted when Name and voice makes the agent; "What first?" is shown only when that
 * pick was lost.
 *
 * WHERE THE OWNER IS COMES FROM THE SERVER (`GET /v1/first-run`, the agents, the line or campaign it
 * drafted, the agent's calls), so a reload, another device or a return next week lands on the same
 * step. Moving between steps on the screen is local; the server only learns what the owner decided.
 *
 * Pip (D-854's chat) is offered as "Talk it through with Pip instead" inside the same screen; its
 * own state for the account (D-1363) is unchanged.
 */
export function MeetYourAgent({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const router = useRouter();
  const queries = useQueryClient();
  const write = useWriteAccess(session, "org:manage", "build an agent");
  // The first run is the owner's (`org:manage`): a colleague is told so rather than shown
  // the 403 the read would have met.
  const run = useFirstRun(session, write.allowed);
  const agents = useAgents(session);
  const languages = useAgentLanguages(session);
  const consent = usePipConsent(session);
  const dismiss = useDismissFirstRun(session);
  const dismissFeedback = useActionFeedback(dismiss, { errorDisplay: "inline" });
  const agent = firstAgentOf(agents.data, run.data);
  const calls = useCalls(session, { agent_id: agent?.id, limit: 1 }, agent !== null);
  // The first work's own read, for its script and Pip's progress on it; each polls while
  // Pip is writing.
  const lineId = run.data?.line_id ?? null;
  const campaignId = run.data?.campaign_id ?? null;
  const line = useInboundLine(session, lineId ?? "", lineId !== null);
  const campaign = useCampaignWorkspace(session, campaignId ?? "", campaignId !== null);
  const work = firstWorkOf(run.data, { line: line.data, campaign: campaign.data });
  // The read behind `work`: when it fails the work has no script to show, which must read as
  // the failure it is rather than as Pip still writing.
  const workRead = work?.kind === "campaign" ? campaign : line;
  const [stage, setStage] = useState<Stage | null>(null);
  const [pip, setPip] = useState(false);
  const [lastCall, setLastCall] = useState<CallSummary | null>(null);
  // The brief typed or spoken but not yet saved: kept here because the brief step unmounts on
  // Back and on "Talk it through with Pip", and each spoken piece used a recording.
  const [briefDraft, setBriefDraft] = useState<string | null>(null);
  const [knowledgeDraft, setKnowledgeDraft] = useState(NO_DRAFT);
  const [given, setGiven] = useState<GivenAnswers | null>(null);
  const [typedName, setTypedName] = useState<string | null>(null);
  // What the step on the screen puts on the card: the voice being played, an answer as it is said.
  const [sounding, setSounding] = useState<string | null>(null);
  const [heard, setHeard] = useState<Heard | null>(null);
  // Neither is kept anywhere until its step is finished, and a phone reloads a tab left for a moment.
  useUnsavedGuard(
    (stage === "brief" && briefDraft !== null && briefDraft.trim() !== (run.data?.brief ?? "").trim()) ||
      (stage === "questions" && given?.unsaved === true),
  );

  const workLoaded = (lineId === null || line.data !== undefined) && (campaignId === null || campaign.data !== undefined);
  const loaded =
    run.data !== undefined &&
    agents.data !== undefined &&
    (agent === null || calls.data !== undefined) &&
    (workLoaded || line.isError || campaign.isError);
  const pieces = piecesOf({ run: run.data, agent, calls: calls.data, work });
  if (stage === null && loaded) setStage(resumeStage({ run: run.data, agent, calls: calls.data, work }));

  // The agent's row learns its AI notice from a job after "Name and voice", and its voice
  // from the picker; reading the roster again when the work's script lands keeps the card true.
  const workReady = work?.ready === true;
  useEffect(() => {
    if (workReady) void queries.invalidateQueries({ queryKey: agentKeys.all(session.orgSlug) });
  }, [workReady, queries, session.orgSlug]);

  const pipOff = session.impersonateOrg
    ? `${ASSISTANT_NAME} isn't available while you view this account.`
    : consent.data && pipLocked(consent.data) && !consent.data.can_accept
      ? consent.data.status === "terms_due"
        ? `${ASSISTANT_NAME} starts once the account owner accepts our terms.`
        : `${ASSISTANT_NAME} is off for this account until its owner turns it on.`
      : null;

  // Leaves only once it is put away: the dashboard sends an owner whose first run is still due
  // straight back here, so a refusal is said on this screen.
  const skip = () => dismiss.mutate(null, { onSuccess: () => router.push(href(`/c/${slug}`)) });

  const step = stage === null ? 0 : stepIndexOf(stage);
  const call = lastCall ?? calls.data?.[0] ?? null;

  // The name step seeds its language once, on mount, from the server's answer for this
  // account (the business profile, then its agents, then the platform); drawn before it
  // arrives it would keep a language the account did not choose. A failed read starts from
  // the languages offered rather than holding the step.
  const startLanguage = startLanguageOf(languages);
  const agentWaitsForProfile = stage === "agent" && startLanguage === null;

  const voiceStep = run.data?.build.steps.find((entry) => entry.step === "voice");
  const voiceNote = {
    about: voiceStep?.label ?? null,
    words: voicePickNote(voiceStep?.fallback, voiceStep?.not_female),
  };

  // Set where the guide cannot be drawn yet: it stands as it does while it opens.
  let opening = null as string | null;
  let body: React.ReactNode = null;
  // A refusal or a first read that failed stands alone: there is no step to be on, and nothing
  // the rail or the agent's card could say.
  // Its calls only say where to pick the guide up, so once on a step a failed read of them changes nothing.
  const callsFailed = stage === null && agent !== null && calls.isError && !calls.data;
  const readFailed =
    (run.isError && !run.data) || (agents.isError && !agents.data) || callsFailed;
  const steps = write.allowed && !readFailed && stage !== null && stage !== "team";
  const bare = (words: React.ReactNode) => <GuideNote>{words}</GuideNote>;
  if (!write.unknown && !write.allowed) body = bare(<RestrictionNote reason={write.reason} />);
  // Only while there is nothing to show: a later read that fails must not take away the step, with
  // the answers typed in it or the test call that is ringing.
  else if (run.isError && !run.data) body = bare(<ProblemNotice what="Your agent's steps did not load." error={run.error} onRetry={() => void run.refetch()} />);
  else if (agents.isError && !agents.data) body = bare(<ProblemNotice what="Your agents did not load." error={agents.error} onRetry={() => void agents.refetch()} />);
  // `loaded` waits on the agent's calls, so a failed read would otherwise hold the skeleton for good.
  else if (callsFailed)
    body = bare(<ProblemNotice what="Its calls did not load." error={calls.error} onRetry={() => void calls.refetch()} />);
  // `stage` is set once everything is in. An agent made on the name step has calls to read again,
  // and waiting for them here would take that step away with the voices it is about to show.
  else if (stage === null || write.unknown || agentWaitsForProfile) opening = "Getting your agent ready…";
  else if (pip)
    body = (
      <PipPanel
        slug={slug}
        agent={agent}
        pieces={pieces}
        documents={run.data?.documents ?? []}
        websites={run.data?.websites ?? []}
        understood={run.data?.understood ?? null}
        defaultName={run.data?.default_agent.name ?? ""}
        work={work}
        onClose={() => setPip(false)}
      />
    );
  else {
    const data = run.data!;
    // A step that needs what an earlier one makes goes back to that one when it is missing.
    const lost = (label: string) => {
      opening = label;
      return null;
    };
    switch (stage) {
      case "brief":
        body = (
          <BriefStep
            run={data}
            slug={slug}
            startLanguage={startLanguage}
            draft={briefDraft}
            onDraft={setBriefDraft}
            knowledgeDraft={knowledgeDraft}
            onKnowledgeDraft={setKnowledgeDraft}
            onDone={() => setStage("questions")}
            onPip={() => setPip(true)}
            pipOff={pipOff}
          />
        );
        break;
      case "questions":
        body = (
          <QuestionsStep
            run={data}
            given={given}
            onGiven={setGiven}
            onHeard={setHeard}
            onBack={() => setStage("brief")}
            onDone={() => setStage("agent")}
          />
        );
        break;
      case "agent":
        body = (
          <AgentStep
            run={data}
            agent={agent}
            work={work}
            slug={slug}
            defaultLanguage={readCardPick(slug).language ?? startLanguage ?? ""}
            onBack={() => setStage("questions")}
            onDone={setStage}
            onName={setTypedName}
            onSounding={setSounding}
            voiceNote={voiceNote}
          />
        );
        break;
      case "work":
        body = agent ? (
          <WorkStep
            run={data}
            agent={agent}
            work={work}
            readError={work && workRead.data === undefined ? workRead.error : null}
            onRetryRead={() => void workRead.refetch()}
            onBack={() => setStage("agent")}
            onDone={() => setStage("hear")}
          />
        ) : (
          lost("Getting your agent ready…")
        );
        break;
      case "hear":
        body =
          agent && work?.ready ? (
            <HearItStep
              agent={agent}
              work={work}
              jobs={data.jobs}
              calls={calls.data}
              readyMade={data.build.steps.some((entry) => entry.step === "script" && entry.state === "ready_made")}
              onBack={() => setStage("agent")}
              onEnded={(ended) => {
                setLastCall(ended);
                setStage("result");
              }}
              onSkip={() => setStage("team")}
            />
          ) : agent && work ? (
            <WritingStep
              agent={agent}
              work={work}
              brief={data?.brief ?? null}
              readError={workRead.data === undefined ? workRead.error : null}
              onRetryRead={() => void workRead.refetch()}
              onBack={() => setStage("agent")}
            />
          ) : (
            lost("Getting its work ready…")
          );
        break;
      case "result":
        body =
          agent && call && work ? (
            <ResultStep
              agent={agent}
              work={work}
              call={call}
              onCallAgain={() => setStage("hear")}
              onNext={() => setStage("team")}
            />
          ) : (
            lost("Getting your call")
          );
        break;
      default:
        // A finished run whose agent was deleted since: the roster's empty state links here,
        // so this is how an owner who deleted their only agent arrives.
        body = agent ? (
          <TeamStep agent={agent} run={data} work={work} onBack={() => setStage(call ? "result" : "hear")} />
        ) : (
          <AgentGone slug={slug} agentId={run.data?.agent_id ?? null} />
        );
    }
  }

  if (opening !== null) return <GuideOpening label={opening} />;

  // The job stays in this tab until the agent is made, so the card reads it from there.
  const held = readCardPick(slug);
  const saved = run.data?.jobs[0];
  const naming = stage === "agent" || stage === "work";
  const card = (compact: boolean) => (
    <AgentTakingShape
      agent={agent}
      // While it is named the card follows the box, and before that shows the name it is about to get.
      proposed={naming ? (typedName ?? agent?.name ?? run.data?.default_agent.name ?? null) : null}
      naming={naming}
      language={held.language ?? run.data?.language_primary ?? startLanguage}
      brief={run.data?.brief ?? null}
      pieces={pieces}
      loaded={stage !== null}
      compact={compact}
      documents={run.data?.documents ?? []}
      websites={run.data?.websites ?? []}
      answered={given?.kept.size ?? 0}
      job={held.job ?? (isFirstWorkJob(saved) ? saved : null)}
      sounding={sounding}
      heard={stage === "questions" ? heard : null}
    />
  );
  // From "Hear it" on, the step's own subject is on the light: the agent talking, the call, what it left.
  const early = steps && stage !== "hear" && stage !== "result";
  const skippable = write.allowed && !readFailed && stage !== "team";
  const home = href(`/c/${slug}`);

  return (
    <OnboardingStage
      title="Meet your agent"
      light={stage === null ? "festival" : LIGHT_OF[stage]}
      sideLabel={early ? "Your agent as it takes shape" : "Your agent"}
      side={early ? card(false) : null}
      narrow={early ? card(true) : null}
      way={
        skippable ? (
          <ActionButton
            variant="secondary"
            className="text-base! max-lg:-mr-2 max-lg:border-transparent! max-lg:px-2! max-lg:text-brand-strong! max-lg:shadow-none! lg:min-h-10 lg:px-4!"
            status={dismissFeedback.status}
            pendingLabel={FIRST.skipping}
            onClick={skip}
          >
            {FIRST.skip}
          </ActionButton>
        ) : stage === "team" && agent ? null : (
          <LeaveGuide to={home} />
        )
      }
      rail={
        steps ? (
          <div role="group" aria-label="Your progress">
            <GuideRail current={step} onGo={(to) => setStage(RAIL_STAGES[to] ?? "brief")} />
          </div>
        ) : null
      }
    >
      {dismiss.error ? (
        <div className={`${STAGE_COLUMN} shrink-0 pt-6`}>
          <ProblemNotice error={dismiss.error} />
        </div>
      ) : null}
      <section className="flex min-w-0 grow flex-col" aria-label="This step">
        {body}
      </section>
    </OnboardingStage>
  );
}

/** The first run is over and its agent was deleted: the two ways on, one button each. */
function AgentGone({ slug, agentId }: { slug: string; agentId: string | null }) {
  const { href } = useClientRealm();
  return (
    <GuideNote>
      <p className="mb-4 text-base text-ink">Your first agent was deleted.</p>
      <div className="flex flex-wrap gap-3">
        <Link href={href(`/c/${slug}/agents/new`)} className={PRIMARY_BUTTON}>
          New agent
        </Link>
        {/* Its own page keeps the way to bring it back; the list would make the owner look for it. */}
        <Link href={href(agentId ? `/c/${slug}/agents/${agentId}` : `/c/${slug}/agents`)} className={SECONDARY_BUTTON}>
          Bring it back
        </Link>
      </div>
    </GuideNote>
  );
}

/** D-854's chat with Pip, in place of the steps, beside the same card. */
function PipPanel({
  slug,
  agent,
  pieces,
  documents,
  websites,
  understood,
  defaultName,
  work,
  onClose,
}: {
  slug: string;
  agent: Agent | null;
  pieces: readonly Piece[];
  documents: readonly FirstRunDocument[];
  websites: readonly SiteOut[];
  understood: FirstRun["understood"];
  defaultName: string;
  work: FirstWork | null;
  onClose: () => void;
}) {
  const { session, href } = useClientRealm();
  const router = useRouter();
  const agentName = agent?.name ?? null;
  useCopilotSurface({
    route: FIRST_AGENT_ROUTE,
    title: "Meet your agent",
    realm: "client",
    fields: [],
    facts: surfaceFacts(agent, pieces, { documents, websites, understood }, defaultName, work),
    apply: noFill,
  });
  const declared = useCopilotSurfaceHolder();
  const holder = useMemo<SurfaceHolder>(() => {
    const surface = fallbackSurface(FIRST_AGENT_ROUTE, "client");
    return { read: () => surface };
  }, []);
  const onNavigate = useCallback(
    (destination: { route: string }) => {
      const path = resolveDestination(destination.route, slug);
      if (path === null) return;
      router.push(href(path));
      focusMain();
    },
    [href, router, slug],
  );
  return (
    <div className={`${STAGE_COLUMN} flex grow flex-col pt-5 pb-6`}>
      <div>
        <StepBack onClick={onClose} />
      </div>
      <CopilotPanel
        session={session}
        holder={declared ?? holder}
        realm="client"
        labelledBy="first-agent-pip"
        placement="page"
        onNavigate={onNavigate}
        quickReplies={quickRepliesFor(agent !== null)}
        intro={introFor(agentName)}
      />
      <span id="first-agent-pip" className="sr-only">
        {ASSISTANT_NAME}, building your first agent with you
      </span>
    </div>
  );
}

/** What Pip is told about this screen: the pieces and the agent's current values, by name
 *  (the screen guide skips any piece marked done). The agent has no script of its own, so
 *  what it says is the work's (Phase 3b). */
function surfaceFacts(
  agent: Agent | null,
  pieces: readonly Piece[],
  given: { documents: readonly FirstRunDocument[]; websites: readonly SiteOut[] } & Pick<FirstRun, "understood">,
  defaultName: string,
  work: FirstWork | null,
) {
  const { documents, websites, understood } = given;
  const facts = [
    {
      key: "understood",
      label: "What we understood these calls are for",
      value: understood ? `People on the phone: ${understood.people || "not said"}. Task: ${understood.task || "not said"}` : "not read yet",
    },
    { key: "default_name", label: "The default agent's name", value: defaultName },
    {
      key: "first_work",
      label: "Its first work",
      value: work ? (work.kind === "line" ? "Answering the business's calls" : "Calling people") : "not chosen yet",
    },
    {
      key: "pieces",
      label: "Pieces of the first agent (done or to do)",
      value: pieces.map((piece) => `${piece.label}: ${piece.done ? "done" : "to do"}`).join("; "),
    },
    {
      key: "documents",
      label: "Files the owner added for the agent to read",
      value: documents.map((document) => `${document.name}: ${documentLine(document)}`).join("; ") || "none",
    },
    {
      key: "websites",
      label: "Websites the owner added for the agent to read",
      value: websites.map((site) => `${site.host}: ${siteLine(site)}`).join("; ") || "none",
    },
  ];
  if (agent === null) return [...facts, { key: "agent", label: "The agent being set up", value: "none yet" }];
  return [
    ...facts,
    { key: "agent_id", label: "The agent's id", value: agent.id },
    { key: "agent_name", label: "Its name", value: agent.name },
    {
      key: "agent_language",
      label: "Its main language",
      value: agent.language_primary,
    },
    {
      key: "agent_voice",
      label: "Its voice",
      // Its id holds the platform's own name for the voice, which nobody here is told (D-1241).
      value: agent.engine_voice_id ? "chosen" : "none chosen yet",
    },
  ];
}
