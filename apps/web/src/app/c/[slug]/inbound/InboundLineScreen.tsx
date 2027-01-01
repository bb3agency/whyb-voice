"use client";

/**
 * `/c/{slug}/inbound/{id}`: ONE INBOUND LINE (D-997). The business and its work are the
 * centre; the agent is only the voice. The page follows the campaign page: the name (renamed in
 * place), the line's state, its agent and its numbers; the one button for whoever is still waiting;
 * today's figures; then one card of rows in the order an owner sets a line up, each saying what it
 * holds now. Archive is in the ⋯ menu.
 *
 * Saving the script puts it live, as does any edit to what a live line's callers hear. When
 * the platform step fails the edit is still saved (the refusal is titled "Saved, but not live
 * yet"), so the header offers Put it live, on a line that still reads as live too.
 */

import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import dynamic from "next/dynamic";
import { Fragment, useEffect, useMemo, useRef, useState, type MouseEvent } from "react";
import { Archive, CalendarDays, Clock, ListOrdered, Phone, TextCursorInput } from "lucide-react";

import { ActionButton, problemToast, useActionFeedback } from "@/components/arc/feedback";
import { ExpandableText } from "@/components/arc/expandable-text";
import { InlineEdit } from "@/components/arc/inline-edit";
import { RowMenu } from "@/components/arc/menu";
import { RowCards, SentenceList, SentenceRow } from "@/components/callSentence";
import { ConfirmDialog } from "@/components/confirmDialog";
import { AgentName } from "@/components/console/agentMark";
import { PageTop } from "@/components/console/pageTop";
import { PageStack, Panel } from "@/components/console/panel";
import { ResultChip } from "@/components/console/resultChip";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { DiagnoseCards } from "@/components/improve/DiagnoseCards";
import { GiveCallersTimeCard } from "@/components/improve/GiveCallersTimeCard";
import { ScriptDraftLive } from "@/components/scriptDraft/ScriptDraftLive";
import {
  ANY_LENGTH_LABEL,
  FIELD,
  FIELD_LABEL,
  PRIMARY_BUTTON,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatDuration,
  formatIST,
  formatPhone,
} from "@/components/ui";
import { LINE_TEST_ANCHOR } from "@/lib/api/agentJobs";
import { useAgents } from "@/lib/api/agents";
import { DAYS, DAY_LABELS, useBusinessProfile } from "@/lib/api/businessProfile";
import { useCampaignNumbers } from "@/lib/api/campaigns";
import { useAiWithheld, useWriteAccess } from "@/lib/api/hooks";
import {
  isSavedNotLive,
  useAddLineSource,
  useArchiveInboundLine,
  useAssignLineNumber,
  useClearLineProposal,
  useInboundLine,
  useInboundLines,
  useLineAwaitsPutLive,
  useLineCalls,
  useLineTestCall,
  useLineTestCalls,
  useLineTestNumbers,
  usePublishInboundLine,
  useReloadInboundLine,
  useRequestLineScript,
  useRestoreLineScript,
  useSaveLineScript,
  useSetLineSources,
  useUpdateInboundLine,
  type InboundLine,
} from "@/lib/api/inboundLines";
import { todayOf, useInboundToday, useLineCallBack } from "@/lib/api/inboundToday";
import { useLeadSuggestions } from "@/lib/api/leadSuggestions";
import { EMPTY_SCRIPT, type CallScript } from "@/lib/api/script";
import { isScriptChangedElsewhere, useScriptVersions } from "@/lib/api/scriptVersions";
import { useClientRealm } from "@/lib/api/session";
import { useFromHere, useWayBack } from "@/lib/useWayBack";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { endingLabel } from "@/lib/callReview";
import { openWords } from "@/lib/clock";
import { languageLabel } from "@/lib/languageNames";
import { callResult } from "@/lib/resultTone";

import { RecordLoading } from "../ClientPageTop";
import { LeftOutNotice, lineWarningsOf } from "../agents/[agentId]/script/PipProposal";
import type { ShowPart } from "../agents/[agentId]/script/ScriptPartsEditor";
import type { PartKey } from "../agents/[agentId]/script/scriptDiff";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ChecksUnread, ScriptNeedsFix } from "@/components/scriptChecks/ScriptNeedsFix";
import { ScriptChangedElsewhere } from "@/components/scriptChecks/ScriptChangedElsewhere";
import {
  SHOW_FINDING_EVENT,
  findingWarnings,
  isScriptNeedsFix,
  useScriptChecks,
} from "@/lib/api/scriptChecks";
import { TestCallForm } from "../campaigns/CampaignBoosters";
import { CampaignTop } from "../campaigns/CampaignTop";
import { MATERIALS_TITLE, PURPOSE_TITLE, WRITE_AGAIN } from "../campaigns/CampaignWorkspace";
import { ScriptHead, stepCount } from "../campaigns/ScriptHead";
import { useTaskBox } from "../campaigns/taskBox";
import { JobNotes, lineNotesTakeEffect } from "../campaigns/CampaignNotes";
import { AnswersBeforeStart } from "../campaigns/AnswersBeforeStart";
import { FoldGroup, FoldSection, NOT_LOADED, openFold } from "../campaigns/FoldSection";
import { JobCallOutcomes } from "@/components/leadFields/CallOutcomesView";
import { JobAlerts } from "../campaigns/JobAlerts";
import { JobIntegrations } from "../campaigns/JobIntegrations";
import { TestCallRows } from "../campaigns/TestCallList";
import { GENERATE_LABEL, PipGenerateBand } from "../campaigns/PipGenerateBand";
import { jobBack } from "../campaigns/jobBack";
import { PipFailed, PipWriting } from "../campaigns/PipScriptStatus";
import { ScriptVersions, restoredToast } from "../campaigns/ScriptVersions";
import { SourcePicker, useChosenNames } from "../campaigns/SourcePicker";

import { NeedsYouMark } from "../calls/callColumns";
import { CallBackButton, LineTiles, MissedCallBackRow } from "./LineToday";
import { lineFacts } from "./lineFacts";
import { LineStatusPill, lineState } from "./lineStatus";
import { MAIN_TASK_MAX_CHARS } from "@/lib/textLimits";
import { useVerticalExamples } from "@/lib/useVerticalExamples";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { useCopilotSurface } from "@/lib/copilot/registry";
import { noFill } from "@/lib/copilot/types";
import { NOT_ACTIVATED_CODE } from "@/lib/api/numberProvisioning";
import { ApiProblem } from "@/lib/api/client";
import { useSwapFocus } from "@/lib/useSwapFocus";

// Drawn only while Pip's draft waits or the script is being edited: their own chunks.
const ProposalReview = dynamic(
  () => import("../agents/[agentId]/script/ProposalReview").then((m) => m.ProposalReview),
  { loading: () => <Skeleton rows={4} /> },
);
const RehearseDock = dynamic(
  () => import("../agents/[agentId]/script/RehearseDock").then((m) => m.RehearseDock),
  { loading: () => null },
);
const ScriptPartsEditor = dynamic(
  () => import("../agents/[agentId]/script/ScriptPartsEditor").then((m) => m.ScriptPartsEditor),
  { loading: () => <Skeleton rows={4} /> },
);

// A line answers calls, so it has no purpose for calling. It also places its agent's call-backs,
// which open with the script's line for calls it makes: offered only where one is written. It has
// no call flow canvas, so its steps and opening line are edited in Edit script.
const WITH_PLACED_OPENING: readonly PartKey[] = ["outbound_purpose"];
const OPENS_ANSWERING = ["opening_line"] as const;
const OPENS_BOTH_WAYS = ["opening_line", "outbound_opening_line"] as const;
const ANSWERS_ONLY: readonly PartKey[] = ["outbound_purpose", "outbound_opening_line"];

const NAME_MAX = 80;

export const VOICE_INFO = "The agent gives the line its voice. Changing it updates a live line at once.";
export const MAIN_TASK_INFO = "Write it in your own words, as much as you like. Pip writes the script from it.";
export const SOURCES_INFO =
  "Pip reads them when it writes the script. Anything you add here goes to Knowledge too, so every agent can use it.";
export const SCRIPT_INFO = "Pip writes it from what this line is for and its files and notes. Saving puts it live on this line.";
const SCRIPT_LOCKED = "You cannot change this line's script.";
export const NUMBERS_INFO = "A number answers with one line. Adding it here moves it from its old line.";
const ARCHIVE_BLOCKED = "Move its numbers to another line first.";
export const TEST_CALL_INFO = "It uses this line's saved script, so you hear what callers will. It works before the line has a number.";

type Props = { line: InboundLine; canWrite: boolean; refusal?: string };

export function InboundLineScreen({ slug, lineId }: { slug: string; lineId: string }) {
  const { session, href } = useClientRealm();
  const line = useInboundLine(session, lineId);
  const write = useWriteAccess(session, "org:manage", "change Inbound lines");
  // A test call rings a phone, the campaign test call's permission.
  const canTest = useWriteAccess(session, "leads:dispatch", "place test calls");
  const refusal = write.allowed ? undefined : (write.reason ?? undefined);
  const rename = useUpdateInboundLine(session, lineId);
  const renameFeedback = useActionFeedback(rename, { errorDisplay: "inline" });
  const publish = usePublishInboundLine(session, lineId);
  const publishFeedback = useActionFeedback(publish, { errorTitle: "Not live yet", successToast: "The line is live" });
  const refusedHere = useLineAwaitsPutLive(session, lineId);
  const awaitsPutLive = refusedHere || line.data?.awaits_put_live === true;
  const [renaming, setRenaming] = useState(0);
  // The same read as What it notes makes, for the chip on its folded row.
  const suggested = useLeadSuggestions(session, "line", lineId).query.data?.suggestions.length ?? 0;
  const from = useSearchParams().get("from");
  const list = { href: href(`/c/${slug}/inbound`), label: "All Inbound lines" };
  // The go-live guide sends the owner here to put the line live or give it a number.
  const wayBack = useWayBack();
  const back = wayBack ?? jobBack({
    from,
    agentId: line.data?.agent_id,
    agentName: line.data?.agent_name,
    list,
    agentHref: (id) => href(`/c/${slug}/agents/${id}`),
  });

  /*
   * This line, declared to the assistant. Without it Pip is told only that some Inbound page is
   * open, and answers about whichever agent it picks.
   */
  useCopilotSurface(
    line.data
      ? {
          route: `/c/${slug}/inbound/${lineId}`,
          title: line.data.name,
          realm: "client",
          fields: [],
          facts: lineFacts(line.data),
          apply: noFill,
        }
      : null,
  );

  if (line.isLoading) {
    return <RecordLoading list="inbound" />;
  }
  if (!line.data) {
    return (
      <PageStack>
        <PageTop back={back} title="Inbound line" />
        <Panel>
          <ProblemNotice
            what="This line did not load."
            error={line.error ?? new Error("This line did not load.")}
            onRetry={() => line.refetch()}
          />
        </Panel>
      </PageStack>
    );
  }
  const data = line.data;
  const props: Props = { line: data, canWrite: write.allowed, refusal };

  return (
    <PageStack>
      <CampaignTop />
      <PageTop
        back={back}
        title={data.name}
        titleControl={
          <InlineEdit
            value={data.name}
            label="Line name"
            textClassName="text-title sm:text-[1.75rem] sm:leading-9 font-medium"
            maxLength={NAME_MAX}
            wrap
            quiet
            begin={renaming}
            disabled={!write.allowed}
            status={renameFeedback.status}
            errorMessage={problemToast(rename.error, "Could not save that name").description}
            validate={(next) => (next.trim() ? null : "Give the line a name.")}
            onSave={(name) => renameFeedback.run({ name })}
          />
        }
        status={
          // On a phone the name's box takes the line while it is typed in, so its state waits.
          <span className="max-sm:[header:has(h1_form)_&]:hidden">
            <LineStatusPill line={data} />
          </span>
        }
        summary={
          <span className="flex flex-wrap items-center gap-x-3 gap-y-0.5">
            <Link href={href(`/c/${slug}/agents/${data.agent_id}`)} className="min-w-0 rounded-sm hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:relative touch:after:absolute touch:after:-inset-y-4 touch:after:inset-x-0 touch:after:content-['']">
              <AgentName id={data.agent_id} name={data.agent_name} />
            </Link>
            <span className="tabular-nums">{numbersWords(data)}</span>
          </span>
        }
        actions={
          <>
            <LineCallBack slug={slug} lineId={data.id} />
            {lineState(data) === "not_live" || awaitsPutLive ? (
              <ActionButton
                status={publishFeedback.status}
                pendingLabel="Putting it live…"
                successLabel="Live"
                disabled={!write.allowed}
                title={refusal}
                onClick={() => publishFeedback.run(undefined)}
              >
                Put it live
              </ActionButton>
            ) : wayBack && data.live ? (
              <Link href={wayBack.href} className={PRIMARY_BUTTON}>
                {wayBack.onward}
              </Link>
            ) : null}
            <LineMenu {...props} slug={slug} onRename={() => setRenaming((n) => n + 1)} />
          </>
        }
      />
      <Panel className="space-y-3 empty:hidden">
        <RestrictionNote reason={write.reason} />
        <ReadAgainFailed what="This line did not load again." read={line} />
        {isScriptNeedsFix(publish.error) && (
          <ScriptNeedsFix holder={{ kind: "line", id: data.id }} canWrite={write.allowed} refusal={refusal} />
        )}
      </Panel>

      <LineTiles slug={slug} lineId={data.id} />

      {/* The same rows as a campaign's page, with its colours and memory. The one button that opens or
          folds them all stands under them: over them are the figures, with no row of tabs to be level with. */}
      <div
        onClickCapture={openNamedRow}
        className="[--scroll-ground:var(--surface)] sm:[&>div>button]:static! sm:[&>div>button]:order-last sm:[&>div>button]:mt-3 sm:[&>div>button]:self-end"
      >
        <FoldGroup rows>
          <MainTaskSection {...props} />
          <SourcesSection {...props} />
          <ScriptSection {...props} />
          <VoiceSection {...props} />
          <AnswersBeforeStart slug={slug} />
          <JobNotes
            kind="line"
            jobId={data.id}
            canWrite={write.allowed}
            refusal={refusal}
            takeEffect={lineNotesTakeEffect}
            aside={suggested > 0 ? (suggested === 1 ? "1 suggestion" : `${suggested} suggestions`) : undefined}
          />
          <JobCallOutcomes kind="line" jobId={data.id} canWrite={write.allowed} />
          <JobIntegrations kind="line" jobId={data.id} jobName={data.name} />
          <JobAlerts kind="line" jobId={data.id} />
          <OutsideHoursSection slug={slug} lineId={data.id} />
          <NumbersSection
            {...props}
            putLive={() => publishFeedback.run(undefined)}
            puttingLive={publish.isPending}
          />
          <TestCallSection line={data} slug={slug} canWrite={canTest.allowed} refusal={canTest.reason ?? undefined} />
          <CallsSection line={data} slug={slug} />
          <FoldSection
            id="line-improve"
            title="Improve"
            tone="results"
            hint="Where its calls lose people, and the fixes."
            value="Where its calls lose people"
          >
            {/* The fold is a card itself, so a hairline stands over each of these instead of a frame. */}
            <div className="grid grid-cols-1 gap-x-8 gap-y-5 page-lg:grid-cols-2 [&>*]:border-t [&>*]:border-line [&>*]:pt-4 touch:[&>*:last-child]:-mb-2.5 [&>*:first-child]:border-t-0 [&>*:first-child]:pt-0 page-lg:[&>*:nth-child(2)]:border-t-0 page-lg:[&>*:nth-child(2)]:pt-0 [&>section>*]:rounded-none! [&>section>*]:border-0! [&>section>*]:p-0! [&>section>*]:shadow-none!">
              <DiagnoseCards slug={slug} holder={{ kind: "inbound_line", id: data.id }} canWrite={write.allowed} refusal={refusal} />
              <GiveCallersTimeCard slug={slug} holder={{ kind: "inbound_line", id: data.id }} canWrite={write.allowed} refusal={refusal} />
            </div>
          </FoldSection>
        </FoldGroup>
      </div>
    </PageStack>
  );
}

/** The numbers it answers, for the line under its name. */
function numbersWords(line: InboundLine): string {
  return line.numbers.map((n) => formatPhone(n.e164)).join(", ") || "No number yet";
}

/** A link on this page to one of its rows ("Write the script") opens the row it jumps to. */
function openNamedRow(event: MouseEvent<HTMLElement>): void {
  const link = event.target instanceof Element ? event.target.closest("a[href]") : null;
  if (!(link instanceof HTMLAnchorElement) || !link.hash) return;
  if (link.pathname === window.location.pathname) openFold(link.hash.slice(1));
}

function VoiceSection({ line, canWrite, refusal }: Props) {
  const { session } = useClientRealm();
  const agents = useAgents(session);
  const update = useUpdateInboundLine(session, line.id);
  const feedback = useActionFeedback(update, { errorDisplay: "inline", successToast: "Agent changed" });
  const awaitsPutLive = useLineAwaitsPutLive(session, line.id);
  const offered = (agents.data ?? []).filter((agent) => agent.status !== "archived" || agent.id === line.agent_id);
  return (
    <FoldSection
      id="line-voice"
      title="Agent"
      tone="agent"
      hint="Which agent answers on this line."
      info={VOICE_INFO}
      value={<AgentName id={line.agent_id} name={line.agent_name} className="[&>span:last-child]:truncate" />}
      done
    >
      {agents.isLoading ? (
        <Skeleton rows={1} label="Loading your agents" />
      ) : !agents.data ? (
        <ProblemNotice what="Your agents did not load." error={agents.error ?? new Error("Your agents did not load.")} onRetry={() => agents.refetch()} />
      ) : (
        <div className="flex flex-col gap-2">
          <label className={FIELD_LABEL} htmlFor={`${line.id}-voice`}>
            Agent
          </label>
          <select
            id={`${line.id}-voice`}
            className={`${FIELD} w-full sm:w-80`}
            value={(update.isPending ? update.variables?.agent_id : null) ?? line.agent_id}
            disabled={!canWrite || update.isPending}
            title={refusal}
            onChange={(event) => feedback.run({ agent_id: event.target.value })}
          >
            {offered.map((agent) => (
              <option key={agent.id} value={agent.id}>
                {agent.name}
              </option>
            ))}
          </select>
          <p role="status" className="text-meta text-ink-muted empty:hidden">
            {update.isPending ? "Saving…" : null}
          </p>
          {update.error != null && (awaitsPutLive || !isSavedNotLive(update.error)) && (
            <ProblemNotice error={update.error} />
          )}
        </div>
      )}
    </FoldSection>
  );
}

function MainTaskSection({ line, canWrite, refusal }: Props) {
  const { session } = useClientRealm();
  // What a good call does for THIS business (its written copy), a neutral goal before.
  const placeholder = `For example: ${useVerticalExamples().callGoal}`;
  const { editing, setEditing, text, setText, reset } = useTaskBox(line.main_task);
  const save = useUpdateInboundLine(session, line.id);
  useActionFeedback(save, { errorDisplay: "inline", successToast: "Goal saved" });
  const { ref: editButton, arrive } = useArrivalFocus<HTMLButtonElement>();
  const dirty = text.trim() !== line.main_task.trim();
  useUnsavedGuard(editing && dirty);
  const cancel = () => {
    reset();
    save.reset();
  };
  return (
    <FoldSection
      id="line-main-task"
      title={PURPOSE_TITLE}
      tone="task"
      hint="What should this line do for callers?"
      info={MAIN_TASK_INFO}
      value={line.main_task.trim() || "Not said yet"}
      done={line.main_task.trim() !== ""}
      // The first thing a new line needs.
      defaultOpen={line.main_task.trim() === ""}
    >
      {editing ? (
        <>
          <label htmlFor={`${line.id}-main-task`} className={FIELD_LABEL}>
            {PURPOSE_TITLE}
          </label>
          <textarea
            id={`${line.id}-main-task`}
            className={`${FIELD} min-h-36 resize-y`}
            value={text}
            maxLength={MAIN_TASK_MAX_CHARS}
            disabled={!canWrite}
            title={refusal}
            placeholder={placeholder}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <ActionButton
              variant="primary-sm"
              status={save.isPending ? "pending" : "idle"}
              pendingLabel="Saving…"
              disabled={!canWrite || !text.trim() || !dirty}
              title={refusal}
              onClick={() =>
                save.mutate(
                  { main_task: text },
                  {
                    onSuccess: () => {
                      setEditing(false);
                      // Save has gone with the box, so the keyboard goes on to the button that opens it again.
                      arrive();
                    },
                  },
                )
              }
            >
              Save
            </ActionButton>
            {line.main_task.trim() !== "" && (
              <ActionButton variant="secondary-sm" disabled={save.isPending} onClick={cancel}>
                Cancel
              </ActionButton>
            )}
          </div>
          {save.error != null && (
            <div className="mt-2">
              <ProblemNotice error={save.error} />
            </div>
          )}
        </>
      ) : (
        <>
          <ExpandableText
            lines={6}
            moreLabel="Show more"
            lessLabel="Show less"
            className="text-body text-ink"
            textClassName="whitespace-pre-wrap [overflow-wrap:anywhere]"
          >
            {line.main_task}
          </ExpandableText>
          <button
            ref={editButton}
            type="button"
            className={`${SECONDARY_BUTTON_SM} mt-3`}
            disabled={!canWrite}
            title={refusal}
            onClick={() => {
              reset();
              save.reset();
              setEditing(true);
            }}
          >
            Edit
          </button>
        </>
      )}
    </FoldSection>
  );
}

function SourcesSection({ line, canWrite, refusal }: Props) {
  const { session } = useClientRealm();
  const save = useSetLineSources(session, line.id);
  const add = useAddLineSource(session, line.id);
  useActionFeedback(save, { errorDisplay: "inline", successToast: "Files and notes saved" });
  useActionFeedback(add, { errorDisplay: "inline", successToast: "Added and picked" });
  const names = useChosenNames(line.source_ids);

  return (
    <FoldSection
      id="line-sources"
      title={MATERIALS_TITLE}
      tone="materials"
      hint="What Pip reads to write this line's script."
      info={SOURCES_INFO}
      value={names === null ? undefined : names.length > 0 ? names.join(", ") : "None picked"}
      done={names !== null && names.length > 0}
    >
      <RowCards>
        <SourcePicker
          saved={line.source_ids}
          legend="Files and notes for this line"
          canWrite={canWrite}
          refusal={refusal}
          save={save}
          add={add}
        />
      </RowCards>
    </FoldSection>
  );
}

function ScriptSection({ line, canWrite, refusal }: Props) {
  const { session } = useClientRealm();
  const clear = useClearLineProposal(session, line.id);
  const save = useSaveLineScript(session, line.id);
  const ask = useRequestLineScript(session, line.id);
  const withheld = useAiWithheld(session);
  const awaitsPutLive = useLineAwaitsPutLive(session, line.id);
  const stopFeedback = useActionFeedback(clear, { errorTitle: "Could not stop Pip" });
  const askFeedback = useActionFeedback(ask, { errorDisplay: "inline" });
  useActionFeedback(save, { errorDisplay: "inline", successToast: "Saved and live" });
  const restore = useRestoreLineScript(session, line.id);
  const restoreFeedback = useActionFeedback(restore, { errorDisplay: "inline", successToast: restoredToast });
  const versions = useScriptVersions(session, { kind: "line", id: line.id }, line.script, line.script != null);
  const reload = useReloadInboundLine(session, line.id);
  const [editing, setEditing] = useState(false);
  // The version Edit script opened, which its Save sends back: a refetch while the owner edits
  // must not move it, or a save landed meanwhile would be written over.
  const [openedVersion, setOpenedVersion] = useState(line.version);
  const openEditor = () => {
    setOpenedVersion(line.version);
    setEditing(true);
  };
  //: The draft the owner chose to review part by part instead of in the live view.
  const [reviewing, setReviewing] = useState<string | null>(null);
  const editButton = useRef<HTMLButtonElement>(null);
  const proposal = line.proposal;
  const script = line.script;

  const hasTask = line.main_task.trim() !== "";
  // The saved script's checks, each on its line in Edit script (`script_gate`).
  const checks = useScriptChecks(session, { kind: "line", id: line.id }, script);
  const warnings = useMemo(
    () => (checks.isSuccess ? findingWarnings(checks.data.findings) : []),
    [checks.isSuccess, checks.data],
  );
  // "Show me" from a refusal: open Edit script on the flagged part, which scrolls to its line.
  const [showing, setShowing] = useState<ShowPart | null>(null);
  const openPart = (part: PartKey) => {
    openEditor();
    setShowing({ stageId: null, part });
  };
  const [versionsOpen, setVersionsOpen] = useState(false);
  // "Show me", and a draft Pip starts from its own panel, open the row they are in.
  const [reveal, setReveal] = useState(0);
  const lastProposal = useRef(proposal?.id);
  useEffect(() => {
    if (proposal?.id && proposal.id !== lastProposal.current) setReveal((n) => n + 1);
    lastProposal.current = proposal?.id;
  }, [proposal?.id]);
  // Unsaved words in Edit script: it is not taken away while it holds some.
  const [editorDirty, setEditorDirty] = useState(false);
  useEffect(() => {
    const show = (event: Event) => {
      setReveal((n) => n + 1);
      if (!script) return;
      setOpenedVersion(line.version);
      setEditing(true);
      setShowing({ stageId: (event as CustomEvent<{ stageId: string | null }>).detail?.stageId ?? null });
    };
    window.addEventListener(SHOW_FINDING_EVENT, show);
    return () => window.removeEventListener(SHOW_FINDING_EVENT, show);
  }, [script, line.version]);

  const closeEditor = () => {
    setEditing(false);
    setShowing(null);
    window.requestAnimationFrame(() => {
      const section = document.getElementById("line-script");
      if (section && section.getBoundingClientRect().top < 0) section.scrollIntoView({ block: "start" });
      editButton.current?.focus({ preventScroll: true });
    });
  };
  // A kept, discarded or stopped draft takes a long view off the page, so the section is brought
  // back into view once the line is read again without it.
  // A failed try leaves the script open to editing, so putting its notice away closes nothing.
  const lastDraft = useRef(proposal?.status);
  useEffect(() => {
    if (lastDraft.current && !proposal && !(editing && (editorDirty || lastDraft.current === "failed"))) closeEditor();
    lastDraft.current = proposal?.status;
  });
  // The draft kept is settled by the same save (`proposal_id`), so nothing is cleared after.
  // A reviewed draft is kept over the script shown beside it, so it sends that version. A part
  // saved in the editor closes by itself and leaves the list of parts open.
  const keep = (next: CallScript, editedFrom: CallScript, proposalId?: string) =>
    save.mutate({ script: next, editedFrom, proposalId, expectedVersion: proposalId ? line.version : openedVersion });
  const reloadScript = async () => {
    save.reset();
    setEditing(false);
    setShowing(null);
    await reload();
  };

  // A refused save is said where it was pressed: in the open part, or beside the review's button.
  // Its retry after "Saved, but not live yet" is the header's Put it live; once that went
  // through, the refusal is no longer true.
  const saveRefusal =
    save.error == null || (!awaitsPutLive && isSavedNotLive(save.error)) ? undefined : isScriptChangedElsewhere(save.error) ? (
      <ScriptChangedElsewhere error={save.error} onReload={reloadScript} />
    ) : isScriptNeedsFix(save.error) ? (
      <ScriptNeedsFix holder={{ kind: "line", id: line.id }} canWrite={canWrite} refusal={refusal} quiet={editing} />
    ) : (
      <ProblemNotice error={save.error} />
    );

  const reason = hasTask ? undefined : "Save the goal first.";

  // Pip's written draft, part by part: what the live view falls back to, and what "Review
  // part by part" opens in its place.
  const readyReview =
    proposal?.status === "ready" && proposal.script ? (
      <div className="py-2">
        <ProposalReview
          key={proposal.id}
          live
          openedByHand={reviewing === proposal.id}
          refusal={saveRefusal}
          current={script ?? EMPTY_SCRIPT}
          base={proposal.base_script ?? EMPTY_SCRIPT}
          proposal={proposal.script}
          notes={proposal.why}
          warnings={lineWarningsOf(proposal.left_out)}
          pending={save.isPending ? "apply" : clear.isPending ? "discard" : null}
          onApply={(next) => keep(next, script ?? EMPTY_SCRIPT, proposal.id)}
          onDiscard={() => stopFeedback.run(proposal.id)}
        >
          {proposal.fixes && (
            <p className="text-sm text-ink [overflow-wrap:anywhere]">Written to fix a mistake on calls: {proposal.fixes}.</p>
          )}
          {proposal.disclosure && <p className="text-meta text-ink-muted">{proposal.disclosure}</p>}
          {proposal.left_out.length > 0 && <LeftOutNotice parts={proposal.left_out} />}
        </ProposalReview>
      </div>
    ) : null;
  // A failed try changed nothing, so the script callers hear stays, with its buttons, under the notice.
  const undecided = proposal != null && proposal.status !== "failed";
  const liveDraft =
    proposal != null && (proposal.status === "drafting" || readyReview !== null) && reviewing !== proposal.id;

  const steps = script ? stepCount(script) : 0;
  const language = line.call_languages?.[0];
  const writing = proposal?.status === "drafting";
  // A script to read, and nothing of Pip's or the owner's standing in its place.
  const reading = script != null && !undecided && !editing;
  // While Pip writes, its progress stands here instead, then its script to review. After a
  // failed try the notice below says why and holds the one Try again.
  const band = proposal == null && (
    <PipGenerateBand
      onGenerate={() => askFeedback.run(undefined)}
      busy={ask.isPending}
      disabled={!canWrite || withheld !== null || !hasTask}
      reason={reason}
      refusal={withheld ?? refusal}
      {...(script ? WRITE_AGAIN : { label: GENERATE_LABEL })}
      again={script != null}
      inline
      plain={!reading}
    />
  );
  const draftWaits = undecided && !writing ? "Draft to check" : undefined;
  return (
    <FoldSection
      id="line-script"
      title="Script"
      tone="script"
      hint="What the agent says on this line."
      info={SCRIPT_INFO}
      reveal={reveal}
      value={
        writing
          ? "Pip is writing…"
          : script
            ? [language ? languageLabel(language) : null, `${steps} ${steps === 1 ? "step" : "steps"}`].filter(Boolean).join(", ")
            : "Not written yet"
      }
      aside={draftWaits}
      done={script != null && proposal == null}
      // What comes after the goal; and a draft of Pip's is never left behind a fold.
      defaultOpen={(hasTask && script == null) || proposal != null}
    >
      <div className="mb-4 space-y-2 empty:hidden">
        {reading ? null : (
          <>
            {band}
            {ask.error != null && <ProblemNotice error={ask.error} />}
          </>
        )}
      </div>

      {saveRefusal && !editing && !readyReview && <div className="mb-3">{saveRefusal}</div>}

      {/* PIP WRITING, LIVE, then its changes with Keep or Discard: the same view as the Pip
          panel. Without the draft stream, the page keeps its own line and review. */}
      {proposal && liveDraft && (
        <div>
          <ScriptDraftLive
            key={proposal.id}
            session={session}
            holder={{ kind: "inbound_line", id: line.id }}
            proposalId={proposal.id}
            toastOutcome
            refusal={canWrite ? null : (refusal ?? SCRIPT_LOCKED)}
            fallback={
              proposal.status === "drafting" ? (
                <PipWriting proposal={proposal} stopping={clear.isPending} onStop={() => stopFeedback.run(proposal.id)} />
              ) : (
                readyReview
              )
            }
            extra={
              readyReview ? (
                <button type="button" className={TEXT_ACTION} onClick={() => setReviewing(proposal.id)}>
                  Review part by part
                </button>
              ) : null
            }
          />
        </div>
      )}

      {proposal?.status === "failed" && (
        <div className="mb-4 last:mb-0">
          <PipFailed
            proposal={proposal}
            canWrite={canWrite && withheld === null}
            retrying={ask.isPending}
            dismissing={clear.isPending}
            onRetry={() => askFeedback.run(undefined)}
            onDismiss={() => stopFeedback.run(proposal.id)}
          />
        </div>
      )}

      {proposal && !liveDraft && readyReview}

      {editing && (editorDirty || !undecided) && (
        <div>
          {checks.isError && <ChecksUnread onRetry={() => void checks.refetch()} />}
          <ScriptPartsEditor
            script={script ?? EMPTY_SCRIPT}
            leaveOut={script?.outbound_opening_line ? WITH_PLACED_OPENING : ANSWERS_ONLY}
            warnings={warnings}
            show={showing}
            saving={save.isPending}
            refusal={saveRefusal}
            onOpenPart={() => {
              setOpenedVersion(line.version);
              save.reset();
            }}
            onSave={(next, from) => keep(next, from)}
            onDirty={setEditorDirty}
            onClose={closeEditor}
          />
        </div>
      )}

      {(reading || (!undecided && !editing && hasTask && !proposal)) && (
        <div>
          {script ? (
            <>
              <ScriptHead
                agent={{ id: line.agent_id, name: line.agent_name }}
                script={script}
                // A line may be answered by a "both" agent, whose placed-call line is real (D-920).
                openings={script.outbound_opening_line?.trim() ? OPENS_BOTH_WAYS : OPENS_ANSWERING}
                onOpening={canWrite ? openPart : undefined}
                onGoal={canWrite ? () => openPart("goal") : undefined}
                onFacts={canWrite ? () => openPart("faqs") : undefined}
                onAnswers={canWrite ? () => openPart("objections") : undefined}
                actions={
                  <>
                    <button
                      ref={editButton}
                      type="button"
                      className={SECONDARY_BUTTON_SM}
                      disabled={!canWrite}
                      title={refusal}
                      onClick={openEditor}
                    >
                      Edit script
                    </button>
                    <RehearseDock
                      session={session}
                      holder={{ kind: "line", id: line.id }}
                      script={script}
                      canWrite={canWrite}
                      refusal={refusal}
                      onFix={(instruction) => askFeedback.run({ instruction })}
                      phoneMenu={versions.data !== undefined && versions.data.versions.length > 1 ? [{ id: "versions", label: "Versions", onSelect: () => setVersionsOpen(true) }] : []}
                    />
                    <ScriptVersions
                      versions={versions.data}
                      noun="script"
                      readOnly={!canWrite}
                      dirty={false}
                      list={{ open: versionsOpen, onOpenChange: setVersionsOpen, phoneMenu: true }}
                      restore={restoreFeedback}
                      onRestore={(input) => restore.mutateAsync(input)}
                    />
                  </>
                }
              />
              {band || ask.error != null ? (
                <div data-place="evening" className="mt-3 space-y-3 rounded-xl bg-(--place-tint)/45 p-4 [&>section]:border-0 [&>section]:p-0">
                  {band}
                  {ask.error != null && <ProblemNotice error={ask.error} />}
                </div>
              ) : null}
              {line.published_at && <p className="mt-3 text-meta text-ink-muted">Live since {formatIST(line.published_at)}</p>}
              {versions.isError && versions.data === undefined && (
                <div className="mt-3">
                  <ProblemNotice what="The saved versions did not load." error={versions.error} onRetry={() => void versions.refetch()} />
                </div>
              )}
            </>
          ) : hasTask ? (
            <p className="text-body text-ink-muted">{`No script yet. Press ${GENERATE_LABEL} above.`}</p>
          ) : null}
        </div>
      )}
    </FoldSection>
  );
}

/**
 * The one button for whoever is still waiting. Nothing while today's read is in flight or after it
 * failed: the figures under it (`LineTiles`) say the read did not load.
 */
function LineCallBack({ slug, lineId }: { slug: string; lineId: string }) {
  const { session } = useClientRealm();
  const today = useInboundToday(session);
  if (today.isPending || today.isError) return null;
  const line = todayOf(today.data, lineId);
  return line ? <CallBackButton slug={slug} lineId={lineId} waiting={line.waiting} /> : null;
}

type DayHours = NonNullable<ReturnType<typeof useBusinessProfile>["data"]>["hours"][number];

/** "Monday to Saturday", "Monday and Friday", from days in week order. */
function daysWords(days: readonly (typeof DAYS)[number][]): string {
  const at = days.map((day) => DAYS.indexOf(day));
  const names = days.map((day) => DAY_LABELS[day]);
  if (days.length > 2 && at.every((n, i) => i === 0 || n === at[i - 1]! + 1)) return `${names[0]} to ${names.at(-1)}`;
  return names.length < 2 ? names.join("") : `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** The week in a sentence: the days that keep the same hours together, then those closed or not set. */
export function OpeningHours({ hours }: { hours: readonly DayHours[] }) {
  if (hours.length === 0) return <>No opening hours set yet</>;
  const byDay = new Map(hours.map((day) => [day.day, day]));
  const open = new Map<string, (typeof DAYS)[number][]>();
  const closed: (typeof DAYS)[number][] = [];
  const unset: (typeof DAYS)[number][] = [];
  for (const day of DAYS) {
    const entry = byDay.get(day);
    if (!entry) unset.push(day);
    else if (entry.closed) closed.push(day);
    else {
      const when = openWords({ ...entry, opens: entry.opens ?? "?", closes: entry.closes ?? "?" });
      open.set(when, [...(open.get(when) ?? []), day]);
    }
  }
  const isOrAre = (days: readonly unknown[]) => (days.length === 1 ? "is" : "are");
  return (
    <>
      {open.size === 0 ? "Closed on every day set" : "Open "}
      {[...open].map(([when, days], index) => (
        <Fragment key={when}>
          {index > 0 ? "; " : null}
          <b className="font-semibold">{`${daysWords(days)}, ${when}`}</b>
        </Fragment>
      ))}
      {closed.length > 0 && open.size > 0 ? (
        <span className="mt-0.5 block text-meta text-ink-muted">{`${daysWords(closed)} ${isOrAre(closed)} closed`}</span>
      ) : null}
      {unset.length > 0 ? (
        <span className="mt-0.5 block text-meta text-ink-muted">
          {unset.length > 3 ? "Other days are not set" : `${daysWords(unset)} ${isOrAre(unset)} not set`}
        </span>
      ) : null}
    </>
  );
}

function OutsideHoursSection({ slug, lineId }: { slug: string; lineId: string }) {
  const { session, href } = useClientRealm();
  const profile = useBusinessProfile(session);
  const hours = profile.data?.hours ?? [];
  const callBack = useLineCallBack(session, lineId).data;
  const rings = callBack && (callBack.state === "on" || callBack.state === "covered");
  return (
    <FoldSection
      id="line-hours"
      title="Outside hours"
      tone="settings"
      icon={Clock}
      hint="Your opening hours, and calling back missed callers."
      value={callBack ? (rings ? "Missed callers are called back" : "Missed callers are not called back") : undefined}
      done={rings === true}
    >
      <RowCards>
        <SentenceList label="Outside hours">
          <SentenceRow
            icon={CalendarDays}
            place="evening"
            plain
            end={
              <Link href={href(`/c/${slug}/settings/business`)} className={`${TEXT_ACTION} mx-0 -mr-2`}>
                {hours.length === 0 && profile.data ? "Set them" : "Change"}
                <span className="sr-only">: opening hours</span>
              </Link>
            }
          >
            {profile.isLoading ? (
              <Skeleton rows={1} label="Loading your opening hours" />
            ) : !profile.data ? (
              <ProblemNotice what="Your opening hours did not load." error={profile.error ?? new Error("Your opening hours did not load.")} onRetry={() => profile.refetch()} />
            ) : (
              <OpeningHours hours={hours} />
            )}
          </SentenceRow>
          <MissedCallBackRow slug={slug} lineId={lineId} />
        </SentenceList>
      </RowCards>
    </FoldSection>
  );
}

/**
 * A number on a line that is not live answers nobody (D-1019 D3): only a live line holds
 * what answers it, so each number says so and the section offers the one move that fixes
 * it. Putting the line live is the owner's press, never done for them. A live line in the
 * voice of an agent that is not taking calls answers nobody either, and says which agent.
 */
function NumbersSection({
  line,
  canWrite,
  refusal,
  putLive,
  puttingLive,
}: Props & { putLive: () => void; puttingLive: boolean }) {
  const { session, href } = useClientRealm();
  const from = useFromHere();
  const numbers = useCampaignNumbers(session);
  const lines = useInboundLines(session);
  // A live line's numbers are answered only while its voice is taking calls
  // (`agents/service.route_line_numbers`): switched off, they ring nothing.
  const voice = useAgents(session).data?.find((agent) => agent.id === line.agent_id);
  const voiceOff = voice !== undefined && voice.status !== "live";
  const answering = line.live && !voiceOff;
  const assign = useAssignLineNumber(session, line.id);
  // Kept from the press: once the move is made, the lines no longer say where the number was.
  const cameFrom = useRef<string | undefined>(undefined);
  const feedback = useActionFeedback(assign, {
    errorDisplay: "inline",
    successToast: () => (cameFrom.current ? `Moved here from ${cameFrom.current}` : "Number added"),
  });
  const [adding, setAdding] = useState(false);
  const [numberId, setNumberId] = useState("");

  const { opener, form } = useSwapFocus<HTMLDivElement>(adding);
  const onThisLine = new Set(line.numbers.map((n) => n.id));
  // A live line still misses calls to a number our calls do not run on (an old one, or one being
  // set up): only the account's number list knows (`NumberOut.answerable`). Not judged while it
  // is being read again, which every put-live asks for.
  const unreached = new Set(
    answering && !numbers.isFetching ? (numbers.data ?? []).filter((n) => !n.answerable).map((n) => n.id) : [],
  );
  const someUnreached = line.numbers.some((n) => unreached.has(n.id));
  const wrong = line.numbers.length === 0 ? "No number yet" : !answering || someUnreached ? "Not answering" : undefined;
  // Which line each number answers with now, so the picker can say what a move takes from.
  const lineOf = new Map<string, string>();
  if (lines.data) {
    for (const other of lines.data) {
      for (const n of other.numbers) lineOf.set(n.id, other.name);
    }
  }
  // One calls still run on comes before one left on a platform they do not (`places_calls`), so the
  // picked one is never the number a business is leaving.
  const offered = (numbers.data ?? [])
    .filter((n) => !onThisLine.has(n.id))
    .sort((a, b) => Number(b.places_calls) - Number(a.places_calls));
  const chosen = offered.find((n) => n.id === numberId)?.id ?? offered[0]?.id ?? "";
  const movesFrom = chosen ? lineOf.get(chosen) : undefined;
  // The answer was lost and the number moved all the same: the form has nothing left to ask.
  const landed = assign.error != null && assign.variables !== undefined && onThisLine.has(assign.variables);
  useEffect(() => {
    if (!landed) return;
    assign.reset();
    setAdding(false);
    setNumberId("");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `assign` is a new object every render
  }, [landed]);

  return (
    <FoldSection
      id="line-numbers"
      title="Numbers"
      tone="people"
      icon={Phone}
      hint="The numbers that answer with this line."
      info={NUMBERS_INFO}
      value={line.numbers.length > 0 ? numbersWords(line) : "None"}
      aside={wrong}
      done={wrong === undefined}
    >
      <div className="space-y-4">
        {line.numbers.length === 0 ? (
          <p className="text-body text-ink-muted">No number yet. Callers cannot reach this line.</p>
        ) : (
          <ul className="-mt-2.5 divide-y divide-line border-b border-line">
            {line.numbers.map((n) => (
              <li key={n.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5 text-body text-ink">
                <span className="tabular-nums">{formatPhone(n.e164)}</span>
                {(!answering || unreached.has(n.id)) && <StatusPill tone="warn">Not answering</StatusPill>}
              </li>
            ))}
          </ul>
        )}

        {someUnreached && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-body text-ink-muted">Some calls do not reach this line yet.</p>
            <Link href={from(href(`/c/${session.orgSlug}/phone-number`))} className={SECONDARY_BUTTON_SM}>
              Check your numbers
            </Link>
          </div>
        )}

        {line.live && voiceOff && line.numbers.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            <p className="text-body text-ink-muted [overflow-wrap:anywhere]">
              {voice.name} is not taking calls, so callers hear nothing.
            </p>
            <Link href={href(`/c/${session.orgSlug}/agents/${voice.id}`)} className={`${SECONDARY_BUTTON_SM} ${ANY_LENGTH_LABEL}`}>
              Open {voice.name}
            </Link>
          </div>
        )}

        {!line.live && line.numbers.length > 0 && (
          <div className="flex flex-wrap items-center gap-3">
            {line.script ? (
              <>
                <p className="text-body text-ink-muted">Callers hear nothing until this line is live.</p>
                <button
                  type="button"
                  className={SECONDARY_BUTTON_SM}
                  disabled={!canWrite || puttingLive}
                  title={refusal}
                  onClick={putLive}
                >
                  {puttingLive ? "Putting it live…" : "Put this line live"}
                </button>
              </>
            ) : (
              <>
                <p className="text-body text-ink-muted">Write the script, then put this line live.</p>
                <a href="#line-script" className={SECONDARY_BUTTON_SM}>
                  Write the script
                </a>
              </>
            )}
          </div>
        )}

        {!adding ? (
          <button
            ref={opener}
            type="button"
            className={SECONDARY_BUTTON_SM}
            disabled={!canWrite}
            title={refusal}
            onClick={() => setAdding(true)}
          >
            Add a number
          </button>
        ) : (
          <div ref={form}>
            {numbers.isLoading || lines.isLoading ? (
              <Skeleton rows={1} label="Loading your numbers" />
            ) : !numbers.data ? (
              <ProblemNotice what="Your numbers did not load." error={numbers.error ?? new Error("Your numbers did not load.")} onRetry={() => numbers.refetch()} />
            ) : !lines.data ? (
              // Without the lines we cannot say which line a number moves from.
              <ProblemNotice what="Your lines did not load." error={lines.error ?? new Error("Your lines did not load.")} onRetry={() => lines.refetch()} />
            ) : offered.length === 0 ? (
              <div className="flex flex-wrap items-center gap-3">
                <p className="text-body text-ink-muted">No other number to add.</p>
                <button type="button" className={SECONDARY_BUTTON_SM} onClick={() => setAdding(false)}>
                  Close
                </button>
              </div>
            ) : (
              <div className="space-y-2">
                <label className={FIELD_LABEL} htmlFor={`${line.id}-add-number`}>
                  Number to add
                </label>
                <select
                  id={`${line.id}-add-number`}
                  className={`${FIELD} max-w-md`}
                  value={chosen}
                  disabled={assign.isPending}
                  onChange={(event) => setNumberId(event.target.value)}
                >
                  {offered.map((n) => (
                    <option key={n.id} value={n.id}>
                      {formatPhone(n.e164)}
                      {lineOf.has(n.id) ? ` (now on ${lineOf.get(n.id)})` : ""}
                    </option>
                  ))}
                </select>
                {movesFrom && (
                  <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">It moves from {movesFrom}.</p>
                )}
                <div className="flex flex-wrap gap-2">
                  <ActionButton
                    variant="secondary-sm"
                    status={assign.isPending ? "pending" : "idle"}
                    pendingLabel="Adding…"
                    disabled={!canWrite || !chosen}
                    title={refusal}
                    onClick={() => {
                      cameFrom.current = movesFrom;
                      assign.mutate(chosen, {
                        onSuccess: () => {
                          setAdding(false);
                          setNumberId("");
                        },
                      });
                    }}
                  >
                    {movesFrom ? "Move it here" : "Add it"}
                  </ActionButton>
                  <ActionButton
                    variant="secondary-sm"
                    disabled={assign.isPending}
                    onClick={() => {
                      assign.reset();
                      setAdding(false);
                    }}
                  >
                    Cancel
                  </ActionButton>
                </div>
                {feedback.error != null && <ProblemNotice error={feedback.error} />}
                {feedback.error instanceof ApiProblem && feedback.error.code === NOT_ACTIVATED_CODE && (
                  <Link href={from(href(`/c/${session.orgSlug}/verify-business`))} className={SECONDARY_BUTTON_SM}>
                    Verify your business
                  </Link>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </FoldSection>
  );
}

/** The line rings the owner's phone, as a caller would hear it; a draft line too. */
function TestCallSection({
  line,
  slug,
  canWrite,
  refusal,
}: {
  line: InboundLine;
  slug: string;
  canWrite: boolean;
  refusal?: string;
}) {
  const { session } = useClientRealm();
  const call = useLineTestCall(session, line.id);
  useActionFeedback(call, { errorDisplay: "inline" });
  const saved = useLineTestNumbers(session, line.id);
  const calls = useLineTestCalls(session, line.id);
  return (
    <FoldSection
      id={LINE_TEST_ANCHOR}
      title="Test call"
      tone="test"
      hint="This line rings your phone."
      info={TEST_CALL_INFO}
      value={line.script ? "Hear it on your phone" : "Write the script first"}
    >
      <RowCards>
        {line.script ? (
          <TestCallForm
            slug={slug}
            call={call}
            saved={saved}
            canWrite={canWrite}
            refusal={refusal}
            ringsFrom={{ agentId: line.agent_id, lineId: line.id }}
          />
        ) : (
          <Panel>
            <p className="text-body text-ink-muted">Write the script first, then hear it here.</p>
          </Panel>
        )}
        <TestCallRows slug={slug} calls={calls} canWrite={canWrite} refusal={refusal} />
      </RowCards>
    </FoldSection>
  );
}

function CallsSection({ line, slug }: { line: InboundLine; slug: string }) {
  const { session, href } = useClientRealm();
  const calls = useLineCalls(session, line.id);
  const last = calls.data?.[0]?.started_at;
  return (
    <FoldSection
      id="line-calls"
      title="Calls taken"
      tone="progress"
      hint="The latest calls to this line."
      value={calls.data ? (last ? `Last ${formatIST(last)}` : calls.data.length === 0 ? "None yet" : undefined) : calls.isError ? NOT_LOADED() : undefined}
    >
      {calls.isLoading ? (
        <Skeleton rows={2} label="Loading this line's calls" />
      ) : !calls.data ? (
        <ProblemNotice what="This line's calls did not load." error={calls.error ?? new Error("This line's calls did not load.")} onRetry={() => calls.refetch()} />
      ) : calls.data.length === 0 ? (
        <p className="text-body text-ink-muted">No calls yet.</p>
      ) : (
        <>
          <ul aria-label="Calls this line took" className="divide-y divide-line">
            {calls.data.map((call) => (
              <li key={call.id} className="relative grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-4 gap-y-1 py-3 first:pt-0 sm:grid-cols-[14rem_minmax(0,1fr)_auto]">
                <Link
                  href={href(`/c/${slug}/calls/${call.id}`)}
                  className="text-body font-semibold text-ink after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
                >
                  {call.started_at ? formatIST(call.started_at) : "Not started"}
                </Link>
                <span className="text-meta tabular-nums text-ink-muted sm:order-last">{formatDuration(call.duration_s || null)}</span>
                {/* Coloured by what the server sends here: the tag and the status, not the business's
                  own outcome, which this list does not carry. */}
                <span className="flex items-center justify-self-start max-sm:col-span-2">
                  {call.outcome_tag === "needs_you" ? (
                    <NeedsYouMark call={{ outcome_tag: "needs_you", callback: null, follow_up_state: null }} />
                  ) : (
                    <ResultChip family={callResult(call).family}>
                      {endingLabel(call.outcome_tag ?? call.status)}
                    </ResultChip>
                  )}
                </span>
              </li>
            ))}
          </ul>
          {/* This list stops at the latest 50; the call log holds every one (D-1006). */}
          <p className="mt-1.5 -mb-1.5 flex touch:mt-1 touch:-mb-3">
            <Link href={href(`/c/${slug}/calls?inbound_line_id=${encodeURIComponent(line.id)}`)} className={TEXT_ACTION}>
              All its calls
            </Link>
          </p>
        </>
      )}
    </FoldSection>
  );
}

/** What is done to the whole line, rarely: beside the button for what it needs now. */
function LineMenu({ line, canWrite, refusal, slug, onRename }: Props & { slug: string; onRename: () => void }) {
  const { session, href } = useClientRealm();
  const router = useRouter();
  const archive = useArchiveInboundLine(session, line.id);
  const feedback = useActionFeedback(archive, {
    errorDisplay: "inline",
    successToast: "Line archived",
    successDescription: "Its calls stay in your call logs.",
  });
  const [confirming, setConfirming] = useState(false);
  // The api refuses to archive a line that still answers a number (`line_answers_numbers`).
  const answersNumbers = line.numbers.length > 0;
  return (
    <>
      <RowMenu
        label={line.name}
        items={[
          { id: "rename", label: "Rename", icon: <TextCursorInput className="h-3.5 w-3.5" />, disabled: !canWrite, hint: refusal, onSelect: onRename },
          {
            id: "calls",
            label: "All its calls",
            icon: <ListOrdered className="h-3.5 w-3.5" />,
            href: href(`/c/${slug}/calls?inbound_line_id=${encodeURIComponent(line.id)}`),
          },
          {
            id: "archive",
            label: "Archive this line…",
            icon: <Archive className="h-3.5 w-3.5" />,
            separated: true,
            disabled: !canWrite || answersNumbers,
            hint: canWrite ? (answersNumbers ? ARCHIVE_BLOCKED : undefined) : refusal,
            onSelect: () => setConfirming(true),
          },
        ]}
      />
      {confirming && (
        <ConfirmDialog
          title="Archive this line?"
          confirmLabel="Archive"
          pendingLabel="Archiving"
          cancelLabel="Cancel"
          status={feedback.status}
          error={feedback.error ?? null}
          onCancel={() => {
            feedback.reset();
            setConfirming(false);
          }}
          onConfirm={() =>
            archive.mutate(undefined, {
              onSuccess: () => {
                setConfirming(false);
                router.push(href(`/c/${slug}/inbound`));
              },
            })
          }
        >
          <span className="block">It leaves your list and cannot be brought back.</span>
          <span className="block">Its calls stay in your call logs.</span>
        </ConfirmDialog>
      )}
    </>
  );
}
