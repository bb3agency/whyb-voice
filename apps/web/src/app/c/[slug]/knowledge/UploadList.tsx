"use client";

import { useState } from "react";
import { CheckCircle2, FileText, ImageIcon, Link2, Trash2 } from "lucide-react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { RowMenu } from "@/components/arc/menu";
import { TaskSteps } from "@/components/interior/task-steps";
import {
  Disclosure,
  PRIMARY_BUTTON_SM,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import { ConfirmDialog } from "@/components/confirmDialog";
import { useActAccess } from "@/lib/api/hooks";
import {
  useConfirmUpload,
  useDeleteUpload,
  useKbChunks,
  useKbUpload,
  useOriginalLink,
  useUploadDocument,
  type KbUpload,
} from "@/lib/api/kb";
import { useCallsUse } from "@/lib/api/knowledgeReading";
import { useClientSession } from "@/lib/api/session";
import { lookup } from "@/lib/lookup";

import { CallInstructions } from "./CallInstructions";
import { FileContents } from "./FileContents";
import { ReaderDrawer } from "./ReaderDrawer";
import { CallsQuestion, DigestAbout, FULL_TEXT_BELOW, UseOnCalls, shownDigest } from "./SourceDigest";
import { awaitsConfirmation, fileSize, isMachineRead, uploadState, uploadSteps } from "./uploadCopy";
import { StatusPill } from "@/components/console/statusPill";

const KIND_ICONS = {
  url: Link2,
  image: ImageIcon,
} as const;

/**
 * One file, photo or web page the account sent, watching itself while it moves. `ofSite`: a page
 * among a website's others, which says only what is different about it.
 */
export function UploadRow({
  upload,
  canWrite,
  query = "",
  ofSite = false,
}: {
  upload: KbUpload;
  /** `kb:write`: removing, discarding and replacing are refused without it. */
  canWrite: boolean;
  query?: string;
  ofSite?: boolean;
}) {
  const session = useClientSession();
  // The row's OWN poll while it is moving, and silence once it is not. `watch.data ?? upload`
  // rather than a manufactured empty: the list's own answer is a real fact about this row,
  // not a placeholder, so there is never a frame with nothing in it.
  const watch = useKbUpload(session, upload);
  const shown = watch.data ?? upload;
  const state = uploadState(shown);
  const remove = useDeleteUpload(session, { wasInUse: shown.is_live });
  const original = useOriginalLink(session);
  // The row leaves the list on success, so the toast is the only place left to say it.
  const removeFeedback = useActionFeedback(remove, {
    errorDisplay: "inline",
    successToast: `Removed ${shown.name}`,
  });
  // Held by the row rather than by the panels that start them: "Discard this" closes
  // its panel and Replace file closes the reader on success, and a toast belongs to the
  // component that is still mounted when the answer lands.
  const discard = useDeleteUpload(session, { wasInUse: false });
  const discardFeedback = useActionFeedback(discard, {
    errorDisplay: "inline",
    successToast: `Discarded what we read from ${shown.name}`,
  });
  const replace = useUploadDocument(session);
  const [reading, setReading] = useState(false);
  useActionFeedback(replace, {
    // Refused beside the file box in the reader; once the reader is closed, only a toast is left.
    errorDisplay: reading ? "inline" : "toast",
    errorTitle: `${shown.name} was not replaced`,
    successToast: `Reading the new ${shown.name}. It replaces the old one.`,
  });
  // Its pending face is the menu item's "Opening…"; the refusal is drawn under the row.
  useActionFeedback(original, { errorDisplay: "inline" });
  const callsUse = useCallsUse(session);
  useActionFeedback(callsUse, { errorTitle: "Your answer was not saved", successToast: "Kept off calls" });
  const [confirmingRemoval, setConfirmingRemoval] = useState(false);
  const [reviewing, setReviewing] = useState(false);
  /** What is open under the row: what it learned, or its call instructions. */
  const [panel, setPanel] = useState<"learned" | "instructions" | null>(null);
  const learned = shown.facts_count;
  const instructions = shown.call_instructions?.length ?? 0;
  const says = shownDigest(shown) !== null;
  const useAgain = canWrite && shown.calls_use === "no";
  /** Nothing about this page needs the owner: its name is enough. */
  const plain = ofSite && state.tone === "ok";

  const Icon = lookup(KIND_ICONS, shown.source_kind) ?? FileText;
  const size = fileSize(shown.byte_size);
  const needsReview = awaitsConfirmation(shown);

  const steps = uploadSteps(shown);
  const kind = shown.source_kind === "url" ? "Web page" : shown.source_kind === "image" ? "Photo" : "File";

  return (
    <li className={ofSite ? "py-2" : "py-3"}>
      <div className="flex items-start gap-3">
        {ofSite ? null : <Icon aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-ink-faint touch:mt-3.5" />}
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
            {/* The name opens the reader: what we hold for it, and whether the agents use it. */}
            <button
              type="button"
              onClick={() => setReading(true)}
              className="min-w-0 break-words text-left text-body font-emphasis text-ink underline-offset-2 hover:underline touch:min-h-11 touch:py-2.5"
            >
              {shown.name}
            </button>
            {plain ? null : <StatusPill tone={state.tone}>{state.label}</StatusPill>}
          </div>
          <p className="mt-0.5 flex flex-wrap gap-x-2 text-meta text-ink-faint empty:hidden">
            {ofSite ? null : <span>{kind}</span>}
            {size && <span className="tabular-nums">{size}</span>}
            {shown.change_detected_at && (
              <span className="whitespace-nowrap">
                Page changed {formatIST(shown.change_detected_at)}
              </span>
            )}
          </p>
          {ofSite ? null : <DigestAbout of={shown} full={FULL_TEXT_BELOW} />}
          {plain ? null : <p className="mt-1 text-meta text-ink-muted">{state.meaning}</p>}
          <CallsQuestion upload={shown} canWrite={canWrite} />
          {!ofSite && (learned > 0 || instructions > 0) ? (
            <p className="mt-1 text-meta text-ink-muted">
              {[
                learned > 0
                  ? formatCountOf(learned, shown.source_kind === "url" ? "part read" : "thing learned", shown.source_kind === "url" ? "parts read" : "things learned")
                  : null,
                instructions > 0 ? formatCountOf(instructions, "call instruction") : null,
              ]
                .filter(Boolean)
                .join(" · ")}
            </p>
          ) : null}
          {(!ofSite && (learned > 0 || instructions > 0)) || useAgain ? (
            <div className="mt-2 flex flex-wrap gap-2">
              {useAgain ? <UseOnCalls upload={shown} /> : null}
              {!ofSite && learned > 0 ? (
                <button
                  type="button"
                  className={SECONDARY_BUTTON_SM}
                  aria-expanded={panel === "learned"}
                  onClick={() => setPanel((open) => (open === "learned" ? null : "learned"))}
                >
                  {`${panel === "learned" ? "Hide" : "Show"} ${says ? "what it says" : shown.source_kind === "url" ? "what we read" : "what it learned"}`}
                </button>
              ) : null}
              {!ofSite && instructions > 0 ? (
                <button
                  type="button"
                  className={SECONDARY_BUTTON_SM}
                  aria-expanded={panel === "instructions"}
                  onClick={() => setPanel((open) => (open === "instructions" ? null : "instructions"))}
                >
                  {panel === "instructions" ? "Hide call instructions" : "Show call instructions"}
                </button>
              ) : null}
            </div>
          ) : null}

          {/* The SPECIFIC reason, when the server has one. It is written for a client
              (`kb/routes.py::UploadOut.ingest_detail`: "a sentence to show the client …
              never a key or a stack"), so it is shown as it stands, once: for a refusal it is
              already the sentence above. */}
          {shown.ingest_detail && shown.ingest_detail !== state.meaning && (
            <p className="mt-1 break-words text-meta text-ink-muted">{shown.ingest_detail}</p>
          )}

          {/* Steps only while the row is MOVING, from the server's own ingest and review
              states — never a percentage nobody measured. */}
          {steps && (
            <Disclosure
              variant="inline"
              headingLevel={3}
              title={`Step ${steps.current + 1} of ${steps.steps.length}`}
              showLabel="Show steps"
              hideLabel="Hide steps"
              className="mt-1 max-w-sm"
            >
              <TaskSteps
                steps={steps.steps}
                current={steps.current}
                // Waiting for the owner's look is not work of ours, so nothing turns.
                hold={needsReview ? "waiting" : undefined}
                label={`Progress of ${shown.name}`}
              />
            </Disclosure>
          )}

          {needsReview && (
            <button
              type="button"
              onClick={() => setReviewing((open) => !open)}
              aria-expanded={reviewing}
              className={`${reviewing ? SECONDARY_BUTTON_SM : PRIMARY_BUTTON_SM} mt-2`}
            >
              {reviewing ? "Hide what we read" : "Read it and confirm"}
            </button>
          )}
        </div>
        <RowMenu
          label={shown.name}
          items={[
            { id: "read", label: "Read it", onSelect: () => setReading(true) },
            /* A LINK HAS NOTHING TO DOWNLOAD, and the API says so by name, so the row
               offers the page itself. A file's address is FETCHED ON THE CLICK: it lasts
               five minutes, so one painted when the list loaded would be dead by the time
               anybody pressed it — and a dead link here reads as "your document is gone". */
            shown.source_kind === "url" && shown.source_url
              ? {
                  id: "open",
                  label: "Open the page",
                  onSelect: () => {
                    window.open(shown.source_url ?? "", "_blank", "noopener,noreferrer");
                  },
                }
              : {
                  id: "open",
                  label: original.isPending ? "Opening…" : "Open the file you sent",
                  disabled: original.isPending,
                  onSelect: () =>
                    original.mutate(shown.id, {
                      onSuccess: (answer) => window.open(answer.url, "_blank", "noopener,noreferrer"),
                    }),
                },
            // Changing a "yes": the question itself has gone.
            ...(canWrite && shown.calls_use === "yes"
              ? [{ id: "off-calls", label: "Keep it off calls", onSelect: () => callsUse.mutate({ uploadId: shown.id, use: false }) }]
              : []),
            ...(canWrite
              ? [{ id: "remove", label: "Remove", tone: "danger" as const, onSelect: () => setConfirmingRemoval(true) }]
              : []),
          ]}
        />
      </div>

      {panel ? (
        // Beside the row's words on the left, and out to the panel's own edge on the right.
        <div className="ml-7">
          {panel === "learned" ? <FileContents upload={shown} query={query} /> : null}
          {panel === "instructions" ? <CallInstructions upload={shown} expanded /> : null}
        </div>
      ) : null}

      {original.error && (
        <div className="mt-2">
          <ProblemNotice what="The file did not open." error={original.error} />
        </div>
      )}

      {reviewing && (
        <ExtractedText
          upload={shown}
          canWrite={canWrite}
          discard={discard}
          discardStatus={discardFeedback.status}
          onDone={() => setReviewing(false)}
        />
      )}

      {reading && (
        <ReaderDrawer
          upload={shown}
          replace={replace}
          onClose={() => setReading(false)}
          onRemove={() => {
            setReading(false);
            setConfirmingRemoval(true);
          }}
        />
      )}

      {confirmingRemoval && (
        <ConfirmDialog
          title={`Remove ${shown.name}?`}
          confirmLabel="Remove it"
          pendingLabel="Removing…"
          status={removeFeedback.status}
          successLabel="Removed"
          error={remove.error}
          onCancel={() => setConfirmingRemoval(false)}
          onConfirm={() => remove.mutate(shown.id, { onSuccess: () => setConfirmingRemoval(false) })}
        >
          <p>Your agents stop using it now. We delete our copy.</p>
          <p>You can send it again later.</p>
        </ConfirmDialog>
      )}
    </li>
  );
}

/**
 * WHAT WE MADE OF THEIR DOCUMENT, FOR THEM TO AGREE WITH OR THROW AWAY.
 *
 * This screen is the reason `POST /uploads/{id}/confirm` exists. A vision model returns no
 * confidence score, so nothing in the machinery can tell a good transcription from a
 * fluent one that says ₹260 where the menu says ₹280 (`apps/workers/document_ocr.py`) —
 * the only instrument that can is the person who owns the menu. So the text is shown, it
 * is LABELLED as a machine's reading of their document, and their agent says none of it
 * until they have agreed.
 *
 * The chunks are the same ones the pasted-text preview shows, from the same route: what is
 * on this screen is exactly what the agent is given, not a second rendering of it.
 */
function ExtractedText({
  upload,
  canWrite,
  discard,
  discardStatus,
  onDone,
}: {
  upload: KbUpload;
  canWrite: boolean;
  /** The row's own delete, so its "Discarded" toast outlives this panel. */
  discard: ReturnType<typeof useDeleteUpload>;
  discardStatus: FeedbackStatus;
  onDone: () => void;
}) {
  const session = useClientSession();
  const chunks = useKbChunks(session, upload.source_id);
  const confirm = useConfirmUpload(session);
  /**
   * THE ACT THIS SCREEN PERFORMS IS AN APPROVAL, and it is the one knowledge act a view-as
   * session may not do. `POST /v1/kb/uploads/{id}/confirm` publishes under the client's own
   * name, so it asks `may_self_approve` and then `assert_view_as_may(principal,
   * "kb.self_approve")` for an operator (`apps/api/kb/uploads.py:722`) — the ground being
   * that the record must show that WE approved it, from the operator console's queue.
   *
   * SUBMITTING is a different route and is NOT withheld (`kb/routes.py:266` takes an
   * operator's upload with `auto_approve=False`, i.e. into review), which is why the gate
   * is here on the button that publishes rather than on the form that adds.
   */
  const approve = useActAccess(
    session,
    "kb:write",
    "kb.self_approve",
    "publish what we read under this account's name",
  );
  const confirmFeedback = useActionFeedback(confirm, {
    errorDisplay: "inline",
    successToast: "Confirmed. Your agents get it in a minute.",
  });
  const [confirmingDiscard, setConfirmingDiscard] = useState(false);

  return (
    <div className="mt-3 ml-7 space-y-3 rounded-md bg-surface-muted p-3">
      <p className="text-meta text-ink-muted">
        <span>
          {isMachineRead(upload)
            ? "We read this off your photo. Check numbers and spellings."
            : "This is what we read. Check it first."}
        </span>
      </p>

      {chunks.isLoading ? (
        <Skeleton rows={3} />
      ) : chunks.error || !chunks.data ? (
        <ProblemNotice
          what="What we read did not load."
          error={chunks.error ?? new Error("No answer yet.")}
          onRetry={() => void chunks.refetch()}
        />
      ) : chunks.data.length ? (
        <div className="space-y-2">
          {chunks.data.map((chunk) => (
            <p
              key={chunk.idx}
              className="whitespace-pre-wrap break-words border-l-2 border-line pl-3 text-meta text-ink"
            >
              {chunk.content}
            </p>
          ))}
        </div>
      ) : (
        <p className="text-meta text-ink-muted">Nothing readable. Send a clearer photo.</p>
      )}

      {confirm.error && <ProblemNotice what="That was not confirmed." error={confirm.error} />}
      <RestrictionNote reason={approve.reason} />

      <div className="flex flex-wrap items-center gap-2">
        <ActionButton
          variant="primary-sm"
          status={confirmFeedback.status}
          pendingLabel="Saving…"
          successLabel="Confirmed"
          disabled={!approve.allowed || discard.isPending}
          title={approve.reason ?? undefined}
          onClick={() => confirm.mutate(upload.id, { onSuccess: onDone })}
        >
          <CheckCircle2 aria-hidden className="h-3.5 w-3.5" />
          Yes, this is right
        </ActionButton>
        {canWrite ? (
          <ActionButton
            variant="secondary-sm"
            disabled={confirm.isPending}
            onClick={() => {
              discard.reset();
              setConfirmingDiscard(true);
            }}
          >
            <Trash2 aria-hidden className="h-3.5 w-3.5" />
            Discard this
          </ActionButton>
        ) : null}
      </div>

      {confirmingDiscard && (
        <ConfirmDialog
          title={`Discard what we read from ${upload.name}?`}
          confirmLabel="Discard it"
          pendingLabel="Removing…"
          status={discardStatus}
          successLabel="Discarded"
          error={discard.error}
          onCancel={() => setConfirmingDiscard(false)}
          onConfirm={() =>
            discard.mutate(upload.id, {
              onSuccess: () => {
                setConfirmingDiscard(false);
                onDone();
              },
            })
          }
        >
          <p>We delete it and its file. Agents never see it.</p>
        </ConfirmDialog>
      )}
    </div>
  );
}
