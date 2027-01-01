"use client";

/**
 * TRAINING (D-996): what every agent of the account is given (founder, 16 Nov 2026), the way a company
 * trains everyone it hires before assigning them work. A tab of Knowledge: the other tabs hold the facts
 * agents look up, this one how they behave. Each campaign and inbound line keeps its own script on top
 * of it.
 *
 *  1. The business in the owner's own words, many lines.
 *  2. What every agent is given: Pip writes it by itself in the background (D-1034) from 1, the business
 *     details and every source on this page, saves it live, and rewrites it when they change. The owner
 *     can still edit it (Pip keeps their edits in every rewrite) or press Rewrite now, which runs the
 *     same job; there is no second writer.
 *  3. How to say names: one list every agent follows (`SaidNames`).
 *
 * It has no sources of its own: what Pip reads is added with the page's teaching card, once.
 */

import { useEffect, useRef, useState } from "react";
import { CircleAlert, FileUp, GraduationCap, Pencil, RefreshCw, RotateCcw, Store } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { ExpandableText } from "@/components/arc/expandable-text";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { CardName, LightBand, LightTile, TintCard } from "@/components/console/lightCards";
import { Panel } from "@/components/console/panel";
import { STATE_DOT, StatusPill } from "@/components/console/statusPill";
import { PipMark } from "@/components/illustration/pip";
import { FIELD, NoticeBox, ProblemNotice, RestrictionNote, SECONDARY_BUTTON, Skeleton, formatCount, formatIST } from "@/components/ui";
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
import { say } from "@/lib/words/say";

import { PipAskRefused, PipFailed } from "../campaigns/PipScriptStatus";
import { SaidNames } from "./SaidNames";
import { CARD_END, TINT_ROWS } from "./cards";

export const TAB_LEAD = "Learned first. A script wins on its own line or campaign.";
const OVERVIEW_ID = "training-overview";
const OVERVIEW_BOX = "training-overview-text";

export function HowTheySpeak({ onAddFile }: { /** Opens the teaching card on a file; absent for who may not add one. */ onAddFile?: () => void }) {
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
  // Pressed from the card that says what is missing: the words are written in the tile beside it.
  const [writing, setWriting] = useState(0);

  return (
    <div className="space-y-3">
      <div className="mb-4">
        <h2 className="text-title text-ink">How every agent is trained</h2>
        <p className="text-body text-ink-muted">{TAB_LEAD}</p>
      </div>
      <RestrictionNote reason={write.reason} />
      {!training.data ? (
        <Panel>
          {training.isLoading ? (
            <Skeleton rows={4} label="Loading the company training" />
          ) : (
            <ProblemNotice what="The company training did not load." error={training.error ?? new Error("No answer yet.")} onRetry={() => training.refetch()} />
          )}
        </Panel>
      ) : (
        <>
          <LightBand light="evening" className="lg:grid-cols-[1fr_1.45fr]">
            <Overview data={training.data} canWrite={canWrite} refusal={refusal} reload={reload} asked={writing} />
            <Training data={training.data} canWrite={canWrite} refusal={refusal} />
          </LightBand>
          <AfterTheWrite data={training.data} canWrite={canWrite} onWrite={() => setWriting((n) => n + 1)} onAddFile={onAddFile} />
          <SaidNames data={training.data} canWrite={canWrite} refusal={refusal} reload={reload} />
        </>
      )}
    </div>
  );
}

type Props = { data: CompanyTraining; canWrite: boolean; refusal?: string };

function Overview({
  data,
  canWrite,
  refusal,
  reload,
  asked,
}: Props & { reload: () => Promise<CompanyTraining>; /** Each new value opens the box to write in. */ asked: number }) {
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
  const edit = () => {
    if (editing) return;
    setText(data.overview);
    setBegan(data.overview);
    save.reset();
    setEditing(true);
  };
  const latest = useRef(edit);
  latest.current = edit;
  useEffect(() => {
    if (asked === 0) return;
    latest.current();
    window.requestAnimationFrame(() => document.getElementById(OVERVIEW_BOX)?.focus());
  }, [asked]);

  return (
    <LightTile id={OVERVIEW_ID}>
      <CardName icon={Store} place="garden">
        Your business, in your words
      </CardName>
      <div className="mt-3 flex flex-1 flex-col">
        {editing ? (
          <>
            <label htmlFor={OVERVIEW_BOX} className="sr-only">
              Your business, in your words
            </label>
            <textarea
              id={OVERVIEW_BOX}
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
                <ActionButton variant="secondary" disabled={save.isPending} onClick={cancel}>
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
              className="text-heading font-normal! text-ink"
              textClassName="whitespace-pre-wrap [overflow-wrap:anywhere]"
            >
              {data.overview}
            </ExpandableText>
            <div className={CARD_END}>
              <button type="button" className={SECONDARY_BUTTON} disabled={!canWrite} title={refusal} aria-label="Edit: your business, in your words" onClick={edit}>
                <Pencil aria-hidden className="h-4 w-4" />
                Edit
              </button>
            </div>
          </>
        )}
      </div>
    </LightTile>
  );
}

/** Why Pip wrote, as its line goes on to say. Keys are the server's `reasons`. */
const REASON_WORDS: Record<WriteReason, string> = {
  first_agent: "for your first agent",
  knowledge_changed: "when your knowledge changed",
  profile_changed: "when your business details changed",
  owner_words: "when you changed your words",
  owner_asked: "because you asked",
};

/** "when your knowledge changed and because you asked", or nothing. */
export function reasonWords(reasons: readonly WriteReason[]): string {
  // A reason this build does not know is left out rather than drawn as an empty word.
  return [...new Set(reasons.map((r) => lookup(REASON_WORDS, r)))].filter(Boolean).join(" and ");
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
    <LightTile id="training-text">
      <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
        <CardName icon={GraduationCap} place="evening">
          What every agent is given
        </CardName>
        {data.version > 0 ? <p className="text-body tabular-nums text-ink-muted">Version {formatCount(data.version)}</p> : null}
      </div>
      <div className="mt-3 flex flex-1 flex-col">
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
        ) : null}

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
          <div className="flex flex-1 flex-col">
            {data.training.trim() ? (
              <ExpandableText
                lines={6}
                moreLabel="Read all of it"
                lessLabel="Show less"
                className="text-body text-ink"
                textClassName="whitespace-pre-wrap [overflow-wrap:anywhere]"
              >
                {data.training}
              </ExpandableText>
            ) : (
              <p className="text-body text-ink-muted">{proposal ? "Pip is on it." : EMPTY_TRAINING}</p>
            )}
            {proposal?.status === "failed" ? null : <WriteStatus data={data} />}
            <div className={`${CARD_END} gap-2!`}>
              <button
                type="button"
                className={SECONDARY_BUTTON}
                disabled={!canWrite}
                title={refusal}
                onClick={() => {
                  save.reset();
                  setEditedVersion(data.version);
                  setDraft(data.training);
                }}
              >
                <Pencil aria-hidden className="h-4 w-4" />
                {data.training.trim() ? "Edit training" : "Write it myself"}
              </button>
              <ActionButton
                variant="secondary"
                status={rewriteStatus}
                pendingLabel={rewrite.isPending ? "Starting…" : "Rewriting…"}
                disabled={!canWrite || withheld !== null}
                title={withheld ?? refusal}
                onClick={() => rewriteFeedback.run(undefined)}
              >
                <RefreshCw aria-hidden className="h-4 w-4" />
                Rewrite now
              </ActionButton>
            </div>
          </div>
        )}
      </div>
    </LightTile>
  );
}

export const EMPTY_TRAINING = "Pip writes this once you add your first agent.";

/** One line on Pip's write: writing now, about to, or when it last wrote, why, and what it kept. */
function WriteStatus({ data }: { data: CompanyTraining }) {
  const { proposal, last_write: last } = data;
  const writing = proposal && proposal.status !== "failed" ? proposal : null;
  if (!writing && !last && !data.owner_edited) return null;
  const why = reasonWords((writing ?? last)?.reasons ?? []);
  return (
    <div className="mt-3.5 flex items-start gap-2">
      <PipMark size={18} thinking={writing?.status === "drafting"} className="mt-0.5 shrink-0" />
      <div className="min-w-0 space-y-1 text-body text-ink-muted">
        {writing ? (
          <p role="status" className="flex flex-wrap items-center gap-x-2 gap-y-1">
            <StatusPill tone="info" dot={`${STATE_DOT.waiting} animate-pulse motion-reduce:animate-none`}>
              {writing.status === "drafting" ? "Pip is rewriting it" : "Pip rewrites it shortly"}
            </StatusPill>
            {why ? <span>{why}</span> : null}
          </p>
        ) : (
          <p>
            {last ? `Pip wrote it ${formatIST(last.at)}${why ? `, ${why}` : ""}.` : null}
            {last && last.owner_edits_kept > 0
              ? ` It kept ${formatCount(last.owner_edits_kept)} of your edits.`
              : data.owner_edited
                ? " It has your edits."
                : null}
          </p>
        )}
        {last?.disclosure ? <p>{last.disclosure}</p> : null}
      </div>
    </div>
  );
}

const MISSING_WORDS: Record<MissingPart, string> = {
  business: "what your business does",
  offer: "what you sell or provide",
  customers: "who your customers are",
};

/**
 * What the last write leaves for the owner. What Pip could not describe without guessing, and where to
 * say it: it leaves such a part out rather than writing it from a source about one piece of work
 * (founder, 24 Nov 2026). And the older facts that newer knowledge took the place of.
 */
function AfterTheWrite({
  data,
  canWrite,
  onWrite,
  onAddFile,
}: {
  data: CompanyTraining;
  canWrite: boolean;
  onWrite: () => void;
  onAddFile?: () => void;
}) {
  const missing = (data.last_write?.missing ?? []).map((part) => lookup(MISSING_WORDS, part)).filter((words): words is string => Boolean(words));
  const superseded = data.last_write?.superseded ?? [];
  if (missing.length === 0 && superseded.length === 0) return null;
  const list = missing.length > 1 ? `${missing.slice(0, -1).join(", ")} and ${missing.at(-1)}` : missing[0];
  return (
    <div className={`grid grid-cols-1 gap-3 ${missing.length > 0 && superseded.length > 0 ? "md:grid-cols-2" : ""}`}>
      {list ? (
        <TintCard icon={CircleAlert} place="festival" title={`Pip needs ${missing.length === 1 ? "one thing" : `${formatCount(missing.length)} things`} more`}>
          <p className="mt-3 text-body text-ink">
            Your knowledge does not say <b className="font-semibold">{list}</b>.
          </p>
          {canWrite || onAddFile ? (
            <div className={`${CARD_END} gap-2!`}>
              {canWrite ? (
                <button type="button" className={SECONDARY_BUTTON} onClick={onWrite}>
                  Write it
                </button>
              ) : null}
              {onAddFile ? (
                <button type="button" className={SECONDARY_BUTTON} onClick={onAddFile}>
                  <FileUp aria-hidden className="h-4 w-4" />
                  Add a file
                </button>
              ) : null}
            </div>
          ) : null}
        </TintCard>
      ) : null}
      {superseded.length > 0 ? (
        <TintCard icon={RotateCcw} place="sunrise" title={`Newer knowledge replaced ${formatCount(superseded.length)}`}>
          <ul className={`mt-2 ${TINT_ROWS}`}>
            {superseded.map((fact) => (
              <li key={fact} className="py-2 text-body text-ink-muted [overflow-wrap:anywhere]">
                <s>{fact}</s>
              </li>
            ))}
          </ul>
        </TintCard>
      ) : null}
    </div>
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
          status={saving ? "pending" : "idle"}
          pendingLabel="Saving…"
          disabled={!canWrite}
          title={refusal}
          onClick={onSave}
        >
          Save for every agent
        </ActionButton>
        <ActionButton variant="secondary" disabled={saving} onClick={onCancel}>
          Cancel
        </ActionButton>
        <span className="ml-auto text-meta tabular-nums text-ink-muted">
          {value.length.toLocaleString("en-IN")} / {max.toLocaleString("en-IN")}
        </span>
      </div>
    </div>
  );
}
