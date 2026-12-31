"use client";

/**
 * HOW THEY SPEAK (D-996): the one training every agent of the account is given (founder, 16 Nov
 * 2026), the way a company trains everyone it hires before assigning them work. A tab of What
 * your agents know: the other tabs hold the facts agents look up, this one how they behave.
 * Each campaign and inbound line keeps its own script on top of it.
 *
 * Three rows, each saying what it holds:
 *  1. About the business: the owner's own words, many lines.
 *  2. The training: Pip writes it by itself in the background (D-1034) from 1, the business
 *     profile and every source on this page, saves it live, and rewrites it when they change.
 *     The owner can still edit it (Pip keeps their edits in every rewrite) or press Rewrite
 *     now, which runs the same job; there is no second writer.
 *  3. How to say names: one list every agent follows (`SaidNames`).
 *
 * It has no sources of its own: what Pip reads is added with the page's Add area, once.
 */

import { useState } from "react";
import { GraduationCap, Store } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { ExpandableText } from "@/components/arc/expandable-text";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { OPEN_ROW_QUIET } from "@/components/console/openRowQuiet";
import { Panel } from "@/components/console/panel";
import { STATE_DOT, StatusPill } from "@/components/console/statusPill";
import {
  FIELD,
  NoticeBox,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import {
  useClearTrainingProposal,
  useCompanyTraining,
  useRequestTraining,
  useSaveOverview,
  useSaveTraining,
  type CompanyTraining,
  type MissingPart,
  type WriteReason,
} from "@/lib/api/companyTraining";
import { useAiWithheld, useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";
import { useVerticalExamples } from "@/lib/useVerticalExamples";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { EVEN_ROWS, RowValue } from "@/components/console/rowValue";
import { say } from "@/lib/words/say";
import { FoldGroup, FoldSection, openFold } from "../campaigns/FoldSection";
import { PipAskRefused, PipFailed } from "../campaigns/PipScriptStatus";
import { SaidNames } from "./SaidNames";

export const TAB_LEAD = "Every agent learns this before any line or campaign script.";
export const OVERVIEW_HINT = "What is your business, and how should agents talk?";
export const TRAINING_HINT = "What every agent is given.";

export function HowTheySpeak() {
  const { session } = useClientRealm();
  const training = useCompanyTraining(session);
  const write = useWriteAccess(session, "org:manage", "change the company training");
  const canWrite = write.allowed;
  const refusal = write.reason ?? undefined;
  const reload = async () => {
    const read = await training.refetch({ throwOnError: true });
    if (!read.data) throw new Error("No answer yet.");
    return read.data;
  };

  return (
    <div className="space-y-3">
      <RestrictionNote reason={write.reason} />
      {!training.data ? (
        <>
          <p className="text-body text-ink-muted">{TAB_LEAD}</p>
          <Panel>
            {training.isLoading ? (
              <Skeleton rows={4} label="Loading the company training" />
            ) : (
              <ProblemNotice
                what="The company training did not load."
                error={training.error ?? new Error("No answer yet.")}
                onRetry={() => training.refetch()}
              />
            )}
          </Panel>
        </>
      ) : (
        <div>
        {/* The line Open all stands on. */}
        <p className="mb-3 px-0.5 text-body text-ink-muted sm:flex sm:h-9 sm:items-center touch:sm:h-12 sm:pr-28">{TAB_LEAD}</p>
        <FoldGroup rows className={`${EVEN_ROWS} ${OPEN_ROW_QUIET}`}>
          <Overview data={training.data} canWrite={canWrite} refusal={refusal} reload={reload} />
          <Training data={training.data} canWrite={canWrite} refusal={refusal} />
          <SaidNames data={training.data} canWrite={canWrite} refusal={refusal} reload={reload} />
        </FoldGroup>
        </div>
      )}
    </div>
  );
}

type Props = { data: CompanyTraining; canWrite: boolean; refusal?: string };

function Overview({ data, canWrite, refusal, reload }: Props & { reload: () => Promise<CompanyTraining> }) {
  const { session } = useClientRealm();
  const [editing, setEditing] = useState(data.overview.trim() === "");
  const [text, setText] = useState(data.overview);
  const save = useSaveOverview(session);
  useActionFeedback(save, { errorDisplay: "inline", successToast: say("Saved. Pip updates the training from it.") });
  // This business's own one-line description once its copy is written, a neutral one before.
  const placeholder = `For example: ${useVerticalExamples().businessLine}`;
  // What the edit began from: words saved elsewhere since then would be replaced by this save.
  const [began, setBegan] = useState(data.overview);
  const changedElsewhere = editing && data.overview !== began;
  const dirty = text.trim() !== data.overview.trim() && !(changedElsewhere && text.trim() === began.trim());
  useUnsavedGuard(editing && dirty);
  // Nothing typed yet, so the box follows what was saved.
  if (changedElsewhere && !dirty) {
    setText(data.overview);
    setBegan(data.overview);
  }

  const cancel = () => {
    setText(data.overview);
    setBegan(data.overview);
    save.reset();
    setEditing(data.overview.trim() === "");
  };

  return (
    <FoldSection
      id="training-overview"
      title="About the business"
      tone="settings"
      icon={Store}
      hint={OVERVIEW_HINT}
      info="What you sell, who buys, how you talk. Pip updates the training from it."
      // Nothing is written yet: the box to write it in is what this row is for.
      defaultOpen={data.overview.trim() === ""}
      done={data.overview.trim() !== "" && !(editing && dirty)}
      value={
        <RowValue chip={editing && dirty ? "Not saved" : save.error != null ? "Could not save" : null}>
          {data.overview.trim() || "Not written yet"}
        </RowValue>
      }
    >
      {editing ? (
        <>
          <label htmlFor="training-overview-text" className="sr-only">
            About the business
          </label>
          <textarea
            id="training-overview-text"
            className={`${FIELD} min-h-36 w-full resize-y`}
            value={text}
            readOnly={save.isPending}
            maxLength={data.overview_max}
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
              // The words on screen now: any that came in while typing are said above, with what Save does.
              onClick={() =>
                save.mutate(
                  { overview: text, expected_digest: data.overview_digest },
                  { onSuccess: () => setEditing(false) },
                )
              }
            >
              Save
            </ActionButton>
            {data.overview.trim() !== "" && (
              <ActionButton variant="secondary-sm" disabled={save.isPending} onClick={cancel}>
                Cancel
              </ActionButton>
            )}
            <span className="ml-auto text-meta tabular-nums text-ink-muted">
              {text.length.toLocaleString("en-IN")} / {data.overview_max.toLocaleString("en-IN")}
            </span>
          </div>
          {changedElsewhere ? (
            <NoticeBox tone="warn" role="status" title="This changed elsewhere while you were writing" className="mt-3">
              Saving replaces it. Cancel shows it.
            </NoticeBox>
          ) : null}
          {save.error != null && (
            <div className="mt-2 space-y-3">
              <ProblemNotice what="Could not save that." error={save.error} />
              {isChangedElsewhere(save.error) && (
                <LoadTheLatest
                  onLoad={async () => {
                    await reload();
                    save.reset();
                  }}
                />
              )}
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
            {data.overview}
          </ExpandableText>
          <button
            type="button"
            className={`${SECONDARY_BUTTON_SM} mt-3`}
            disabled={!canWrite}
            title={refusal}
            onClick={() => {
              setText(data.overview);
              setBegan(data.overview);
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

/** Why Pip wrote, as the status line names it. Keys are the server's `reasons`. */
const REASON_WORDS: Record<WriteReason, string> = {
  first_agent: "your first agent",
  knowledge_changed: "knowledge changed",
  profile_changed: "business profile changed",
  owner_words: "About the business changed",
  owner_asked: "you asked for it",
};

export function reasonWords(reasons: readonly WriteReason[]): string {
  // A reason this build does not know is left out rather than drawn as an empty word.
  const words = [...new Set(reasons.map((r) => lookup(REASON_WORDS, r)))].filter(Boolean).join(", ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function Training({ data, canWrite, refusal }: Props) {
  const { session } = useClientRealm();
  const rewrite = useRequestTraining(session);
  const withheld = useAiWithheld(session);
  const clear = useClearTrainingProposal(session);
  const save = useSaveTraining(session);
  const rewriteFeedback = useActionFeedback(rewrite, { errorDisplay: "inline" });
  const dismissFeedback = useActionFeedback(clear, { errorTitle: "Could not dismiss it" });
  useActionFeedback(save, { errorDisplay: "inline", successToast: "Saved. Every agent gets it now." });
  const [draft, setDraft] = useState<string | null>(null);
  const unsaved = draft !== null && draft !== data.training;
  useUnsavedGuard(unsaved);
  const missing = (data.last_write?.missing ?? []).filter((part) => lookup(MISSING_WORDS, part)).length;
  const [editedVersion, setEditedVersion] = useState(data.version);
  const proposal = data.proposal;
  // Rewrite now's own operation is the request AND the rewrite it queues: it spins while the
  // proposal is queued or drafting, not only while the request is in flight. The request's
  // short success hold also counts, so the spinner bridges the refetch that brings the
  // proposal instead of flashing a tick before the rewrite has even started.
  const rewriting =
    rewrite.isPending ||
    rewriteFeedback.status === "success" ||
    (proposal != null && proposal.status !== "failed");
  const rewriteStatus: FeedbackStatus = rewriting ? "pending" : rewriteFeedback.status;

  return (
    <FoldSection
      id="training-text"
      title="Training"
      tone="agent"
      icon={GraduationCap}
      hint={TRAINING_HINT}
      info="Each line and campaign script adds to this. A script wins on its own calls. Pip writes this and keeps your edits."
      done={data.training.trim() !== "" && draft === null && proposal == null && missing === 0}
      value={
        <RowValue
          chip={unsaved ? "Not saved" : proposal?.status === "failed" ? "Rewrite failed" : missing > 0 ? `${formatCountOf(missing, "part")} missing` : null}
          tone={proposal?.status === "failed" && !unsaved ? "stop" : "warn"}
        >
          {proposal && proposal.status !== "failed"
            ? "Pip is writing it"
            : data.version > 0
              ? `Version ${data.version}`
              : "Not written yet"}
        </RowValue>
      }
    >
      {save.error != null && (
        <div className="mb-3 space-y-2">
          <ProblemNotice what="Could not save that." error={save.error} />
        </div>
      )}
      {rewrite.error != null && (
        <div className="mb-3">
          <PipAskRefused error={rewrite.error} onRetry={() => rewriteFeedback.run(undefined)} />
        </div>
      )}

      {proposal?.status === "failed" ? (
        <div className="mb-4">
          <PipFailed
            proposal={proposal}
            what="the training"
            canWrite={canWrite && withheld === null}
            retrying={rewrite.isPending}
            dismissing={clear.isPending}
            onRetry={() => rewriteFeedback.run(undefined)}
            onDismiss={() => dismissFeedback.run(proposal.id)}
          />
        </div>
      ) : (
        <WriteStatus data={data} />
      )}

      {draft !== null ? (
        <TrainingEditor
          value={draft}
          max={data.training_max}
          saving={save.isPending}
          canWrite={canWrite}
          refusal={refusal}
          onChange={setDraft}
          onSave={() =>
            save.mutate({ training: draft, version: editedVersion }, { onSuccess: () => setDraft(null) })
          }
          onCancel={() => {
            save.reset();
            setDraft(null);
          }}
        />
      ) : (
        <div>
          {data.training.trim() ? (
            <ExpandableText
              lines={8}
              moreLabel="Show all"
              lessLabel="Show less"
              className="text-body text-ink"
              textClassName="whitespace-pre-wrap [overflow-wrap:anywhere]"
            >
              {data.training}
            </ExpandableText>
          ) : (
            <p className="text-body text-ink-muted">{proposal ? "Pip is on it." : EMPTY_TRAINING}</p>
          )}
          <div className="mt-4 flex flex-wrap items-center gap-2">
            <button
              type="button"
              className={SECONDARY_BUTTON_SM}
              disabled={!canWrite}
              title={refusal}
              onClick={() => {
                save.reset();
                setEditedVersion(data.version);
                setDraft(data.training);
              }}
            >
              {data.training.trim() ? "Edit training" : "Write it myself"}
            </button>
            <ActionButton
              variant="secondary-sm"
              status={rewriteStatus}
              pendingLabel={rewrite.isPending ? "Starting…" : "Rewriting…"}
              disabled={!canWrite || withheld !== null}
              title={withheld ?? refusal}
              onClick={() => rewriteFeedback.run(undefined)}
            >
              Rewrite now
            </ActionButton>
          </div>
        </div>
      )}
    </FoldSection>
  );
}

export const EMPTY_TRAINING = "Pip writes this once you add your first agent.";

/**
 * One line on Pip's write: writing now, about to, or when it last wrote and why. Chips say
 * what it kept; the facts newer knowledge replaced sit behind a tap.
 */
function WriteStatus({ data }: { data: CompanyTraining }) {
  const proposal = data.proposal;
  const last = data.last_write;
  const writing = proposal && proposal.status !== "failed" ? proposal : null;
  if (!writing && !last && !data.owner_edited) return null;
  return (
    <div className="mb-4 space-y-1">
      {/* The last write's notes stay under this while Pip writes, so the buttons below do not move
          from under the finger that pressed one of them. */}
      {writing ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 gap-y-1">
          <StatusPill tone="info" dot={`${STATE_DOT.waiting} animate-pulse motion-reduce:animate-none`}>
            {writing.status === "drafting" ? "Pip is rewriting it" : "Pip rewrites it shortly"}
          </StatusPill>
          {writing.reasons.length > 0 && (
            <span className="text-meta text-ink-muted">{reasonWords(writing.reasons)}</span>
          )}
        </p>
      ) : (
        <p className="flex flex-wrap items-center gap-x-3 gap-y-1">
          {last && (
            <StatusPill tone="ok">
              Pip wrote it {formatIST(last.at)}
            </StatusPill>
          )}
          {last && last.reasons.length > 0 && (
            <span className="text-meta text-ink-muted">{reasonWords(last.reasons)}</span>
          )}
          {last && last.owner_edits_kept > 0 && (
            <span className="text-meta text-ink-muted">Your edits kept: {last.owner_edits_kept}</span>
          )}
          {data.owner_edited && <StatusPill tone="neutral">Has your edits</StatusPill>}
        </p>
      )}
      {last?.disclosure && <p className="text-meta text-ink-muted">{last.disclosure}</p>}
      {last?.missing && last.missing.length > 0 && <MissingParts missing={last.missing} />}
      {last && last.superseded.length > 0 && (
        <details className="text-meta text-ink-muted">
          <summary className="cursor-pointer hover:text-ink">Newer knowledge replaced {last.superseded.length}</summary>
          <ul className="mt-1 space-y-1">
            {last.superseded.map((fact) => (
              <li key={fact} className="[overflow-wrap:anywhere]">
                {fact}
              </li>
            ))}
          </ul>
        </details>
      )}
    </div>
  );
}

const MISSING_WORDS: Record<MissingPart, string> = {
  business: "what your business does",
  offer: "what you sell or provide",
  customers: "who your customers are",
};

/**
 * What Pip could not describe without guessing, and where to say it: Pip leaves such a part
 * out rather than writing it from a source about one piece of work (founder, 24 Nov 2026).
 */
function MissingParts({ missing }: { missing: readonly MissingPart[] }) {
  const said = missing.map((part) => lookup(MISSING_WORDS, part)).filter(Boolean);
  if (said.length === 0) return null;
  const list = said.length > 1 ? `${said.slice(0, -1).join(", ")} and ${said.at(-1)}` : said[0];
  return (
    <NoticeBox tone="warn" title="Pip needs more about your business" className="mt-2">
      <p>Your knowledge does not say {list}.</p>
      <p>Write it under About the business, or add a file.</p>
      {/* The row it leads to may be folded. */}
      <a href="#training-overview" onClick={() => openFold("training-overview")} className={`${SECONDARY_BUTTON_SM} mt-2 inline-flex`}>
        Write about the business
      </a>
    </NoticeBox>
  );
}

function TrainingEditor({
  value,
  max,
  saving,
  canWrite,
  refusal,
  onChange,
  onSave,
  onCancel,
}: {
  value: string;
  max: number;
  saving: boolean;
  canWrite: boolean;
  refusal?: string;
  onChange: (text: string) => void;
  onSave: () => void;
  onCancel: () => void;
}) {
  return (
    <div>
      <label htmlFor="training-editor" className="sr-only">
        Training
      </label>
      <textarea
        id="training-editor"
        className={`${FIELD} min-h-72 w-full resize-y`}
        value={value}
        // Words typed while it saves would go with the editor when it closes.
        readOnly={saving}
        maxLength={max}
        disabled={!canWrite}
        title={refusal}
        onChange={(e) => onChange(e.target.value)}
      />
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <ActionButton
          variant="primary-sm"
          status={saving ? "pending" : "idle"}
          pendingLabel="Saving…"
          disabled={!canWrite}
          title={refusal}
          onClick={onSave}
        >
          Save for every agent
        </ActionButton>
        <ActionButton variant="secondary-sm" disabled={saving} onClick={onCancel}>
          Cancel
        </ActionButton>
        <span className="ml-auto text-meta tabular-nums text-ink-muted">
          {value.length.toLocaleString("en-IN")} / {max.toLocaleString("en-IN")}
        </span>
      </div>
    </div>
  );
}
