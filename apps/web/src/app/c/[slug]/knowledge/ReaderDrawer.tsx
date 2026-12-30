"use client";

import { useEffect, useRef, useState } from "react";

import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { RowMenu } from "@/components/arc/menu";
import { Drawer } from "@/components/console/drawer";
import { SavedTick } from "@/components/console/savedTick";
import { StatusPill } from "@/components/console/statusPill";
import { FileDrop } from "@/components/fileDrop";
import {
  FIELD,
  FIELD_LABEL,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
} from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import {
  useKbUploadText,
  useRenameUpload,
  useRereadUpload,
  useUploadDocument,
  type KbUpload,
} from "@/lib/api/kb";
import { useClientSession } from "@/lib/api/session";

import { fileProblem } from "./AddDocument";
import { CallInstructions } from "./CallInstructions";
import { DigestAbout, DigestPoints, FULL_TEXT_BELOW, shownDigest } from "./SourceDigest";
import { ACCEPT_ATTRIBUTE, MAX_UPLOAD_MB, isReadCopy, reachesAgents, uploadState } from "./uploadCopy";

/**
 * THE READER (D-893 L8): the words we hold for one file, photo or link, opened over the
 * list it belongs to. What the owner reads here is what Pip reads with `knowledge_open` —
 * the same route (`GET /v1/kb/uploads/{id}/text`) — one PDF page or a few paragraphs at a
 * time, so a 60-page menu never arrives as one wall.
 *
 * It says plainly whether the agents use it, because for a PDF or a link that is a separate
 * fact from whether it is saved. The file's own words are never edited here: Rename changes
 * its name, Replace file sends a new version under the same name, Remove takes it away.
 */
export function ReaderDrawer({
  upload,
  replace,
  onClose,
  onRemove,
}: {
  upload: KbUpload;
  /**
   * The row's own upload: a replacement closes this reader when it lands, so the toast
   * saying it arrived has to belong to the row that stays.
   */
  replace: ReturnType<typeof useUploadDocument>;
  onClose: () => void;
  /** Closes the reader and asks the row's own Remove question. */
  onRemove: () => void;
}) {
  const session = useClientSession();
  const [page, setPage] = useState(1);
  const digest = shownDigest(upload);
  const shortFirst = digest !== null && digest.points.length > 0;
  // Its points come first, and the full words are read once they are asked for.
  const [full, setFull] = useState(false);
  const reading = full || !shortFirst;
  const words = useKbUploadText(session, reading ? upload.id : null, page);
  // The row watches itself while its words are read (`useKbUpload`); once that settles,
  // the reader shows the new words rather than the "still reading" it opened on.
  const { refetch } = words;
  const readState = upload.read_state;
  const [seenState, setSeenState] = useState(readState);
  useEffect(() => {
    if (readState === seenState) return;
    setSeenState(readState);
    if (reading) void refetch();
  }, [readState, seenState, refetch, reading]);
  const write = useWriteAccess(session, "kb:write", "change your knowledge");
  const [renaming, setRenaming] = useState(false);
  // Closed and opened again while a new file is on its way, it shows that file still going.
  const [replacing, setReplacing] = useState(replace.isPending);
  const rename = useRenameUpload(session);
  // Said beside the name, which is the thing that changed: a toast would lie over it on a phone.
  const renameFeedback = useActionFeedback(rename, { errorDisplay: "inline" });
  const [renamedAt, setRenamedAt] = useState(0);
  const body = useRef<HTMLDivElement>(null);
  const closeRename = () => {
    setRenaming(false);
    // Back inside the drawer, so Escape and Tab go on from here.
    body.current?.focus({ preventScroll: true });
  };
  const state = uploadState(upload);
  const reaches = reachesAgents(upload) && upload.is_live && upload.ingest_status !== "error";
  const isLink = upload.source_kind === "url";

  return (
    <Drawer
      open
      onClose={onClose}
      title={upload.name}
      width="lg"
      initialFocus="container"
      description={
        <span className="flex flex-wrap items-center gap-2">
          <StatusPill tone={state.tone}>{state.label}</StatusPill>
          {reaches ? null : <span>Your agents don&apos;t use this yet.</span>}
          <SavedTick at={renamedAt} label="Renamed" />
        </span>
      }
      footer={
        write.allowed ? (
          <div className="flex items-center justify-end gap-2">
            {isReadCopy(upload) && upload.read_state !== "reading" ? <ReadAgain upload={upload} /> : null}
            {!isLink ? (
              <button
                type="button"
                className={SECONDARY_BUTTON_SM}
                onClick={() => {
                  // A refusal from an earlier try belongs to that try, not to this one.
                  if (!replace.isPending) replace.reset();
                  setReplacing(true);
                }}
              >
                Replace file
              </button>
            ) : null}
            <RowMenu
              label={upload.name}
              items={[
                {
                  id: "rename",
                  label: "Rename",
                  onSelect: () => {
                    rename.reset();
                    setRenaming(true);
                  },
                },
                { id: "remove", label: "Remove", tone: "danger", separated: true, onSelect: onRemove },
              ]}
            />
          </div>
        ) : undefined
      }
    >
      <div ref={body} tabIndex={-1} className="space-y-4 focus:outline-none">
        <RestrictionNote reason={write.allowed ? null : write.reason} />
        <p className="text-meta text-ink-muted [text-wrap:pretty]">{state.meaning}</p>
        <DigestAbout of={upload} full={FULL_TEXT_BELOW} />
        <CallInstructions upload={upload} />
        {renaming ? (
          <RenameForm
            upload={upload}
            rename={rename}
            status={renameFeedback.status}
            onSaved={() => setRenamedAt(Date.now())}
            onDone={closeRename}
          />
        ) : null}
        {replacing ? <ReplaceFile upload={upload} send={replace} onDone={onClose} /> : null}

        {digest && shortFirst ? (
          <>
            <DigestPoints digest={digest} />
            <button type="button" className={SECONDARY_BUTTON_SM} aria-expanded={full} onClick={() => setFull((open) => !open)}>
              {full ? "Hide everything on it" : "Show everything on it"}
            </button>
          </>
        ) : null}

        {!reading ? null : words.isLoading ? (
          <Skeleton rows={6} label={`Loading the words of ${upload.name}`} />
        ) : words.error || !words.data ? (
          <ProblemNotice
            what="The words we hold did not load."
            error={words.error ?? new Error("No answer yet.")}
            onRetry={() => void words.refetch()}
          />
        ) : (
          <>
            {words.data.note ? <p className="text-meta text-ink-muted">{words.data.note}</p> : null}
            {words.data.sections.length === 0 ? (
              <p className="text-body text-ink-muted">
                {upload.read_state === "reading"
                  ? "Still reading. Words show here in a minute."
                  : "We hold no words for this yet."}
              </p>
            ) : (
              words.data.sections.map((section, index) => (
                <section key={`${words.data.page}-${index}`} aria-label={section.label || undefined}>
                  {section.label ? (
                    <h3 className="mb-1 text-meta font-semibold text-ink-muted">{section.label}</h3>
                  ) : null}
                  <p className="whitespace-pre-wrap text-body text-ink [overflow-wrap:anywhere]">{section.content}</p>
                </section>
              ))
            )}
            {words.data.pages > 1 ? (
              <nav aria-label="Pages" className="flex items-center justify-between gap-2 border-t border-line pt-3">
                <button
                  type="button"
                  className={SECONDARY_BUTTON_SM}
                  disabled={words.data.page <= 1}
                  onClick={() => setPage(words.data.page - 1)}
                >
                  Previous
                </button>
                <span className="text-meta tabular-nums text-ink-muted">
                  {words.data.page} of {words.data.pages}
                </span>
                <button
                  type="button"
                  className={SECONDARY_BUTTON_SM}
                  disabled={words.data.page >= words.data.pages}
                  onClick={() => setPage(words.data.page + 1)}
                >
                  Next
                </button>
              </nav>
            ) : null}
          </>
        )}
      </div>
    </Drawer>
  );
}

function RenameForm({
  upload,
  rename,
  status,
  onSaved,
  onDone,
}: {
  upload: KbUpload;
  rename: ReturnType<typeof useRenameUpload>;
  status: FeedbackStatus;
  onSaved: () => void;
  onDone: () => void;
}) {
  const [name, setName] = useState(upload.name);
  const box = useRef<HTMLInputElement>(null);
  useEffect(() => box.current?.select(), []);
  const cleaned = name.trim();
  const valid = cleaned.length >= 2 && cleaned.length <= 120;
  return (
    <form
      className="space-y-2"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (valid && cleaned !== upload.name && !rename.isPending) {
          rename.mutate({ uploadId: upload.id, name: cleaned }, {
            onSuccess: () => {
              onSaved();
              onDone();
            },
          });
        }
      }}
    >
      <label htmlFor={`rename-${upload.id}`} className={FIELD_LABEL}>
        New name
      </label>
      <input
        ref={box}
        id={`rename-${upload.id}`}
        readOnly={rename.isPending}
        value={name}
        maxLength={120}
        onChange={(event) => setName(event.target.value)}
        className={FIELD}
      />
      {rename.error ? <ProblemNotice what="Could not save that name." error={rename.error} /> : null}
      <div className="flex gap-2">
        <ActionButton
          type="submit"
          variant="primary-sm"
          status={status}
          pendingLabel="Saving…"
          successLabel="Saved"
          disabled={!valid || cleaned === upload.name}
        >
          Save name
        </ActionButton>
        <ActionButton variant="secondary-sm" disabled={rename.isPending} onClick={onDone}>
          Cancel
        </ActionButton>
      </div>
    </form>
  );
}

/**
 * A new file under the SAME name: the server makes it the next version of this item, and it
 * takes this one's place once it is read. The old version is kept as history.
 */
function ReplaceFile({
  upload,
  send,
  onDone,
}: {
  upload: KbUpload;
  send: ReturnType<typeof useUploadDocument>;
  onDone: () => void;
}) {
  const [percent, setPercent] = useState<number | null>(null);
  const sending = send.isPending ? send.variables.file : null;
  const [refused, setRefused] = useState("");
  return (
    <div className="space-y-2">
      <FileDrop
        label="The new file"
        hint={`It replaces ${upload.name}. Up to ${MAX_UPLOAD_MB} MB.`}
        accept={ACCEPT_ATTRIBUTE}
        validate={(file) => {
          if (send.error) send.reset();
          return fileProblem(file);
        }}
        disabled={send.isPending}
        sending={sending ? { file: sending, percent } : null}
        onFiles={([file]) => {
          if (!file) return;
          send.mutate(
            {
              file,
              name: upload.name,
              onProgress: (progress) =>
                setPercent(
                  progress.total ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : null,
                ),
            },
            { onSuccess: onDone, onError: () => setRefused(file.name) },
          );
        }}
      />
      {send.error ? <ProblemNotice what={refused ? `Could not add ${refused}.` : undefined} error={send.error} /> : null}
    </div>
  );
}

function ReadAgain({ upload }: { upload: KbUpload }) {
  const session = useClientSession();
  const reread = useRereadUpload(session);
  const feedback = useActionFeedback(reread, {
    errorDisplay: "toast",
    successToast: `Reading ${upload.name} again`,
  });
  return (
    <ActionButton
      variant="secondary-sm"
      // The toast says it started, and the button goes once the file is being read.
      status={feedback.status === "success" ? "idle" : feedback.status}
      pendingLabel="Starting…"
      onClick={() => feedback.run(upload.id)}
    >
      Read it again
    </ActionButton>
  );
}
