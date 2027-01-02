"use client";

/**
 * THE CALL AS A FLOWCHART, in the campaign's Script section (founder, 16 Nov 2026): the call,
 * then whether the person remembers the business as the first layer, and so on.
 *
 * It is the script's own sections drawn as steps (columns) of scenarios, not a second copy of
 * the call (`ScenarioFlow`, founder 17 Nov 2026), so what is drawn is what the agent follows. Changes stay here until Save, which writes the script the
 * same way Edit script does. "Plan what callers might say" asks for the steps rewritten as the
 * likely ways the call goes, each with its way out; that comes back as a draft to review
 * above, like any script Pip writes.
 */

import {
  ChevronDown,
  Maximize2,
  Plus,
  Redo2,
  Sparkles,
  Undo2,
  Workflow,
  X,
} from "lucide-react";
import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";

import { Menu } from "@/components/arc/menu";
import { InfoTip } from "@/components/console/infoTip";
import { ConfirmDialog } from "@/components/confirmDialog";
import { ActionButton, type ActionFeedback } from "@/components/arc/feedback";
import {
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  ScrollRegion,
} from "@/components/ui";
import { useFocusTrap } from "@/lib/focusTrap";
import { keepInView } from "@/lib/keepInView";
import type { CallScript } from "@/lib/api/script";
import { useScript } from "@/lib/api/script";
import { ChecksUnread } from "@/components/scriptChecks/ScriptNeedsFix";
import {
  SHOW_FINDING_EVENT,
  findingWarnings,
  isOpeningFinding,
  keyedPath,
  scrollToFirstFinding,
  showRequestOf,
  useScriptChecks,
} from "@/lib/api/scriptChecks";
import {
  isScriptChangedElsewhere,
  type ScriptRestore,
  type ScriptVersions as ScriptVersionsData,
} from "@/lib/api/scriptVersions";
import { ScriptChangedElsewhere } from "@/components/scriptChecks/ScriptChangedElsewhere";
import { useWriteAccess } from "@/lib/api/hooks";
import { useDirtyReport, useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { useClientRealm } from "@/lib/api/session";

import {
  limitsFrom,
  sectionsOf,
  validate,
  type Issue,
} from "../agents/[agentId]/script/scriptModel";
import { DESKTOP, useMedia } from "../agents/[agentId]/script/useMedia";
import { OPENING_KEY } from "./flowLayout";
import { OUTCOME_HINT, ScenarioFlow, THEN_HINT, partOfField, type PartAsk } from "./ScenarioFlow";
import { ScriptVersions } from "./ScriptVersions";
import { BesidePanel, PanelHost } from "./StepPanel";
import { ChooseAgentPrompt, useFlowAgent } from "./FlowAgentBar";
import { addScenario, placed, withPipOutcomes, type Placed } from "./scenarioModel";
import { stepKey } from "../agents/[agentId]/script/scriptDiff";
import { examplesAsk } from "../agents/[agentId]/script/stepExamples";
import { languageName } from "./ScriptLanguages";

const FOLD_KEY = "whyb:fold:call-flow";
/** How many changes Undo can step back through. */
const HISTORY = 100;
/** Changes closer together than this (typing a sentence) undo as one. */
const MERGE_MS = 800;

/** Something outside the flow opens it: the opening's editor, or the steps themselves. Each new
 *  object is a new press. */
export type FlowAsk = { at: "opening" | "steps" };

/** The language a field's line is in: "examples-te-IN-turn-0", or a finding's "scripts.te-IN". */
function tagOfField(field: string): string | undefined {
  return /^(?:examples|scripts)[-.]([a-z]{2,3}(?:-[A-Z]{2})?)/.exec(field)?.[1];
}

/** The part name the server recognises for "map the call's scenarios as steps". */
export const FLOW_PART = "flow";

export function CampaignFlow({
  agentId,
  script,
  canWrite,
  refusal,
  saving,
  saveError,
  stamp,
  onSave,
  onReload,
  onMapScenarios,
  mapping,
  asking,
  languages,
  campaignId,
  versions,
  restore,
  onRestore,
  outcomesPending = false,
  outcomesByOwner = false,
  rewriteOutcomes,
  onRewriteOutcomes,
  onWriteExamples,
  onDirty,
  ask = null,
}: {
  /** A press elsewhere on the page that the flow answers. */
  ask?: FlowAsk | null;
  /** Whether steps are changed and not saved, so the page keeps them on screen. */
  onDirty?: (dirty: boolean) => void;
  /** Pip rewrites one part (its key, a language, what to change): a scenario's
   *  examples, or the opening line. The draft comes back for review like any part Pip
   *  rewrites. Absent while it cannot. */
  onWriteExamples?: (part: string, language: string, instruction?: string) => void;
  /** Pip is writing the outcome of each step that has none (D-1036). */
  outcomesPending?: boolean;
  /** An outcome is not one Pip wrote, so they can all be given back to Pip to rewrite. */
  outcomesByOwner?: boolean;
  rewriteOutcomes?: ActionFeedback<void>;
  onRewriteOutcomes?: () => Promise<unknown>;
  /** The script's saved versions and what putting back the flow restores (D-1039). */
  versions: ScriptVersionsData | undefined;
  restore: ActionFeedback<ScriptRestore>;
  onRestore: (input: ScriptRestore) => Promise<unknown>;
  campaignId: string;
  agentId: string;
  /** The campaign's languages, main first: each scenario has a script line in each. */
  languages: string[];
  script: CallScript;
  canWrite: boolean;
  refusal?: string;
  saving: boolean;
  /** Why the last Save was refused, shown beside the Save button that caused it. */
  saveError?: unknown;
  /** The saved script's `script_digest`, sent back with the script a Save was drawn from. */
  stamp: string;
  /** `opened` is the saved script the draft holds all of, and its digest: what was saved since
   *  is kept unless a person changed the same words. */
  onSave: (next: CallScript, opened: { expectedDigest: string; editedFrom: CallScript }) => Promise<void> | void;
  /** Read the saved script again after a Save refused as stale; the page remounts the flow. */
  onReload?: () => Promise<unknown>;
  /** Ask Pip to map the scenarios; absent while it cannot (a draft to review first). */
  onMapScenarios?: () => void;
  mapping: boolean;
  /** Pip is being asked for any part of the script, so it cannot be asked for another. */
  asking: boolean;
}) {
  const { session } = useClientRealm();
  const context = useScript(session, agentId).data?.context ?? null;
  // Hearing a line spends one of the account's samples, which the route keeps for the owner.
  const hear = useWriteAccess(session, "org:manage", "hear a line in the agent's voice");
  const limits = limitsFrom(context);
  const desktop = useMedia(DESKTOP);
  const [draft, setDraft] = useState<CallScript>(script);
  const [selected, setSelected] = useState<string | null>(null);
  // The part of the chosen box's editor something outside it needs: an unfinished field, a finding.
  const [part, setPart] = useState<PartAsk | null>(null);
  const openPart = (section: string, field: string) =>
    setPart({ section, part: partOfField(field), tag: tagOfField(field) });
  const choose = (id: string | null) => {
    setSelected(id);
    setPart(null);
  };
  // Folded or open is remembered per browser, like the Set up sections; full screen is not.
  const [folded, setFoldedState] = useState(false);
  const [full, setFull] = useState(false);
  useEffect(() => {
    try {
      setFoldedState(window.localStorage.getItem(FOLD_KEY) === "closed");
    } catch {
      // No storage: it starts open.
    }
  }, []);
  const setFolded = (next: boolean) => {
    setFoldedState(next);
    try {
      window.localStorage.setItem(FOLD_KEY, next ? "closed" : "open");
    } catch {
      // Not remembered without storage.
    }
  };
  // Undo and Redo (founder, 16 Nov 2026): the drafts before and after this one, until Save.
  const [past, setPast] = useState<CallScript[]>([]);
  const [future, setFuture] = useState<CallScript[]>([]);
  const lastChange = useRef(0);
  // A save, or a script Pip wrote and the owner kept, replaces what is drawn and its history.
  // While the owner has changes of their own, outcomes Pip wrote meanwhile are added to them
  // instead (`withPipOutcomes`), so their unsaved work is never thrown away.
  const shown = useRef(script);
  // The saved script the draft holds all of, and its digest, which a Save sends back. It
  // follows a new saved script only when the draft takes all of it: reset to it, or a change
  // that was only Pip's step outcomes, which are added to the draft. Anyone else's change
  // leaves it behind, so the Save merges onto theirs rather than putting it back.
  const base = useRef({ expectedDigest: stamp, editedFrom: script });
  // The draft a Save sent. The server tidies what it stores (it wires a stated way out as a
  // branch, for one), so the saved script can differ from the draft that was sent; matching
  // on the sent draft, not on equality, is what lets a successful Save clear the edits.
  const sent = useRef<string | null>(null);
  useEffect(() => {
    const before = shown.current;
    shown.current = script;
    const current = JSON.stringify(draft);
    if (current === JSON.stringify(before) || current === sent.current) {
      sent.current = null;
      base.current = { expectedDigest: stamp, editedFrom: script };
      setDraft(script);
      setPast([]);
      setFuture([]);
    } else {
      if (JSON.stringify(withPipOutcomes(before, before, script)) === JSON.stringify(script))
        base.current = { expectedDigest: stamp, editedFrom: script };
      setDraft(withPipOutcomes(draft, before, script));
    }
    // Only a new script from the server starts this; the draft is read as it stands then.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [script]);
  // `discrete` is one deliberate act (a link removed): its own Undo step, never merged with
  // typing just before or after it, so Undo takes back that act alone.
  const commit = (next: CallScript, discrete = false) => {
    if (next === draft) return;
    const now = Date.now();
    if (discrete || now - lastChange.current > MERGE_MS || past.length === 0)
      setPast((p) => [...p, draft].slice(-HISTORY));
    lastChange.current = discrete ? 0 : now;
    setFuture([]);
    setDraft(next);
  };
  const undo = () => {
    const before = past[past.length - 1];
    if (!before) return;
    lastChange.current = 0;
    setPast((p) => p.slice(0, -1));
    setFuture((f) => [draft, ...f]);
    setDraft(before);
  };
  const redo = () => {
    const after = future[0];
    if (!after) return;
    lastChange.current = 0;
    setFuture((f) => f.slice(1));
    setPast((p) => [...p, draft]);
    setDraft(after);
  };
  // Ctrl+Z / Ctrl+Shift+Z / Ctrl+Y over the flow; a text box keeps its own undo.
  const onKeys = (e: React.KeyboardEvent) => {
    const t = e.target as HTMLElement;
    if (
      !(e.ctrlKey || e.metaKey) ||
      t.closest("input, textarea, select, [contenteditable]")
    )
      return;
    const key = e.key.toLowerCase();
    if (key === "z" && !e.shiftKey) {
      e.preventDefault();
      undo();
    } else if (key === "y" || (key === "z" && e.shiftKey)) {
      e.preventDefault();
      redo();
    }
  };

  // The saved script's checks, each on its line (`script_gate`); an edit that changes the
  // line settles its warning until the next save reads the checks again.
  const checks = useScriptChecks(session, { kind: "campaign", id: campaignId }, script);
  const warnings = useMemo(
    () => (checks.isSuccess ? findingWarnings(checks.data.findings) : []),
    [checks.isSuccess, checks.data],
  );
  // "Show me" from the launch checklist or a refusal: open the flow on the flagged step or
  // the opening, then land on its line. A finding on any other part is Edit script's
  // (`ScriptSection`), which the flow leaves alone.
  const root = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const show = (event: Event) => {
      const request = showRequestOf(event);
      const opening = isOpeningFinding(request);
      if (!request.stageId && !opening) return;
      const path = keyedPath(request) ?? undefined;
      setFoldedState(false);
      setSelected(request.stageId ?? OPENING_KEY);
      if (request.stageId) openPart(request.stageId, path?.split(".").slice(2).join(".") ?? "");
      scrollToFirstFinding(() => root.current, path);
    };
    window.addEventListener(SHOW_FINDING_EVENT, show);
    return () => window.removeEventListener(SHOW_FINDING_EVENT, show);
  }, []);

  const asked = useRef(ask);
  useEffect(() => {
    if (!ask || ask === asked.current) return;
    asked.current = ask;
    setFoldedState(false);
    if (ask.at === "opening") {
      choose(OPENING_KEY);
      return;
    }
    window.requestAnimationFrame(() => {
      const still = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
      root.current?.scrollIntoView?.({ block: "start", behavior: still ? "auto" : "smooth" });
      root.current?.querySelector<HTMLElement>("button")?.focus({ preventScroll: true });
    });
  }, [ask]);
  // The panel stands over the page, so it goes when the flow does: its section folded, another tab.
  useEffect(() => {
    const flow = root.current;
    if (!flow || typeof ResizeObserver === "undefined") return undefined;
    const watch = new ResizeObserver(() => {
      if (flow.getClientRects().length === 0) setSelected(null);
    });
    watch.observe(flow);
    return () => watch.disconnect();
  }, []);

  const sections = sectionsOf(draft);
  const issues = useMemo(() => validate(draft, limits), [draft, limits]);
  const dirty = JSON.stringify(draft) !== JSON.stringify(script);
  useUnsavedGuard(dirty);
  useDirtyReport(dirty, onDirty);
  const readOnly = !canWrite;
  // Pip writes from the saved script, so a scenario changed here is saved first.
  const writeExamples = onWriteExamples
    ? (item: Placed, language: string) => ({
        run: () => onWriteExamples(stepKey(item.section.id), language, examplesAsk(item.step === 1)),
        wait: readOnly ? (refusal ?? null) : dirty ? "Save your changes first." : null,
        pending: mapping,
      })
    : undefined;
  // The opening's "Generate in" and "Ask Pip to change it", the ones Edit script offers on
  // that part, in the campaign's own languages.
  const rewriteOpening = onWriteExamples
    ? {
        languages: languages.map((tag) => ({ tag, name: languageName(tag) })),
        initial: languages[0] ?? "",
        reason: readOnly ? refusal : mapping ? "Pip is writing." : undefined,
        held: dirty ? "Save your changes first." : undefined,
        onGenerate: onWriteExamples,
      }
    : undefined;

  const addStep = () => {
    const steps = Math.max(0, ...placed(sections).map((p) => p.step));
    const made = addScenario(draft, steps + 1);
    commit(made.script);
    choose(made.id);
  };

  const [confirmRewrite, setConfirmRewrite] = useState(false);
  const [versionsOpen, setVersionsOpen] = useState(false);
  const toolbar = (
    <>
      {!readOnly && (
        <>
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            disabled={past.length === 0}
            title="Undo (Ctrl+Z)"
            onClick={undo}
          >
            <Undo2 aria-hidden className="h-3.5 w-3.5" />
            <span className="sr-only">Undo</span>
          </button>
          <button
            type="button"
            className={SECONDARY_BUTTON_SM}
            disabled={future.length === 0}
            title="Redo (Ctrl+Y)"
            onClick={redo}
          >
            <Redo2 aria-hidden className="h-3.5 w-3.5" />
            <span className="sr-only">Redo</span>
          </button>
        </>
      )}
      {onMapScenarios || (outcomesByOwner && onRewriteOutcomes) ? (
        <Menu
          label="What Pip can do with the steps"
          align="end"
          items={[
            ...(onMapScenarios
              ? [
                  {
                    id: "plan",
                    label: "Plan what callers might say",
                    detail: "Pip fills each step with likely replies.",
                    disabled: asking || dirty,
                    hint: dirty ? "Save first" : asking ? "Pip is writing" : undefined,
                    onSelect: onMapScenarios,
                  },
                ]
              : []),
            ...(outcomesByOwner && onRewriteOutcomes
              ? [
                  {
                    id: "done",
                    label: "Rewrite every “Done when…”",
                    detail: "The ones you typed too.",
                    disabled: dirty || outcomesPending,
                    hint: dirty ? "Save first" : outcomesPending ? "Pip is writing" : undefined,
                    onSelect: () => setConfirmRewrite(true),
                  },
                ]
              : []),
          ]}
          trigger={
            <button type="button" className={SECONDARY_BUTTON_SM} disabled={readOnly || mapping} title={readOnly ? refusal : undefined}>
              <span data-place="evening" aria-hidden className="text-(--place)">
                <Sparkles className="h-3.5 w-3.5" />
              </span>
              {mapping ? "Pip is planning…" : "Ask Pip"}
              <ChevronDown aria-hidden className="h-3.5 w-3.5" />
            </button>
          }
        />
      ) : null}
      <ScriptVersions
        versions={versions}
        noun="flow"
        readOnly={readOnly}
        dirty={dirty}
        list={{ open: versionsOpen, onOpenChange: setVersionsOpen }}
        restore={restore}
        onRestore={onRestore}
      />
      <button
        type="button"
        // Stacked, the steps end in their own "Add step".
        className={`${SECONDARY_BUTTON_SM} max-lg:hidden`}
        disabled={readOnly || sections.length >= limits.maxSections}
        title={refusal}
        onClick={addStep}
      >
        <Plus aria-hidden className="h-3.5 w-3.5" />
        Add a step
      </button>
    </>
  );

  // The agent whose voice "Hear it" speaks in; chosen in Set up, prompted for here.
  const flowAgent = useFlowAgent(
    agentId,
    <ChooseAgentPrompt campaignId={campaignId} />,
  );

  // Where the save stands: at the foot of the open editor, or under the flow when none is open.
  const save = async () => {
    const first = issues.find((i) => i.section === selected) ?? issues[0];
    if (first) {
      showIssue(first);
      return;
    }
    sent.current = JSON.stringify(draft);
    try {
      await onSave(draft, base.current);
    } catch {
      // Refused: the reason shows beside this button (`saveError`).
      sent.current = null;
    }
  };
  // Opens the box and the part of it that is not finished, with the cursor in the field.
  const showIssue = (issue: Issue) => {
    if (!issue.section) return;
    setSelected(issue.section);
    openPart(issue.section, issue.field);
    focusUnfinished();
  };
  const discard = () => {
    base.current = { expectedDigest: stamp, editedFrom: script };
    setDraft(script);
    setPast([]);
    setFuture([]);
  };
  const saveControls = (foot: boolean) => {
    const refused =
      saveError == null ? null : isScriptChangedElsewhere(saveError) && onReload ? (
        <ScriptChangedElsewhere error={saveError} onReload={onReload} />
      ) : (
        <ProblemNotice error={saveError} />
      );
    const keep = (
      <ActionButton variant="primary-sm" status={saving ? "pending" : "idle"} pendingLabel="Saving…" onClick={save}>
        Save flow
      </ActionButton>
    );
    const drop = (
      <ActionButton variant="secondary-sm" disabled={saving} onClick={discard}>
        Discard changes
      </ActionButton>
    );
    const unfinished = issues.length > 0 ? <p className="text-meta text-danger">{issues[0].message}</p> : null;
    return foot ? (
      <>
        {refused || unfinished ? (
          <div className="order-first w-full space-y-2">
            {unfinished}
            {refused}
          </div>
        ) : null}
        {drop}
        {keep}
      </>
    ) : (
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {keep}
        {drop}
        {unfinished}
        {refused ? <div className="w-full">{refused}</div> : null}
      </div>
    );
  };

  // The steps and the chosen scenario's editor; on a phone the steps stack.
  const body = () => (
    <>
    {checks.isError && <ChecksUnread onRetry={() => void checks.refetch()} />}
    <ScenarioFlow
      agent={flowAgent}
      hear={hear}
      script={draft}
      limits={limits}
      issues={issues}
      languages={languages}
      selected={selected}
      readOnly={readOnly}
      outcomesPending={outcomesPending}
      wide={desktop}
      onSelect={choose}
      onChange={commit}
      onUndo={undo}
      writeExamples={writeExamples}
      rewriteOpening={rewriteOpening}
      // A campaign only places calls and they open on `opening_line` (`openingOf`).
      direction="outbound"
      warnings={warnings}
      ask={part}
      foot={dirty ? saveControls(true) : undefined}
    />
    </>
  );

  const saveBar = () => (dirty && !selected ? saveControls(false) : null);

  return (
    // eslint-disable-next-line jsx-a11y/no-static-element-interactions -- Ctrl+Z / Ctrl+Y for the buttons in it
    <div ref={root} className="mt-5 scroll-mt-20" onKeyDown={onKeys}>
      <BesidePanel open={desktop && !folded && !full && selected !== null}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="flex items-center gap-1 text-body font-semibold text-ink">
            <button
              type="button"
              aria-expanded={!folded}
              onClick={(e) => {
                keepInView(e.currentTarget);
                setFolded(!folded);
              }}
              className="relative inline-flex items-center gap-1.5 after:absolute after:-inset-x-1.5 after:-inset-y-1 after:rounded-md after:transition-colors after:duration-(--duration-fast) after:content-[''] hover:after:bg-ink/[0.05] touch:min-h-11 touch:after:-inset-y-0"
            >
              <ChevronDown
                aria-hidden
                className={`h-4 w-4 transition-transform ${folded ? "-rotate-90" : ""}`}
              />
              <Workflow aria-hidden className="h-4 w-4 text-ink-muted" />
              <span>
                Call steps{" "}
                <span className="text-meta font-normal text-ink-muted">
                  {flowCount(sections)}
                </span>
              </span>
            </button>
            {folded ? null : (
              <InfoTip label="the call steps">
                <p>{HOW_IT_READS[desktop ? "wide" : "stacked"]}</p>
                <p>“Done when…”: {OUTCOME_HINT}</p>
                {desktop ? <p>{THEN_HINT}</p> : null}
              </InfoTip>
            )}
          </h3>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          {/* Full screen has its own: two would each open the one Versions list. */}
          {!folded && !full && toolbar}
          {desktop && (
            <button
              type="button"
              className={SECONDARY_BUTTON_SM}
              onClick={() => setFull(true)}
            >
              <Maximize2 aria-hidden className="h-3.5 w-3.5" />
              <span className="sr-only">Open full screen</span>
            </button>
          )}
        </div>
      </div>

      {!folded && !full && (
        <>
          {body()}
          {saveBar()}
        </>
      )}
      </BesidePanel>

      {confirmRewrite && rewriteOutcomes && onRewriteOutcomes && (
        <ConfirmDialog
          title="Let Pip rewrite every “Done when…”?"
          confirmLabel="Rewrite them"
          pendingLabel="Asking Pip"
          cancelLabel="Keep them"
          status={rewriteOutcomes.status}
          error={rewriteOutcomes.error ?? null}
          onCancel={() => {
            rewriteOutcomes.reset();
            setConfirmRewrite(false);
          }}
          onConfirm={() =>
            void onRewriteOutcomes().then(
              () => setConfirmRewrite(false),
              () => undefined,
            )
          }
        >
          <span className="block">
            Pip writes every step&apos;s “Done when…” again, ones you typed included.
            After that, Pip keeps its own up to date and never touches one
            you change.
          </span>
        </ConfirmDialog>
      )}

      {full && (
        <FullScreen
          title="Call steps"
          editing={selected !== null}
          // Escape closes the editor first, then this.
          onEscape={() => (selected === null ? setFull(false) : choose(null))}
          onClose={() => setFull(false)}
        >
          <div className="flex flex-wrap items-start justify-between gap-3">
            <p className="text-meta text-ink-muted">
              Choose a box to change it, then pick where it goes next. Save keeps the changes.
            </p>
            <div className="flex flex-wrap items-center gap-2">{toolbar}</div>
          </div>
          {body()}
          {saveBar()}
        </FullScreen>
      )}
    </div>
  );
}

/**
 * The flow on nearly the whole window, over the page; Escape or Close returns. The dialog
 * focus contract is `useFocusTrap`'s, as in `ModalDialog`: focus moves in, Tab stays inside,
 * Escape closes and focus goes back to "Open full screen".
 */
function FullScreen({
  title,
  editing,
  onEscape,
  onClose,
  children,
}: {
  title: string;
  /** A box's editor is open over its right side. */
  editing: boolean;
  onEscape: () => void;
  onClose: () => void;
  children: ReactNode;
}) {
  const panel = useRef<HTMLDivElement>(null);
  const [host, setHost] = useState<HTMLElement | null>(null);
  useEffect(() => setHost(panel.current), []);
  useFocusTrap(panel, true, onEscape, "container");
  useEffect(() => {
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = overflow;
    };
  }, []);
  return createPortal(
    <div className="fixed inset-0 z-modal bg-ink/50 p-4">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="relative flex h-full flex-col overflow-hidden rounded-card bg-app p-5 shadow-card"
      >
        <PanelHost.Provider value={host}>
          {/* The head makes way too, or the editor would stand over its Close. */}
          <BesidePanel open={editing} className="flex min-h-0 flex-1 flex-col">
            <div className="mb-3 flex shrink-0 items-center justify-between gap-3">
              <h2 className="flex items-center gap-1.5 text-heading text-ink">
                <Workflow aria-hidden className="h-5 w-5 text-ink-muted" />
                {title}
              </h2>
              <button
                type="button"
                className={SECONDARY_BUTTON_SM}
                onClick={onClose}
                aria-label="Close full screen"
              >
                <X aria-hidden className="h-3.5 w-3.5" />
                Close
              </button>
            </div>
            <ScrollRegion
              label={title}
              edgeCue={false}
              className="min-h-0 flex-1 overflow-y-auto"
            >
              {children}
            </ScrollRegion>
          </BesidePanel>
        </PanelHost.Provider>
      </div>
    </div>,
    document.body,
  );
}

/** Puts the cursor in the unfinished field once the editor has opened on its part. */
function focusUnfinished(frames = 20): void {
  window.requestAnimationFrame(() => {
    const field = Array.from(document.querySelectorAll<HTMLElement>("[aria-invalid='true']")).find(
      (each) => each.closest("aside, [role=dialog]") && !each.closest("[hidden]"),
    );
    if (field) field.focus();
    else if (frames > 0) focusUnfinished(frames - 1);
  });
}

/** How to read the picture, in each of its two shapes. */
const HOW_IT_READS = {
  wide: "Each column is a step of the call; each box is something the caller might say.",
  stacked: "Each card is a step of the call; each row is something the caller might say.",
} as const;

function flowCount(sections: ReturnType<typeof sectionsOf>): string {
  const items = placed(sections);
  const steps = new Set(items.map((p) => p.step)).size;
  return `${steps} ${steps === 1 ? "step" : "steps"} · ${items.length} ${items.length === 1 ? "reply" : "replies"}`;
}
