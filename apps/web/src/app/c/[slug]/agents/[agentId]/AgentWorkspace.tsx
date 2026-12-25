"use client";

/**
 * ONE AGENT'S HOME — one card of rows (founder, 26 Dec 2026; six tabs before that). Its jobs come
 * first, each opening its own page; then what it is made of (`sections/agentSections.tsx`), each row
 * saying what it holds now and opening in place. Beside them: how set up it is, and its latest calls.
 *
 * The agent is the staff member and has no script of its own (D-997): scripts are written on
 * an inbound line or a campaign. Opening lists those jobs with their first words and a link to
 * each, so an agent's words are found from the agent without being stored on it.
 *
 * ## What may not be left behind a shut row
 *
 * Whether it says it is an AI and that the call is recorded (doctrine §8 rule 7, hard rule 5): the
 * Opening row says both in its folded line. What waits on the owner in a row is a chip on that row,
 * and changes waiting to go live stand over them all.
 *
 * ## Only what is opened is drawn
 *
 * Each row's part is its own chunk and makes its own reads, so it is drawn when the row is first
 * opened and kept after that (`RowBody`): folding a row loses nothing typed in it. Older addresses
 * (`?section=`, `/script`, `/test`) open the row that holds what they named (`useRowAddress`).
 *
 * ## A deleted agent is a different screen
 *
 * Read-only, with one move: bring it back. The history is the reason the server archives
 * rather than erases, so what it was and its model stay on the page as a record; every
 * control that would write is gone.
 */

import dynamic from "next/dynamic";
import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { AudioLines, BookOpen, ListChecks, PhoneForwarded, Speech, Zap } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { PRIMARY_BUTTON, ProblemNotice, Skeleton, formatCountOf } from "@/components/ui";
import { EmptyState } from "@/components/console/emptyState";
import { PageTop } from "@/components/console/pageTop";
import { PageColumns, PageStack, Panel } from "@/components/console/panel";
import { DIRECTION_COPY, isDeleted } from "@/lib/agentState";
import { useAgentJobs } from "@/lib/api/agentJobs";
import { useAgent, useAgentLifecycle, type Agent } from "@/lib/api/agents";
import { ApiProblem } from "@/lib/api/client";
import { agentOwnTier } from "@/lib/api/llmModels";
import { usePendingChanges } from "@/lib/api/publishing";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import { CopilotSurfaceScope, useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { languageLabel } from "@/lib/languageNames";
import { lookup } from "@/lib/lookup";

import { CampaignTop } from "../../campaigns/CampaignTop";
import { FoldGroup, FoldSection, NOT_LOADED } from "../../campaigns/FoldSection";
import { RecordLoading } from "../../ClientPageTop";
import { DeleteAgentDialog } from "../AgentDialogs";
import { broughtBack } from "../AgentLifecycle";
import { CallerHelpSuggestion } from "../panels/callerScreen";
import { useHandoverLine } from "../panels/handoverLine";
import { OpeningNotices } from "../panels/openingNotices";
import { PendingBanner } from "../panels/publishing";
import { PAGE_HOLDS, ROW_ABOUT } from "./sections/aboutRows";
import { AgentCalls } from "./sections/agentCalls";
import { AgentCallsLink, AgentHeader } from "./sections/agentHeader";
import { JobOpenings, JobRows } from "./sections/agentJobsList";
import { RowBody, RowParts, useRowAddress } from "./sections/agentRows";
import { AGENT_TABS, ROW_ID, type AgentRow } from "./sections/agentSections";
import { NotesWords, useActionsLine, useKnowsChip, voiceWords } from "./sections/rowWords";
import { SetUp } from "./sections/setUp";
import { AgentTour } from "./tour/AgentTour";

/*
 * The rows' parts are not in the page's first load: together they made this page about 450 KB of
 * JavaScript, most of it for parts nobody had opened, which is seconds on a slow phone network. They
 * are fetched once the page is idle, so opening a row rarely waits on the network.
 */
const loadKnowledge = () => import("./sections/training");
const loadActions = () => import("../actions/Actions");
const loadNotes = () => import("./sections/notesTab");
const loadVoice = () => import("./sections/voiceTab");
const loadSettings = () => import("./sections/settingsTab");
const loadHandover = () => import("../panels/handover");
const loadDeleted = () => import("./sections/deletedAgent");

const rowLoading = () => <Skeleton rows={4} label="Loading this part" />;
const TrainingTab = dynamic(() => loadKnowledge().then((m) => m.TrainingTab), { loading: rowLoading });
const KnowsLine = dynamic(() => loadKnowledge().then((m) => m.KnowsLine));
const Actions = dynamic(() => loadActions().then((m) => m.Actions), { loading: rowLoading });
const NotesTab = dynamic(() => loadNotes().then((m) => m.NotesTab), { loading: rowLoading });
const VoiceTab = dynamic(() => loadVoice().then((m) => m.VoiceTab), { loading: rowLoading });
const SettingsTab = dynamic(() => loadSettings().then((m) => m.SettingsTab), { loading: rowLoading });
const Handover = dynamic(() => loadHandover().then((m) => m.Handover), { loading: rowLoading });
// One folded line, so its grey panel is one line too.
const DeletedAgentBody = dynamic(() => loadDeleted().then((m) => m.DeletedAgentBody), {
  loading: () => (
    <Panel>
      <Skeleton rows={1} label="Loading what it was" />
    </Panel>
  ),
});

/** Fetches the rows' code once the browser is idle, after the page has drawn. */
function usePrefetchRows(): void {
  useEffect(() => {
    const warm = () => {
      void loadKnowledge();
      void loadActions();
      void loadNotes();
      void loadVoice();
      void loadSettings();
      void loadHandover();
    };
    if (typeof window.requestIdleCallback === "function") {
      const id = window.requestIdleCallback(warm, { timeout: 4000 });
      return () => window.cancelIdleCallback(id);
    }
    const id = window.setTimeout(warm, 1500);
    return () => window.clearTimeout(id);
  }, []);
}

/** The screen, from the route's params. Loading, failure and the agent are three branches. */
export function AgentWorkspace({ slug, agentId }: { slug: string; agentId: string }) {
  const session = useClientSession();
  const { href } = useClientRealm();
  const agent = useAgent(session, agentId);

  // Declared only while there is no agent: once it arrives, the page's own surface
  // (`LiveAgent`) is the one the assistant should see.
  useCopilotSurface(
    agent.data
      ? null
      : {
          route: "/c/{slug}/agents/{id}",
          title: "Agent",
          realm: "client",
          fields: [],
          facts: [
            { key: "agent_id", label: "Agent id", value: agentId },
            {
              key: "state",
              label: "What is on screen",
              value: agent.error
                ? "the agent failed to load, so none of its settings are on screen"
                : "still loading",
            },
          ],
          apply: noFill,
        },
  );

  const missing = agent.error instanceof ApiProblem && agent.error.status === 404;
  if (agent.error && !agent.data) {
    // The way back stays: a 404 on a bookmarked agent is when a person most needs it.
    return (
      <>
        <PageTop
          title={missing ? "Agent not found" : "This agent"}
          back={{ href: href(`/c/${slug}/agents`), label: "All agents" }}
        />
        <Panel>
          {missing ? (
            <EmptyState
              message="This agent is not here."
              action={
                <Link href={href(`/c/${slug}/agents`)} className={PRIMARY_BUTTON}>
                  See all agents
                </Link>
              }
            />
          ) : (
            <ProblemNotice
              what="This agent did not load."
              error={agent.error}
              onRetry={() => void agent.refetch()}
            />
          )}
        </Panel>
      </>
    );
  }
  if (agent.isLoading || !agent.data) {
    return <RecordLoading list="agents" />;
  }
  // A failed REFRESH keeps the page mounted under the refusal: TanStack keeps the last
  // answer, and unmounting it threw away whatever the owner was typing in its forms.
  return (
    <>
      {agent.error && (
        <Panel className="mb-5">
          <ProblemNotice
            // Removed while this page was open: what is typed here has nowhere to go, but can be copied.
            what={missing ? "This agent is not here any more." : "The newest settings of this agent did not load."}
            error={agent.error}
            onRetry={missing ? undefined : () => void agent.refetch()}
          />
        </Panel>
      )}
      <AgentDetail agent={agent.data} slug={slug} />
    </>
  );
}

function AgentDetail({ agent, slug }: { agent: Agent; slug: string }) {
  const [asking, setAsking] = useState(false);
  const session = useClientSession();
  // Held here, above both shapes of the page: a delete swaps one for the other, and feedback
  // unmounted with the first would never say it worked.
  const [removing, setRemoving] = useState(false);
  const move = useAgentLifecycle(session, agent.id);
  const moveFeedback = useActionFeedback(move, {
    errorDisplay: "inline",
    // Switched off on the way, the dialog itself goes on to the delete question.
    successToast: (_, step) => (step === "archive" ? `${agent.name} deleted` : null),
    undo: () => backFeedback.run("restore"),
  });
  const back = useAgentLifecycle(session, agent.id);
  const backFeedback = useActionFeedback(back, {
    errorTitle: `${agent.name} was not brought back`,
    successToast: (result) => broughtBack(`${agent.name} is back, switched off`, result),
  });
  const dialog = removing ? (
    <DeleteAgentDialog
      agent={agent}
      move={move}
      status={moveFeedback.status}
      onClose={() => setRemoving(false)}
    />
  ) : null;
  if (isDeleted(agent)) {
    return (
      <>
        <AgentHeader agent={agent} slug={slug} puttingLive={{ asking, setAsking }} />
        <PageStack>
          <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-1">
            <p className="max-w-prose text-body text-ink-muted">
              Read-only while deleted. It comes back switched off.
            </p>
            <AgentCallsLink agent={agent} slug={slug} />
          </div>
          <DeletedAgentBody agent={agent} />
        </PageStack>
      </>
    );
  }

  return (
    <>
      <LiveAgent
        agent={agent}
        slug={slug}
        onDelete={() => {
          move.reset();
          setRemoving(true);
        }}
      />
      {dialog}
    </>
  );
}

function LiveAgent({ agent, slug, onDelete }: { agent: Agent; slug: string; onDelete: () => void }) {
  const session = useClientSession();
  const pending = usePendingChanges(session, agent.id);
  const [asking, setAsking] = useState(false);
  // In the order they were opened: the last is the one being read.
  const [openRows, setOpenRows] = useState<readonly AgentRow[]>([]);
  const onOpen = useCallback((row: AgentRow, open: boolean) => {
    setOpenRows((was) => (was.includes(row) === open ? was : open ? [...was, row] : was.filter((one) => one !== row)));
  }, []);
  useRowAddress();
  usePrefetchRows();
  const reading = openRows.at(-1);
  const about = reading ? ROW_ABOUT[reading] : null;
  const also = agent.reply_languages.slice(1).map(languageLabel);
  return (
    <CopilotSurfaceScope
      route="/c/{slug}/agents/{id}"
      title={about ? `Agent: ${about.title} (${agent.name})` : `Agent: ${agent.name}`}
      realm="client"
      facts={[
        { key: "agent_id", label: "Agent id", value: agent.id },
        { key: "name", label: "Agent name", value: agent.name },
        { key: "status", label: "Status", value: agent.status },
        { key: "published", label: "Callers hear the latest version", value: agent.published ? "yes" : "no" },
        { key: "direction", label: "Calls it handles", value: agent.direction },
        { key: "language_primary", label: "Main language", value: languageLabel(agent.language_primary) },
        { key: "also_speaks", label: "Also replies in", value: also.length ? also.join(", ") : "no other language" },
        { key: "ai_disclosure_enabled", label: "Says it is an AI at the start (all calls)", value: agent.ai_disclosure_enabled ? "yes" : "no" },
        { key: "recording_notice_enabled", label: "Says the call is recorded at the start (all calls)", value: agent.recording_notice_enabled ? "yes" : "no" },
        { key: "script_opening_line", label: "Opening line (its greeting, from the script)", value: agent.script_opening_line.trim() || "none written" },
        { key: "first_words", label: "What callers hear first", value: agent.first_words.trim() || "nothing yet" },
        ...(agent.first_words_when_calling != null
          ? [
              {
                key: "first_words_when_calling",
                label: "What people it calls hear first",
                value: agent.first_words_when_calling.trim() || "nothing yet",
              },
            ]
          : []),
        {
          key: "pending",
          label: "Changes waiting to go live",
          value: pending.data ? (pending.data.has_pending ? "yes" : "none") : pending.error ? "could not be read" : "still loading",
        },
        {
          key: "what_is_here",
          label: reading ? `What the open row, ${AGENT_TABS[reading]}, holds` : "What this page holds",
          value: about?.holds ?? PAGE_HOLDS,
        },
      ]}
    >
      <CampaignTop />
      <AgentHeader agent={agent} slug={slug} puttingLive={{ asking, setAsking }} onDelete={onDelete} />
      <AgentTour />
      <PageStack>
        {pending.error && (
          <Panel>
            <ProblemNotice what="What is waiting to go live did not load." error={pending.error} onRetry={() => void pending.refetch()} />
          </Panel>
        )}
        {pending.data?.has_pending && (
          <Panel>
            <PendingBanner state={pending.data} onPutLive={() => setAsking(true)} />
          </Panel>
        )}
        <PageColumns
          side={
            <>
              <SetUp agent={agent} slug={slug} />
              <Panel className="empty:hidden">
                <CallerHelpSuggestion agent={agent} />
              </Panel>
              <AgentCalls agent={agent} slug={slug} />
            </>
          }
        >
          <Rows agent={agent} slug={slug} onOpen={onOpen} onDelete={onDelete} />
        </PageColumns>
      </PageStack>
    </CopilotSurfaceScope>
  );
}

function openingLine(agent: Agent): string {
  const ai = agent.ai_disclosure_enabled;
  const recorded = agent.recording_notice_enabled;
  if (ai && recorded) return "Says it is an AI, and recorded";
  if (ai) return "Says it is an AI";
  return recorded ? "Says the call is recorded" : "Says neither notice at the start";
}

function Rows({
  agent,
  slug,
  onOpen,
  onDelete,
}: {
  agent: Agent;
  slug: string;
  onOpen: (row: AgentRow, open: boolean) => void;
  onDelete: () => void;
}) {
  const session = useClientSession();
  const pending = usePendingChanges(session, agent.id);
  const jobs = useAgentJobs(session, agent.id);
  const knows = useKnowsChip(agent);
  const actions = useActionsLine(agent);
  const handover = useHandoverLine(agent);
  const voiceless = pending.data?.voice !== undefined && pending.data.voice.configured === null;
  const direction = lookup(DIRECTION_COPY, agent.direction)?.label;
  const ownModel = agentOwnTier(agent);
  return (
    // Seven parts opened at once is a page nobody reads and twenty reads at one press, so the one
    // button `FoldGroup` puts over its rows is left out.
    <div className="[&>div>button]:hidden">
      <FoldGroup rows>
        <JobRows agent={agent} slug={slug} />
        <FoldSection
          id={ROW_ID.opening}
          title={AGENT_TABS.opening}
          tone="task"
          icon={Speech}
          hint="What it says at the start of a call."
          value={openingLine(agent)}
          done={agent.ai_disclosure_enabled && agent.recording_notice_enabled}
        >
          <RowBody row="opening" onOpen={onOpen}>
            {() => (
              <RowParts>
                <OpeningNotices agent={agent} />
                <JobOpenings agent={agent} slug={slug} />
              </RowParts>
            )}
          </RowBody>
        </FoldSection>
        <FoldSection
          id={ROW_ID.voice}
          title={AGENT_TABS.voice}
          tone="script"
          icon={AudioLines}
          hint="How it sounds, and the languages it speaks."
          value={voiceWords(agent, pending.data)}
          aside={voiceless ? "Not chosen" : undefined}
          done={pending.data !== undefined && !voiceless}
        >
          <RowBody row="voice" onOpen={onOpen}>
            {() => <VoiceTab agent={agent} slug={slug} />}
          </RowBody>
        </FoldSection>
        <FoldSection
          id={ROW_ID.knowledge}
          title={AGENT_TABS.knowledge}
          tone="agent"
          icon={BookOpen}
          hint="What it can answer. Try it and test it here."
          value={<KnowsLine />}
          aside={knows}
        >
          <RowBody row="knowledge" onOpen={onOpen}>
            {() => <TrainingTab agent={agent} slug={slug} />}
          </RowBody>
        </FoldSection>
        <FoldSection
          id={ROW_ID.actions}
          title={AGENT_TABS.actions}
          tone="details"
          icon={Zap}
          hint="What it may do during a call."
          value={actions.value}
          aside={actions.chip}
          done={actions.done}
        >
          <RowBody row="actions" onOpen={onOpen}>
            {() => (
              <RowParts>
                <Actions agentId={agent.id} agentName={agent.name} session={session} />
              </RowParts>
            )}
          </RowBody>
        </FoldSection>
        <FoldSection
          id={ROW_ID.notes}
          title={AGENT_TABS.notes}
          tone="details"
          icon={ListChecks}
          hint="What its calls write down, and how they can end."
          value={jobs.data ? <NotesWords jobs={jobs.data.jobs} /> : jobs.isError ? NOT_LOADED : undefined}
          done={jobs.data !== undefined && jobs.data.jobs.length > 0}
        >
          <RowBody row="notes" onOpen={onOpen}>
            {() => <NotesTab agent={agent} slug={slug} />}
          </RowBody>
        </FoldSection>
        <FoldSection
          id={ROW_ID.handover}
          title={AGENT_TABS.handover}
          tone="people"
          icon={PhoneForwarded}
          hint="Transfer to a person, when a caller asks for one."
          value={handover.value}
          aside={handover.chip}
          done={handover.done}
        >
          <RowBody row="handover" onOpen={onOpen}>
            {() => <Handover agent={agent} />}
          </RowBody>
        </FoldSection>
        <FoldSection
          id={ROW_ID.settings}
          title={AGENT_TABS.settings}
          tone="settings"
          hint="How it handles calls, its name, alerts and AI model."
          value={[
            direction,
            agent.direction !== "outbound" && formatCountOf(agent.inbound_number_count, "number"),
            ownModel !== null && `AI model ${ownModel}`,
          ]
            .filter(Boolean)
            .join(", ")}
          aside={agent.caller_memory_paused ? "Memory paused" : undefined}
        >
          <RowBody row="settings" onOpen={onOpen}>
            {() => <SettingsTab agent={agent} slug={slug} onDelete={onDelete} />}
          </RowBody>
        </FoldSection>
      </FoldGroup>
    </div>
  );
}
