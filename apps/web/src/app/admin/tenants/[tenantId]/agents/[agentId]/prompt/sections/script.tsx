"use client";

import { EmptySketch } from "@/components/console/emptySketch";
import Link from "next/link";
import { useRef, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ConfirmDialog } from "@/components/confirmDialog";
import { EmptyState } from "@/components/console/emptyState";
import { useFormValidation } from "@/components/formValidation";
import { SavedNote, StatusPill } from "@/components/admin/kit";
import { Panel } from "@/components/console/panel";
import { Section, TEXT_ACTION } from "@/components/console/section";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
  Skeleton,
  formatIST,
} from "@/components/ui";
import type { useAdminAccess } from "@/app/admin/access";
import {
  usePromptHistory,
  useRollbackPrompt,
  useWritePrompt,
  type PromptVersion,
} from "@/lib/api/prompts";
import type { PendingState } from "@/lib/api/publishing";
import { resetIfSettled } from "@/app/admin/resetIfSettled";

import { VersionWords } from "./versionWords";

/**
 * Whether a saved version waits for Apply, as the server decides it: only an agent that is
 * `live` AND on the voice platform stages (`prompts.py::write_prompt_version`). A draft,
 * ready or paused agent uses each save at once, and a published one is re-sent with it.
 * `undefined` while the pending read has not answered, so no sentence claims either lane.
 */
export function savesStage(pending: PendingState | undefined): boolean | undefined {
  if (!pending) return undefined;
  return pending.agent_status === "live" && pending.published;
}

/** One sentence for what pressing Save does to this agent, from `savesStage`. */
export function saveConsequence(pending: PendingState | undefined): string {
  const stages = savesStage(pending);
  if (stages === undefined) return "Every save is a new version.";
  return stages
    ? "Each save waits for Apply to live calls."
    : "Not taking calls, so each save is used at once.";
}

/** The rollback consequence, said in the list and again in the confirmation. */
const ROLLBACK_RULE =
  "Rolling back makes a new version and applies it at once.";

/**
 * THE SCRIPT SECTION: write the next version, and the history it joins.
 *
 * The editor is the screen's primary surface (UX §1: the most-edited control is the one
 * that is found first) and its draft is OWNED BY THE PAGE, not by this section, so moving
 * to Voice and back never loses typing and the screen assistant's fill lands in the same
 * state the textarea renders.
 *
 * On an agent taking calls saving STAGES; a rollback does not — it goes live at once, which
 * is why it alone asks first and repeats the rule inside the question.
 */
export function ScriptSection({
  tenantId,
  agentId,
  pending,
  write,
  body,
  notes,
  onBody,
  onNotes,
  onWritten,
}: {
  tenantId: string;
  agentId: string;
  pending: PendingState | undefined;
  write: ReturnType<typeof useAdminAccess>;
  body: string;
  notes: string;
  onBody: (value: string) => void;
  onNotes: (value: string) => void;
  /** Saving or rolling back moves the staged state the Publishing part renders. */
  onWritten: () => void;
}) {
  const history = usePromptHistory(tenantId, agentId);
  const newVersion = useWritePrompt(tenantId, agentId);
  const rollback = useRollbackPrompt(tenantId, agentId);
  const newVersionFeedback = useActionFeedback(newVersion, { errorDisplay: "inline" });
  // The dialog closes on success, so the outcome is said where the operator lands.
  const rollbackFeedback = useActionFeedback(rollback, {
    errorDisplay: "inline",
    successToast: (_data, vars) =>
      savesStage(pending)
        ? `Rolled back to v${vars.version}. Callers hear it now.`
        : `Rolled back to v${vars.version}. The agent uses it from now on.`,
  });
  const valid = useFormValidation();
  const [confirming, setConfirming] = useState<PromptVersion | null>(null);
  const editor = useRef<HTMLDivElement>(null);

  return (
    <div ref={editor} className="flex min-w-0 scroll-mt-4 flex-col gap-(--panel-gap,1.25rem)">
      <Section panel title="New version" headingLevel={3}>
        <form
          className="space-y-4"
          noValidate
          onSubmit={valid.onSubmit(() => {
            newVersion.mutate(
              { body, ...(notes.trim() ? { notes: notes.trim() } : {}) },
              {
                onSuccess: () => {
                  onBody("");
                  onNotes("");
                  onWritten();
                },
              },
            );
          })}
        >
          <label className="block">
            <span className={FIELD_LABEL}>The agent&apos;s instructions</span>
            <textarea
              {...valid.field("body", "Write the agent's instructions.")}
              required
              minLength={20}
              rows={12}
              value={body}
              disabled={!write.allowed}
              // The box is emptied once it is saved, and what was typed meanwhile would go with it.
              readOnly={newVersion.isPending}
              onChange={(ev) => onBody(ev.target.value)}
              placeholder="The full system prompt for this agent (min 20 characters)."
              className={`${FIELD} font-mono text-meta leading-relaxed`}
            />
          </label>
          {valid.error("body") ?? (
            <p className={FIELD_HINT}>
              This replaces the whole script. To keep today&apos;s words, start from a version below.
            </p>
          )}
          <label className="block">
            <span className={FIELD_LABEL}>What changed and why (optional)</span>
            <input
              value={notes}
              disabled={!write.allowed}
              readOnly={newVersion.isPending}
              onChange={(ev) => onNotes(ev.target.value)}
              maxLength={200}
              className={FIELD}
            />
          </label>
          <div className="flex flex-col items-stretch gap-3 sm:flex-row sm:items-center">
            <ActionButton
              type="submit"
              status={newVersionFeedback.status}
              pendingLabel="Saving…"
              successLabel="Saved"
              /* The 20-character rule is the field's, so the button stays live and a press
                 produces a sentence rather than nothing. */
              disabled={!write.allowed}
            >
              Save as new version
            </ActionButton>
            {/* Whether a save stages or is used at once is the single most expensive thing
                this screen could get wrong, so it is said beside the button and follows
                the agent's state rather than assuming it is taking calls. */}
            <p className="text-meta text-ink-muted">
              {savesStage(pending) === false
                ? "Not taking calls, so this is used at once."
                : savesStage(pending)
                  ? "Callers keep the live version until Apply to live calls."
                  : "Saving makes a new version."}
            </p>
          </div>
          {newVersion.error && <ProblemNotice error={newVersion.error} />}
          {/* The box empties on success, so what became of the words is said here. */}
          {newVersion.data && body === "" && (
            <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
              <SavedNote>
                {savesStage(pending)
                  ? `Saved as v${newVersion.data.version}. Callers do not hear it yet.`
                  : `Saved as v${newVersion.data.version}.`}
              </SavedNote>
              {savesStage(pending) && (
                <Link
                  href={`/admin/tenants/${tenantId}/agents/${agentId}/prompt?section=live`}
                  className={TEXT_ACTION}
                >
                  Apply it
                </Link>
              )}
            </div>
          )}
        </form>
      </Section>

      {rollback.error && (
        <Panel>
          <ProblemNotice error={rollback.error} />
        </Panel>
      )}

      <Section panel title="Version history" headingLevel={3} description={ROLLBACK_RULE}>
        {history.isLoading ? (
          <Skeleton rows={4} />
        ) : history.error || !history.data ? (
          /* A failed read AND a paused one (offline: not loading, `error === null`,
             `data === undefined`) both refuse. `?.length` alone collapsed the paused case
             into "No prompt versions yet" — a false claim, on the screen where an operator
             would then write what they believe is the first version (§52). */
          <ProblemNotice
            what="The version history did not load."
            error={history.error ?? new Error("No answer came back.")}
            onRetry={() => history.refetch()}
          />
        ) : history.data.length ? (
          <ul className="divide-y divide-line">
            {history.data.map((entry) => {
              // The version callers hear while a change waits is not somewhere to go back to: Undo,
              // in Publishing, drops the change.
              const canGoBack = !entry.active && !isLiveVersion(entry, pending);
              return (
              <li key={entry.id} className="flex items-start justify-between gap-x-3 py-2.5 last:pb-0">
                <div className="min-w-0 flex-1 space-y-1">
                  <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 ${canGoBack ? "min-h-8 touch:min-h-11" : ""}`}>
                    <span className="font-mono text-body font-semibold text-ink">v{entry.version}</span>
                    <VersionBadges entry={entry} pending={pending} />
                    <span className="text-meta text-ink-muted">{formatIST(entry.created_at)}</span>
                  </div>
                  {entry.notes && (
                    <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{entry.notes}</p>
                  )}
                  <VersionWords
                    tenantId={tenantId}
                    agentId={agentId}
                    version={entry.version}
                    typed={body}
                    canUse={write.allowed && !newVersion.isPending}
                    onUse={(words) => {
                      onBody(words);
                      editor.current?.scrollIntoView?.({ block: "start" });
                      editor.current?.querySelector("textarea")?.focus({ preventScroll: true });
                    }}
                  />
                </div>
                {canGoBack && (
                  <ActionButton
                    variant="secondary-sm"
                    disabled={rollback.isPending || !write.allowed}
                    onClick={() => {
                      resetIfSettled(rollback);
                      setConfirming(entry);
                    }}
                    className="shrink-0"
                  >
                    Roll back to this
                  </ActionButton>
                )}
              </li>
              );
            })}
          </ul>
        ) : (
          <EmptyState
            message="No prompt versions yet. Write the first one above."
            illustration={
              <EmptySketch kind="knowledge" />
            }
          />
        )}
      </Section>

      {confirming && (
        <ConfirmDialog
          title={`Roll back to v${confirming.version}?`}
          confirmLabel={`Roll back to v${confirming.version}`}
          tone="primary"
          pendingLabel="Rolling back…"
          status={rollbackFeedback.status}
          error={rollback.error}
          onCancel={() => setConfirming(null)}
          onConfirm={() =>
            rollback.mutate(
              { version: confirming.version },
              {
                onSuccess: () => {
                  setConfirming(null);
                  onWritten();
                },
              },
            )
          }
        >
          <p>{ROLLBACK_RULE}</p>
        </ConfirmDialog>
      )}
    </div>
  );
}

/** Whether this is the version in force. The live NUMBER comes from the server: while a script
 *  change is staged the pending row carries it, and with nothing staged the draft pointer and
 *  the live one are equal, which is what `has_pending` false means. */
function isLiveVersion(entry: PromptVersion, pending: PendingState | undefined): boolean {
  if (!pending) return false;
  if (!pending.has_pending) return entry.active;
  return entry.version === pending.pending.find((c) => c.field === "script")?.live_version;
}

/**
 * Which version is staged and which one callers hear.
 *
 * `active` on a history row is the DRAFT pointer (`prompts.py::list_prompt_versions`
 * derives it from `system_prompt_id`), so labelling it "live" — as this page did
 * before two-speed publishing — now says the opposite of the truth.
 *
 * While the pending read is unavailable the badge says "draft" and claims nothing
 * about live: a wrong green badge is worse than a missing one. On an agent not taking
 * calls the version in force is "In use": no caller hears it, so "Live" would be false.
 */
export function VersionBadges({
  entry,
  pending,
}: {
  entry: PromptVersion;
  pending: PendingState | undefined;
}) {
  const isStaged = pending?.has_pending === true && entry.active;
  const isLive = isLiveVersion(entry, pending);

  return (
    <>
      {isLive && <StatusPill tone="ok">{savesStage(pending) ? "Live" : "In use"}</StatusPill>}
      {isStaged && <StatusPill tone="warn">Staged</StatusPill>}
      {entry.active && !isLive && !isStaged && <StatusPill tone="neutral">Draft</StatusPill>}
    </>
  );
}
