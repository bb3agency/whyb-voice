"use client";

/**
 * A CAMPAIGN'S OWN WORK (D-992): what it should achieve, what it works from, and the script
 * its calls follow. The campaign owns what is said; the agent is the voice, and Start puts
 * this script on the campaign's own calling agent, never on the agent itself (D-1003).
 *
 * Three sections, each with its own colour so the eye keeps them apart:
 *  1. Main task — a green rule: the owner's words, many lines.
 *  2. Sources — a blue ground: what the campaign picked from Knowledge, plus
 *     "Add a file or note", which adds to Knowledge and picks it (founder,
 *     16 Nov 2026: one place holds them). An answer on the Questions tab is added the same way.
 *  3. Script — a dark green rule: Pip writes it from 1 and 2, the owner reviews it part by
 *     part with the same Review / Update / Edit the agent Script page uses, and edits it any
 *     time. A rule rather than a green ground: a tinted card reads as a notice
 *     (`tests/noticeStyle.test.tsx`).
 */

import { ChevronRight, Sparkles } from "lucide-react";
import dynamic from "next/dynamic";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ExpandableText } from "@/components/arc/expandable-text";
import { RowCards } from "@/components/callSentence";
import { Drawer } from "@/components/console/drawer";
import { TEXT_ACTION } from "@/components/console/section";
import { ScriptDraftLive } from "@/components/scriptDraft/ScriptDraftLive";
import { FIELD, ProblemNotice, SECONDARY_BUTTON_SM, Skeleton } from "@/components/ui";
import {
  useAddCampaignSource,
  useCampaignSettings,
  useCampaignWorkspace,
  useClearCampaignProposal,
  useReloadCampaignWorkspace,
  useRequestCampaignScript,
  useRestoreCampaignScript,
  useRewriteStepOutcomes,
  useSaveCampaignScript,
  useSaveMainTask,
  useSetCampaignSources,
  type CampaignWorkspace as Workspace,
  type ScriptAsk,
} from "@/lib/api/campaignWorkspace";
import { useAgents } from "@/lib/api/agents";
import { EMPTY_SCRIPT, type CallScript } from "@/lib/api/script";
import { isScriptChangedElsewhere, useScriptVersions } from "@/lib/api/scriptVersions";
import { useAiWithheld } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useBusinessCapabilities } from "@/lib/businessCapabilities";
import { languageName as baseLanguageName } from "@/lib/languageNames";
import { useMediaQuery } from "@/lib/useMediaQuery";

import { LeftOutNotice, lineWarningsOf } from "../agents/[agentId]/script/PipProposal";
import type { ShowPart } from "../agents/[agentId]/script/ScriptPartsEditor";
import type { PartKey } from "../agents/[agentId]/script/scriptDiff";
import { ScriptNeedsFix } from "@/components/scriptChecks/ScriptNeedsFix";
import { ScriptChangedElsewhere } from "@/components/scriptChecks/ScriptChangedElsewhere";
import {
  SHOW_FINDING_EVENT,
  findingWarnings,
  isOpeningFinding,
  isScriptNeedsFix,
  showRequestOf,
  useScriptChecks,
} from "@/lib/api/scriptChecks";

import { SOURCES_HINT, SOURCES_INFO } from "./AddSource";
import { GENERATE_LABEL, PipGenerateBand } from "./PipGenerateBand";
import { MAIN_TASK_SECTION, MATERIALS_SECTION, SCRIPT_SECTION } from "./campaignSections";
import { CopyScript, ScriptMenu } from "./CopyScript";
import { PipMended } from "./PipMended";
import { ScriptHead, stepCount } from "./ScriptHead";
import { NoSourcesHint, PipNote, TonePick, type Tone } from "./PipScriptAsk";
import { PipAskRefused, PipFailed, PipWriting, retryable } from "./PipScriptStatus";
import { FoldSection, useFoldHidden } from "./FoldSection";
import { useTaskBox } from "./taskBox";
import { SourcePicker, useChosenNames } from "./SourcePicker";
import { CampaignFlow, FLOW_PART, type FlowAsk } from "./CampaignFlow";
import { restoredToast } from "./ScriptVersions";
import { ScriptLanguagePick, languageName } from "./ScriptLanguages";
import { mainTaskPlaceholder } from "./NewCampaignSteps";
import { MAIN_TASK_MAX_CHARS } from "@/lib/textLimits";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

// The review is drawn only while Pip's draft waits or the script is being edited, so it is
// its own chunk rather than part of every campaign page's first load.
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

// The call flow canvas edits the steps and both opening lines, so Edit script leaves them out.
const CANVAS_PARTS: readonly PartKey[] = ["opening_line", "outbound_opening_line"];

export const MAIN_TASK_HINT = "What should this campaign achieve?";
export const MAIN_TASK_INFO = "Write it in your own words, as much as you like. Pip writes the script from it.";
export const SCRIPT_HINT = "What the agent says on each call.";
const OPENS_WITH = ["opening_line"] as const;
const SCRIPT_LOCKED = "You cannot change this campaign's script.";
export const SCRIPT_INFO =
  "Pip writes it from what this campaign is for and its files and notes; change anything, any time. Only this campaign's calls say it; your agent's own script stays as it is.";
/** The first section's name, in the owner's words (redesign plan §6). */
export const PURPOSE_TITLE = "Goal";
export const MATERIALS_TITLE = "Files";

export function CampaignWorkspace({
  campaignId,
  canWrite,
  refusal,
  judgedBy,
}: {
  campaignId: string;
  canWrite: boolean;
  refusal?: string;
  /** The one-line goal each call is judged by, where the campaign has one (Edit campaign). */
  judgedBy?: string | null;
}) {
  const { session } = useClientRealm();
  const space = useCampaignWorkspace(session, campaignId);
  const hidden = useFoldHidden();
  if (hidden && !space.data) return null;
  if (space.isLoading) return <Skeleton rows={4} label="Loading the campaign's work" />;
  if (!space.data) {
    return (
      <ProblemNotice
        what="This campaign's script did not load."
        error={space.error ?? new Error("This campaign's work did not load.")}
        onRetry={() => space.refetch()}
      />
    );
  }
  return (
    <>
      <MainTask campaignId={campaignId} space={space.data} canWrite={canWrite} refusal={refusal} judgedBy={judgedBy} />
      <Sources campaignId={campaignId} space={space.data} canWrite={canWrite} refusal={refusal} />
      <ScriptSection campaignId={campaignId} space={space.data} canWrite={canWrite} refusal={refusal} />
    </>
  );
}

type Props = { campaignId: string; space: Workspace; canWrite: boolean; refusal?: string };

/** What the owner chose for the next draft: a tone and a note (D-1004). */
type Asking = { tone: Tone | ""; note: string };

/** The request body for a whole-script draft with the owner's choices, or none. */
export function scriptAsk(asking: Asking): ScriptAsk | undefined {
  const body: ScriptAsk = {};
  if (asking.tone) body.tone = asking.tone;
  if (asking.note.trim()) body.instruction = asking.note.trim();
  return Object.keys(body).length > 0 ? body : undefined;
}

type ScriptRequest = ReturnType<typeof useRequestCampaignScript>;

/** Generate: Pip writes (or rewrites) the script from the main task and sources. */
function GenerateScript({
  campaignId,
  space,
  canWrite,
  refusal,
  asking,
  onAsking,
  ask,
  onAsk,
  notice,
  onLeave,
}: Props & {
  /** Called before it goes to another section, where it stands in a sheet over them. */
  onLeave?: () => void;
  asking: Asking;
  onAsking: (next: Asking) => void;
  /** The section's one request to Pip, so Generate waits on a part rewrite and the reverse. */
  ask: ScriptRequest;
  onAsk: (asked: ScriptAsk | undefined) => void;
  /** What came of the last ask, straight under the band that sent it. */
  notice?: ReactNode;
}) {
  const [savingLanguage, setSavingLanguage] = useState(false);
  const hasTask = space.main_task.trim() !== "";
  // A failed draft is replaced by the next request, so it does not hold this one.
  const failed = space.proposal?.status === "failed";
  const reason = !hasTask
    ? "Save the goal first."
    : space.proposal?.status === "ready"
      ? "Review Pip's script below first."
      : undefined;
  const { session } = useClientRealm();
  const withheld = useAiWithheld(session);
  const held = !canWrite || withheld !== null || ask.isPending;
  return (
    // Everything that asks Pip stands on one ground in the section's colour; the band's own box gives way to it.
    <div
      data-place="evening"
      className="space-y-2 rounded-xl bg-(--place-tint)/45 p-4 [&>section]:border-0 [&>section]:p-0 [&_select]:font-normal"
    >
      <PipGenerateBand
        onGenerate={() => onAsk(scriptAsk(asking))}
        busy={ask.isPending}
        beside={
          <>
            <ScriptLanguagePick
              campaignId={campaignId}
              agentId={space.agent_id}
              canWrite={canWrite}
              refusal={refusal}
              onSaving={setSavingLanguage}
            />
            <TonePick
              value={asking.tone}
              disabled={held}
              title={refusal}
              onChange={(tone) => onAsking({ ...asking, tone })}
            />
          </>
        }
        disabled={!canWrite || withheld !== null || savingLanguage || !hasTask || (space.proposal != null && !(failed && retryable(space.proposal.reason)))}
        reason={reason}
        refusal={withheld ?? refusal}
        {...(space.script != null ? WRITE_AGAIN : { label: GENERATE_LABEL })}
        inline
        // With a script there, or a Try again in the notice under it, this is not the main act.
        again={space.script != null || (failed && retryable(space.proposal?.reason))}
      />
      {notice}
      {hasTask && <PipNote value={asking.note} disabled={held} onChange={(note) => onAsking({ ...asking, note })} />}
      {hasTask && space.source_ids.length === 0 && <NoSourcesHint onLeave={onLeave} />}
    </div>
  );
}

/** What the band says once there is a script: another one, from the same things. */
export const WRITE_AGAIN = {
  heading: "Want a different script?",
  from: "Pip writes it again from the goal, files and notes.",
  label: "Write it again",
} as const;

const PHONE = "(max-width: 639px)";

/**
 * Pip's offer to write it again, under a script that is there: in view on a wide page, and one row
 * that opens a sheet on a phone, where it would push the steps a screen down. What came of the last
 * ask (`notice`) stands on the page either way: asking closes the sheet.
 */
function WriteAgain({ notice, children }: { notice: ReactNode; children: (at: { notice?: ReactNode; close?: () => void }) => ReactNode }) {
  const phone = useMediaQuery(PHONE);
  const [open, setOpen] = useState(false);
  const close = () => setOpen(false);
  if (!phone) return <div className="mt-3">{children({ notice })}</div>;
  return (
    <div className="mt-3 space-y-3">
      <button
        type="button"
        data-place="evening"
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="press flex w-full items-center gap-3 rounded-[1.125rem] bg-(--place-tint) p-4 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand"
      >
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-surface text-(--place)">
          <Sparkles className="size-4.5" />
        </span>
        <span className="min-w-0 flex-1 text-body font-semibold text-(--place)">Let Pip write a new one</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-(--place)" />
      </button>
      {notice}
      {/* The tone and the note are kept by the section, so closing loses nothing. */}
      <Drawer open={open} fit dirty={false} onClose={close} title="Write it again" initialFocus="container">
        {children({ close })}
      </Drawer>
    </div>
  );
}

function MainTask({ campaignId, space, canWrite, refusal, judgedBy }: Props & { judgedBy?: string | null }) {
  const { session } = useClientRealm();
  const { editing, setEditing, text, setText, reset } = useTaskBox(space.main_task);
  const save = useSaveMainTask(session, campaignId);
  const caps = useBusinessCapabilities();
  useActionFeedback(save, { errorDisplay: "inline", successToast: "Goal saved" });
  const { ref: editButton, arrive } = useArrivalFocus<HTMLButtonElement>();
  const dirty = text.trim() !== space.main_task.trim();
  useUnsavedGuard(editing && dirty);

  const startEdit = () => {
    reset();
    save.reset();
    setEditing(true);
  };
  const cancel = () => {
    reset();
    save.reset();
  };
  const submit = () =>
    save.mutate(text, {
      onSuccess: () => {
        setEditing(false);
        // Save has gone with the box, so the keyboard goes on to the button that opens it again.
        arrive();
      },
    });

  return (
    <FoldSection
      id={MAIN_TASK_SECTION}
      title={PURPOSE_TITLE}
      tone="task"
      hint={MAIN_TASK_HINT}
      info={MAIN_TASK_INFO}
      value={space.main_task.trim() || "Not said yet"}
      done={space.main_task.trim() !== ""}
      // The first thing a new campaign needs.
      defaultOpen={space.main_task.trim() === ""}
    >
      {editing ? (
        <>
          <label htmlFor={`${campaignId}-main-task`} className="sr-only">
            {PURPOSE_TITLE}
          </label>
          <textarea
            id={`${campaignId}-main-task`}
            className={`${FIELD} min-h-36 w-full resize-y`}
            value={text}
            maxLength={MAIN_TASK_MAX_CHARS}
            disabled={!canWrite}
            title={refusal}
            placeholder={mainTaskPlaceholder(caps)}
            onChange={(e) => setText(e.target.value)}
          />
          <div className="mt-3 flex flex-wrap items-center gap-2">
            <ActionButton
              variant="primary-sm"
              status={save.isPending ? "pending" : "idle"}
              pendingLabel="Saving…"
              disabled={!canWrite || !text.trim() || !dirty}
              title={refusal}
              onClick={submit}
            >
              Save
            </ActionButton>
            {space.main_task.trim() !== "" && (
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
          {/* Long tasks open folded to six lines, with Show more to read the rest. */}
          <ExpandableText
            lines={6}
            moreLabel="Show more"
            lessLabel="Show less"
            className="text-body text-ink"
            textClassName="whitespace-pre-wrap [overflow-wrap:anywhere]"
          >
            {space.main_task}
          </ExpandableText>
          {judgedBy ? (
            <p className="mt-3 text-body text-ink-muted [overflow-wrap:anywhere]">
              Reached when: <span className="text-ink">{judgedBy}</span>
            </p>
          ) : null}
          <button
            ref={editButton}
            type="button"
            className={`${SECONDARY_BUTTON_SM} mt-3`}
            disabled={!canWrite}
            title={refusal}
            onClick={startEdit}
          >
            Edit
          </button>
        </>
      )}
    </FoldSection>
  );
}

function Sources({ campaignId, space, canWrite, refusal }: Props) {
  const { session } = useClientRealm();
  const save = useSetCampaignSources(session, campaignId);
  const add = useAddCampaignSource(session, campaignId);
  useActionFeedback(save, { errorDisplay: "inline", successToast: "Files and notes saved" });
  useActionFeedback(add, { errorDisplay: "inline", successToast: "Added and picked" });
  const names = useChosenNames(space.source_ids);

  return (
    <FoldSection
      id={MATERIALS_SECTION}
      title={MATERIALS_TITLE}
      tone="materials"
      hint={SOURCES_HINT}
      info={SOURCES_INFO}
      value={names === null ? undefined : names.length > 0 ? names.join(", ") : "None picked"}
      done={names !== null && names.length > 0}
    >
      <RowCards>
        <SourcePicker
          saved={space.source_ids}
          legend="Files and notes for this campaign"
          canWrite={canWrite}
          refusal={refusal}
          save={save}
          add={add}
        />
      </RowCards>
    </FoldSection>
  );
}

function ScriptSection({ campaignId, space, canWrite, refusal }: Props) {
  const { session } = useClientRealm();
  const clear = useClearCampaignProposal(session, campaignId);
  const save = useSaveCampaignScript(session, campaignId);
  const restore = useRestoreCampaignScript(session, campaignId);
  const restoreFeedback = useActionFeedback(restore, { errorDisplay: "inline", successToast: restoredToast });
  const undoMended = useActionFeedback(useRestoreCampaignScript(session, campaignId), { errorTitle: "Could not undo it", successToast: "Your script is as it was before Pip changed it" });
  const versions = useScriptVersions(session, { kind: "campaign", id: campaignId }, space.script, space.script != null);
  const rewrite = useRewriteStepOutcomes(session, campaignId);
  const rewriteFeedback = useActionFeedback(rewrite, { errorDisplay: "inline", successToast: "Pip is rewriting every “Done when…”" });
  const stopFeedback = useActionFeedback(clear, { errorTitle: "Could not stop Pip" });
  useActionFeedback(save, { errorDisplay: "inline", successToast: "Script saved" });
  const ask = useRequestCampaignScript(session, campaignId);
  const withheld = useAiWithheld(session);
  const askFeedback = useActionFeedback(ask, { errorDisplay: "inline" });
  const reload = useReloadCampaignWorkspace(session, campaignId);
  const [editing, setEditing] = useState(false);
  // The script Edit script opened, which its Save sends back: a refetch while the owner edits
  // must not move it, or a save landed meanwhile would be written over.
  const [openedDigest, setOpenedDigest] = useState(space.script_digest);
  const openEditor = () => {
    setOpenedDigest(space.script_digest);
    setEditing(true);
  };
  // Remounts the call flow on Reload, so its unsaved draft gives way to the newer script.
  const [flowKey, setFlowKey] = useState(0);
  // The call flow offers its own Reload beside its Save, which full screen keeps in view.
  const [savedFromFlow, setSavedFromFlow] = useState(false);
  // Unsaved words in the call flow or in Edit script: neither is taken away while it holds some.
  const [flowDirty, setFlowDirty] = useState(false);
  const [editorDirty, setEditorDirty] = useState(false);
  const [asking, setAsking] = useState<Asking>({ tone: "", note: "" });
  // The script's first card opens the flow at the opening or at its steps.
  const [flowAsk, setFlowAsk] = useState<FlowAsk | null>(null);
  const agent = useAgents(session).data?.find((each) => each.id === space.agent_id) ?? null;
  //: The draft the owner chose to review part by part instead of in the live view.
  const [reviewing, setReviewing] = useState<string | null>(null);
  const proposal = space.proposal;
  const script = space.script;
  const checks = useScriptChecks(session, { kind: "campaign", id: campaignId }, script);
  const warnings = useMemo(
    () => (checks.isSuccess ? findingWarnings(checks.data.findings) : []),
    [checks.isSuccess, checks.data],
  );
  // "Show me" from the compliance checks or a refusal: the section opens wherever the line
  // is. A step or the opening is the flow's to show (`CampaignFlow`); any other part opens
  // Edit script on it.
  const [reveal, setReveal] = useState(0);
  const [showing, setShowing] = useState<ShowPart | null>(null);
  const openPart = (part: PartKey) => {
    openEditor();
    setShowing({ stageId: null, part });
  };
  useEffect(() => {
    const show = (event: Event) => {
      const request = showRequestOf(event);
      setReveal((n) => n + 1);
      if (!script || request.stageId || isOpeningFinding(request)) return;
      setOpenedDigest(space.script_digest);
      setEditing(true);
      setShowing({ stageId: null });
    };
    window.addEventListener(SHOW_FINDING_EVENT, show);
    return () => window.removeEventListener(SHOW_FINDING_EVENT, show);
  }, [script, space.script_digest]);
  // Pip can write from its own panel while this row is folded: the draft opens it.
  const lastProposal = useRef(proposal?.id);
  useEffect(() => {
    if (proposal?.id && proposal.id !== lastProposal.current) setReveal((n) => n + 1);
    lastProposal.current = proposal?.id;
  }, [proposal?.id]);
  const hasTask = space.main_task.trim() !== "";
  // Pip rewrites one part in a chosen language; the draft then comes back for review here.
  const settings = useCampaignSettings(session, campaignId, space.agent_id).data;
  const main = settings ? (settings.overrides.language_primary ?? settings.defaults.language_primary) : null;
  const flowLanguages = [
    ...new Set(
      [main, ...(settings?.overrides.languages_extra ?? settings?.defaults.languages_extra ?? [])].filter(
        (t): t is string => Boolean(t),
      ),
    ),
  ];
  // As the hints name it ("in Hindi"); a language this table has no name for keeps their general words.
  const spoken = baseLanguageName(main) ?? undefined;
  const reviewLanguages = flowLanguages.map((tag) => ({ tag, name: languageName(tag) }));
  const generatePart = settings
    ? {
        languages: settings.offered_languages.map((tag) => ({ tag, name: languageName(tag) })),
        initial: main ?? settings.offered_languages[0] ?? "",
        reason: withheld ?? (!canWrite ? refusal : ask.isPending ? "Pip is writing." : undefined),
        onGenerate: (part: string, language: string, instruction?: string) => {
          setEditing(false);
          askFeedback.run({
            part,
            language,
            ...(asking.tone ? { tone: asking.tone } : {}),
            ...(instruction ? { instruction } : {}),
          });
        },
      }
    : undefined;

  // Closing the editor (Save changes, Close, or keeping Pip's script) swaps a long list for
  // the short read, which would leave the view far below the section. Bring the section
  // back into view and put the focus on Edit script, so the owner is where they were.
  const editButton = useRef<HTMLButtonElement>(null);
  const backToScript = () =>
    window.requestAnimationFrame(() => {
      const section = document.getElementById(SCRIPT_SECTION);
      if (section && section.getBoundingClientRect().top < 0) section.scrollIntoView({ block: "start" });
      editButton.current?.focus({ preventScroll: true });
    });
  const closeEditor = () => {
    setEditing(false);
    setShowing(null);
    backToScript();
  };
  // A kept, discarded or stopped draft takes a long view off the page, so the section is brought
  // back into view once the campaign is read again without it.
  // A failed try leaves the script open to editing, so putting its notice away closes nothing.
  const lastDraft = useRef(proposal?.status);
  useEffect(() => {
    if (lastDraft.current && !proposal && !(editing && (editorDirty || lastDraft.current === "failed"))) closeEditor();
    lastDraft.current = proposal?.status;
  });

  // The draft is settled by the save itself, so a save whose put-live is refused does not leave
  // it standing over the script it kept. A part saved in the editor closes by itself and leaves
  // the list of parts open.
  const keep = (next: CallScript, editedFrom: CallScript, proposalId?: string) => {
    setSavedFromFlow(false);
    // A reviewed draft is kept over the script shown beside it, so it sends that one's digest.
    save.mutate(
      proposalId
        ? { script: next, editedFrom, proposalId, expectedDigest: space.script_digest }
        : { script: next, editedFrom, expectedDigest: openedDigest },
    );
  };

  const reloadScript = async () => {
    save.reset();
    setEditing(false);
    setShowing(null);
    await reload();
    setFlowKey((n) => n + 1);
  };

  // A refused save is said where it was pressed: in the open part, or beside the review's button.
  const saveRefusal =
    save.error == null ? undefined : isScriptChangedElsewhere(save.error) && !savedFromFlow ? (
      <ScriptChangedElsewhere error={save.error} onReload={reloadScript} />
    ) : isScriptNeedsFix(save.error) ? (
      <ScriptNeedsFix holder={{ kind: "campaign", id: campaignId }} canWrite={canWrite} refusal={refusal} quiet={editing} />
    ) : (
      <ProblemNotice error={save.error} />
    );

  // Pip's written draft, part by part: what the live view falls back to, and what "Review
  // part by part" opens in its place.
  const readyReview =
    proposal?.status === "ready" && proposal.script ? (
      <div className="py-2">
        <ProposalReview
          key={proposal.id}
          openedByHand={reviewing === proposal.id}
          refusal={saveRefusal}
          current={script ?? EMPTY_SCRIPT}
          base={proposal.base_script ?? EMPTY_SCRIPT}
          proposal={proposal.script}
          notes={proposal.why}
          languages={reviewLanguages}
          language={spoken}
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
  // A failed try changed nothing, so the script stays, with its buttons, under the notice.
  const undecided = proposal != null && proposal.status !== "failed";
  const liveDraft =
    proposal != null && (proposal.status === "drafting" || readyReview !== null) && reviewing !== proposal.id;

  // Every request to Pip — Generate, Try again, a part's rewrite, mapping the call flow — is
  // refused here, whichever button sent it; it is inline, so nowhere else says it.
  const asked = (
    <>
      {ask.error != null && <PipAskRefused error={ask.error} onRetry={() => askFeedback.run(ask.variables)} />}
      {proposal?.status === "failed" && (
        <PipFailed
          proposal={proposal}
          canWrite={canWrite && withheld === null}
          retrying={ask.isPending}
          dismissing={clear.isPending}
          onRetry={() => askFeedback.run(scriptAsk(asking))}
          onDismiss={() => stopFeedback.run(proposal.id)}
        />
      )}
    </>
  );

  const steps = script ? stepCount(script) : 0;
  // A script to read, and nothing of Pip's or the owner's standing in its place.
  const reading = script != null && !undecided && !editing;
  const generate = (over: { notice?: ReactNode; close?: () => void }) => (
    <GenerateScript
      campaignId={campaignId}
      space={space}
      canWrite={canWrite}
      refusal={refusal}
      asking={asking}
      onAsking={setAsking}
      ask={ask}
      onAsk={(body) => {
        over.close?.();
        askFeedback.run(body);
      }}
      notice={over.notice}
      onLeave={over.close}
    />
  );
  const writing = proposal?.status === "drafting";
  return (
    <FoldSection
      id={SCRIPT_SECTION}
      title="Script"
      tone="script"
      hint={SCRIPT_HINT}
      info={SCRIPT_INFO}
      reveal={reveal}
      value={
        writing
          ? "Pip is writing…"
          : script
            ? [main ? languageName(main) : null, `${steps} ${steps === 1 ? "step" : "steps"}`].filter(Boolean).join(", ")
            : "Not written yet"
      }
      aside={undecided && !writing ? "Draft to check" : undefined}
      done={script != null && proposal == null}
      // What comes after the goal; and a draft of Pip's is never left behind a fold.
      defaultOpen={(hasTask && script == null) || proposal != null}
    >
      {/* Generate sits in the Script section (founder, 15 Nov 2026): one place to get a script and read it. */}
      <div className="mb-4 space-y-4 empty:hidden">
        {/* While Pip writes, its progress stands here instead. */}
        {proposal?.status === "drafting" ? asked : reading ? null : generate({ notice: asked })}
        {reading ? null : (
          <CopyScript campaignId={campaignId} script={script} canWrite={canWrite} refusal={refusal} busy={undecided} />
        )}
      </div>

      {saveRefusal && !editing && !readyReview && <div className="mb-3">{saveRefusal}</div>}

      {/* PIP WRITING, LIVE, and then its changes with Keep or Discard: the same view the Pip
          panel shows, so Rewrite now here looks the same as asking Pip. Without the draft
          stream, the page keeps its own writing line and part-by-part review. */}
      {proposal && liveDraft && (
        <div>
          <ScriptDraftLive
            key={proposal.id}
            session={session}
            holder={{ kind: "campaign", id: campaignId }}
            proposalId={proposal.id}
            tryingOn={proposal.trying_on}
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

      {proposal && !liveDraft && readyReview}

      {editing && (editorDirty || !undecided) && (
        <div className="rounded-card border border-line bg-surface p-4">
          <ScriptPartsEditor
            script={script ?? EMPTY_SCRIPT}
            leaveOut={CANVAS_PARTS}
            steps={false}
            generatePart={generatePart}
            languages={reviewLanguages}
            language={spoken}
            saving={save.isPending && !savedFromFlow}
            refusal={savedFromFlow ? undefined : saveRefusal}
            onOpenPart={() => {
              setOpenedDigest(space.script_digest);
              save.reset();
            }}
            onSave={(next, from) => keep(next, from)}
            onDirty={setEditorDirty}
            onClose={closeEditor}
            warnings={warnings}
            show={showing}
          />
        </div>
      )}

      {(reading || (!undecided && !editing && hasTask && !proposal)) && (
        <div>
          {script ? (
            <>
              <PipMended versions={versions.data} canUndo={canWrite && !editorDirty} undo={undoMended} />
              <ScriptHead
                agent={agent}
                script={script}
                // A campaign only places calls, and they open on `opening_line` (`openingOf`).
                openings={OPENS_WITH}
                heard={checks.data?.heard}
                noticesHref={`/c/${session.orgSlug}/settings/call-notices`}
                onOpening={canWrite ? () => setFlowAsk({ at: "opening" }) : undefined}
                onGoal={canWrite ? () => openPart("goal") : undefined}
                onSteps={() => setFlowAsk({ at: "steps" })}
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
                      holder={{ kind: "campaign", id: campaignId }}
                      script={script}
                      canWrite={canWrite}
                      refusal={refusal}
                      onFix={(instruction) => askFeedback.run({ instruction })}
                    />
                    <ScriptMenu campaignId={campaignId} script={script} canWrite={canWrite} refusal={refusal} />
                  </>
                }
              />
              <WriteAgain notice={asked}>{generate}</WriteAgain>
            </>
          ) : hasTask ? (
            // Before it has a purpose, the band above already says what comes first.
            <p className="text-body text-ink-muted">{`No script yet. Press ${GENERATE_LABEL} above.`}</p>
          ) : null}
        </div>
      )}

      {/* Steps changed and not saved stay here while Edit script is open or a draft waits above. */}
      {script && (flowDirty || (!undecided && !editing)) && (
        <CampaignFlow
          key={flowKey}
          ask={flowAsk}
          onDirty={setFlowDirty}
          campaignId={campaignId}
          agentId={space.agent_id}
          languages={flowLanguages}
          script={script}
          canWrite={canWrite}
          refusal={refusal}
          saving={save.isPending && savedFromFlow}
          saveError={editing && !savedFromFlow ? null : save.error}
          stamp={space.script_digest}
          onSave={async (next, opened) => {
            setSavedFromFlow(true);
            await save.mutateAsync({ script: next, ...opened });
          }}
          onReload={reloadScript}
          mapping={ask.isPending && ask.variables?.part === FLOW_PART}
          asking={ask.isPending}
          versions={versions.data}
          outcomesPending={space.step_outcomes_pending}
          restore={restoreFeedback}
          onRestore={(input) => restore.mutateAsync(input)}
          outcomesByOwner={space.step_outcomes_by_owner}
          rewriteOutcomes={rewriteFeedback}
          onRewriteOutcomes={() => rewrite.mutateAsync()}
          onMapScenarios={
            main && withheld === null ? () => askFeedback.run({ part: FLOW_PART, language: main }) : undefined
          }
          onWriteExamples={(part, language, instruction) =>
            askFeedback.run({ part, language, instruction, ...(asking.tone ? { tone: asking.tone } : {}) })
          }
        />
      )}
    </FoldSection>
  );
}
