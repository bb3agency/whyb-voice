"use client";

import { useEffect, useRef, useState, type ComponentType } from "react";
import {
  Bell,
  Clock,
  CornerDownRight,
  Flag,
  GitBranch,
  MessageCircle,
  Phone,
  Tag,
  UserPlus,
  Zap,
} from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { RowMenu, type MenuItem } from "@/components/arc/menu";
import { ConfirmDialog } from "@/components/confirmDialog";
import { EmptyState } from "@/components/console/emptyState";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { ProblemNotice, formatCount } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import {
  useEditFollowUp,
  useReloadFollowUp,
  useRestoreFollowUpDraft,
  type FollowUpOut,
  type FollowUpStep,
  type FollowUpStepKind,
} from "@/lib/api/followUps";

import { editsFor, stepLines } from "../followUpCopy";
import { isFollowUpConflict, useConflictToast } from "./conflict";
import { StepEditDialog, type EditMode } from "./StepEditDialog";

const KIND_ICON: Record<FollowUpStepKind, ComponentType<{ className?: string }>> = {
  call: Phone,
  decide: GitBranch,
  wait: Clock,
  whatsapp: MessageCircle,
  assign: UserPlus,
  set_status: Tag,
  tell_team: Bell,
  action: Zap,
  end: Flag,
};

/** The DOM id of a step's row, so a publish problem can open it. */
export function stepAnchor(stepId: string): string {
  return `follow-up-step-${stepId}`;
}

/** Scroll a step into view and move focus to it, for a reader who pressed its problem. */
export function focusStep(stepId: string): void {
  const row = document.getElementById(stepAnchor(stepId));
  if (!row) return;
  row.scrollIntoView?.({ block: "center", behavior: "smooth" });
  row.focus({ preventScroll: true });
}

/** A step to open, and which of its problems was pressed (`code` of `FollowUpOut.problems`). */
export interface AskedStep {
  stepId: string;
  code: string;
}

/** The small editor that puts a problem right, or null where Pip has to. */
function editorFor(step: FollowUpStep, code: string): EditMode | null {
  const can = editsFor(step);
  if (code.startsWith("agent_")) return can.agent ? "agent" : null;
  if (code.startsWith("template_")) return can.template ? "template" : null;
  if (code === "too_many_days") return can.wait ? "wait" : null;
  return null;
}

/** Indentation per branch level. Bounded so a deep tree still fits a phone. */
const INDENT = ["", "pl-5 sm:pl-8", "pl-10 sm:pl-16", "pl-14 sm:pl-24"];

/**
 * The steps, top to bottom, with each `decide`'s branches indented under their outcome.
 * Each step is one line (the server's `summary`) and a ⋯ menu of the small edits its kind
 * allows; anything else is Pip's job.
 */
export function StepsTab({
  followUp,
  canEdit,
  asked,
  onAsked,
  here,
  onHere,
}: {
  followUp: FollowUpOut;
  canEdit: boolean;
  asked: AskedStep | null;
  /** It was opened, so the next press on the same problem opens it again. */
  onAsked: () => void;
  /** How many are at each step now; undefined until that is read. */
  here: ReadonlyMap<string, number> | undefined;
  onHere: (stepIds: readonly string[], words: string) => void;
}) {
  const { session } = useClientRealm();
  const edit = useEditFollowUp(session, followUp.id);
  /** The draft as it was before the last change, for the toast's Undo. */
  const before = useRef<FollowUpOut | null>(null);
  const restore = useRestoreFollowUpDraft(session, followUp.id);
  useActionFeedback(restore, {
    successToast: "Put back",
    errorDisplay: (error) => (isFollowUpConflict(error) ? "inline" : "toast"),
    errorTitle: "Could not put it back",
  });
  const reload = useReloadFollowUp(session, followUp.id);
  const conflict = useConflictToast();
  const feedback = useActionFeedback(edit, {
    errorDisplay: "inline",
    successToast: (_data, body) =>
      body.step_edits?.some((stepEdit) => stepEdit.remove) ? "Step removed" : "Saved to the draft",
    successDescription: "Publish to use it.",
    undo: (after) => {
      const was = before.current;
      if (was) restore.mutate({ draft: was, after: after.updated_at }, { onError: conflict });
    },
  });
  // `began` is the version each was opened on. The page reads the Follow-up again behind an open
  // dialog, so naming the version on screen would write over a change nobody here has seen.
  const [editing, setEditing] = useState<{ step: FollowUpStep; mode: EditMode; began: string } | null>(null);
  const [removing, setRemoving] = useState<{ step: FollowUpStep; began: string } | null>(null);

  const updatedAt = followUp.updated_at;
  const steps = followUp.steps;
  useEffect(() => {
    if (!asked) return;
    onAsked();
    const step = steps.find((each) => each.id === asked.stepId);
    if (!step) return;
    // The row takes focus first: it is where a reader lands when the editor closes.
    focusStep(step.id);
    const mode = canEdit ? editorFor(step, asked.code) : null;
    if (mode) setEditing({ step, mode, began: updatedAt });
  }, [asked, onAsked, steps, canEdit, updatedAt]);

  if (followUp.steps.length === 0) {
    return <EmptyState message="No steps yet." hint="Ask Pip to add them." align="start" />;
  }

  const problemsByStep = new Map<string, string[]>();
  for (const problem of followUp.problems) {
    if (!problem.step_id) continue;
    problemsByStep.set(problem.step_id, [...(problemsByStep.get(problem.step_id) ?? []), problem.message]);
  }

  const open = (step: FollowUpStep, mode: EditMode) => setEditing({ step, mode, began: followUp.updated_at });
  const loadLatest = async () => {
    const latest = await reload();
    const step = latest.steps.find((each) => each.id === editing?.step.id);
    // Somebody took the step out, so there is nothing left to change.
    if (!step) conflict(edit.error);
    setEditing((now) => (now && step ? { ...now, step, began: latest.updated_at } : null));
    edit.reset();
  };

  const menuFor = (step: FollowUpStep): MenuItem[] => {
    const can = editsFor(step);
    const items: MenuItem[] = [];
    if (can.wait) {
      items.push({
        id: "wait",
        label: "Change the wait",
        onSelect: () => open(step, "wait"),
      });
    }
    if (can.template) {
      items.push({ id: "template", label: "Change the message", onSelect: () => open(step, "template") });
    }
    if (can.agent) {
      items.push({ id: "agent", label: "Change who calls", onSelect: () => open(step, "agent") });
    }
    items.push({
      id: "remove",
      label: "Remove this step",
      tone: "danger",
      separated: items.length > 0,
      onSelect: () => {
        edit.reset();
        setRemoving({ step, began: followUp.updated_at });
      },
    });
    return items;
  };

  return (
    <>
      <ol aria-label="Steps">
        {stepLines(followUp.steps).map((line, index) => {
          const indent = INDENT[Math.min(line.depth, INDENT.length - 1)];
          if (line.type === "end") {
            return (
              <li key={`end-${index}`} className={`${indent} pb-3`}>
                <BranchLabel text={line.branch} />
                <p className="pl-11 text-meta text-ink-muted">Stops here</p>
              </li>
            );
          }
          if (line.type === "goto") {
            return (
              <li key={`goto-${index}`} className={`${indent} pb-3`}>
                {line.branch && <BranchLabel text={line.branch} />}
                <p className="flex items-center gap-1 pl-11 text-meta text-ink-muted">
                  <CornerDownRight aria-hidden className="h-3.5 w-3.5 shrink-0" />
                  Then:
                  <button type="button" className={TEXT_ACTION_SM} onClick={() => focusStep(line.step.id)}>
                    {line.step.summary}
                  </button>
                </p>
              </li>
            );
          }
          const { step } = line;
          const Icon = KIND_ICON[step.kind] ?? Flag;
          const problems = problemsByStep.get(step.id) ?? [];
          return (
            <li key={step.id} className={`${indent} group/step`}>
              {line.branch && <BranchLabel text={line.branch} />}
              <div
                id={stepAnchor(step.id)}
                tabIndex={-1}
                // The line runs from this step's mark to the next one's, so the list reads as one journey.
                className="relative flex items-start gap-3 rounded-md pb-4 outline-none before:absolute before:bottom-0 before:left-4 before:top-8 before:w-px before:bg-line group-last/step:pb-0 group-last/step:before:hidden focus-visible:ring-2 focus-visible:ring-brand"
              >
                <span
                  aria-hidden
                  className={`flex size-8 shrink-0 items-center justify-center rounded-full ${problems.length ? "bg-warn-soft text-warn" : "bg-chip-neutral text-ink-muted"}`}
                >
                  <Icon className="size-4" />
                </span>
                <div className="min-w-0 flex-1 pt-1">
                  <p className="text-body text-ink [overflow-wrap:anywhere]">{step.summary}</p>
                  {problems.map((message) => (
                    <p key={message} className="text-meta text-warn">
                      {message}
                    </p>
                  ))}
                </div>
                <HereTag count={here?.get(step.id) ?? 0} where={step.summary} onPress={() => onHere([step.id], step.summary)} />
                {canEdit && <RowMenu label={step.summary} items={menuFor(step)} />}
              </div>
            </li>
          );
        })}
      </ol>

      {editing && (
        <StepEditDialog
          step={editing.step}
          dayLimit={followUp.day_limit}
          mode={editing.mode}
          pending={edit.isPending}
          error={edit.error}
          onLoadLatest={isFollowUpConflict(edit.error) ? loadLatest : null}
          onClose={() => {
            edit.reset();
            setEditing(null);
          }}
          onSave={(stepEdit) => {
            before.current = followUp;
            edit.mutate(
              { step_edits: [stepEdit], expected_updated_at: editing.began },
              { onSuccess: () => setEditing(null) },
            );
          }}
        />
      )}

      {removing && (
        <ConfirmDialog
          title="Remove this step?"
          confirmLabel="Remove it"
          pendingLabel="Removing…"
          cancelLabel="Keep it"
          status={feedback.status}
          error={edit.error && !isFollowUpConflict(edit.error) ? edit.error : null}
          onCancel={() => {
            edit.reset();
            setRemoving(null);
          }}
          onConfirm={() => {
            before.current = followUp;
            // The dialog stays until the answer: closed at once, a refusal brought the row back
            // with nobody asked to look.
            edit.mutate(
              { step_edits: [{ step_id: removing.step.id, remove: true }], expected_updated_at: removing.began },
              {
                onSuccess: () => setRemoving(null),
                onError: (error) => {
                  if (conflict(error)) setRemoving(null);
                },
              },
            );
          }}
        >
          <p className="font-semibold text-ink">{removing.step.summary}</p>
          <p>Only the draft changes. Publish to use it.</p>
        </ConfirmDialog>
      )}
      {edit.error && !editing && !removing && !isFollowUpConflict(edit.error) ? (
        <div className="mt-3">
          <ProblemNotice error={edit.error} />
        </div>
      ) : null}
    </>
  );
}

/** How many stand at a step now, which opens them. Nothing where nobody does. */
export function HereTag({ count, where, onPress }: { count: number; where: string; onPress: () => void }) {
  if (count === 0) return null;
  return (
    <button
      type="button"
      data-place="rose"
      onClick={onPress}
      aria-label={`${formatCount(count)} here now: ${where}`}
      className="press inline-flex min-h-7 shrink-0 items-center whitespace-nowrap rounded-full bg-(--place-tint) px-2.5 text-meta font-semibold text-(--place) hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
    >
      {formatCount(count)} here
    </button>
  );
}

function BranchLabel({ text }: { text: string }) {
  return (
    <p className="mb-1.5 text-meta font-semibold text-ink-muted">
      If {text.toLowerCase() === "anything else" ? "anything else" : `“${text}”`}
    </p>
  );
}
