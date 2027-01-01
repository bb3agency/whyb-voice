"use client";

import { FileUp, RefreshCw } from "lucide-react";
import { useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import type { MenuItem } from "@/components/arc/menu";
import { ConfirmDialog } from "@/components/confirmDialog";
import { FileDrop } from "@/components/fileDrop";
import { ProblemNotice } from "@/components/ui";
import { useDeleteUpload, useOriginalLink, useRereadUpload, useUploadDocument, type KbUpload } from "@/lib/api/kb";
import { useCallsUse } from "@/lib/api/knowledgeReading";
import { useClientRealm, useClientSession } from "@/lib/api/session";

import { fileProblem } from "./AddDocument";
import { ACCEPT_ATTRIBUTE, MAX_UPLOAD_MB } from "./uploadCopy";

/** The address of one source's own page: a file, a photo, a web page or a whole website, by its id. */
export function useSourceHref(): (id: string) => string {
  const { session, href } = useClientRealm();
  return (id) => href(`/c/${session.orgSlug}/knowledge/${id}`);
}

const inNewTab = (url: string) => window.open(url, "_blank", "noopener,noreferrer");

/**
 * What can be done to one upload from wherever it stands: its card, its line under a website, its own
 * page. `onGone` runs once it has been removed.
 */
export function useSourceActions(upload: KbUpload, canWrite: boolean, onGone?: () => void) {
  const session = useClientSession();
  const sourceHref = useSourceHref();
  const isLink = upload.source_kind === "url";
  const original = useOriginalLink(session);
  useActionFeedback(original, { errorTitle: "The file did not open" });
  const callsUse = useCallsUse(session);
  useActionFeedback(callsUse, {
    errorTitle: "Your answer was not saved",
    successToast: (_upload, { use }) => (use ? "Agents can use it on calls" : "Kept off calls"),
  });
  const remove = useDeleteUpload(session, { wasInUse: upload.is_live });
  const removeFeedback = useActionFeedback(remove, { errorDisplay: "inline", successToast: `Removed ${upload.name}` });
  const [asking, setAsking] = useState(false);

  /* A link has nothing to download, so the page itself opens. A file's address is fetched on the click:
     it lasts five minutes, and one painted with the list would be dead by the time anybody pressed it. */
  const open = () =>
    isLink && upload.source_url
      ? inNewTab(upload.source_url)
      : original.mutate(upload.id, { onSuccess: (answer) => inNewTab(answer.url) });
  const askRemove = () => {
    remove.reset();
    setAsking(true);
  };

  const menu: MenuItem[] = [
    { id: "read", label: "Read it", href: sourceHref(upload.id) },
    {
      id: "open",
      label: isLink ? "Open the page" : original.isPending ? "Opening…" : "Open the file you sent",
      disabled: original.isPending,
      onSelect: open,
    },
    // Changing a "yes": the question itself has gone.
    ...(canWrite && upload.calls_use === "yes"
      ? [{ id: "off-calls", label: "Keep it off calls", onSelect: () => callsUse.mutate({ uploadId: upload.id, use: false }) }]
      : []),
    ...(canWrite ? [{ id: "remove", label: "Remove", tone: "danger" as const, separated: true, onSelect: askRemove }] : []),
  ];

  const question: ReactNode = asking ? (
    <ConfirmDialog
      title={`Remove ${upload.name}?`}
      confirmLabel="Remove it"
      pendingLabel="Removing…"
      status={removeFeedback.status}
      successLabel="Removed"
      error={remove.error}
      onCancel={() => setAsking(false)}
      onConfirm={() =>
        remove.mutate(upload.id, {
          onSuccess: () => {
            setAsking(false);
            onGone?.();
          },
        })
      }
    >
      <p>Your agents stop using it now. We delete our copy.</p>
      <p>You can send it again later.</p>
    </ConfirmDialog>
  ) : null;

  return { menu, open, opening: original.isPending, askRemove, question };
}

/**
 * A new file under the SAME name: the server makes it the next version of this item, and it takes this
 * one's place once it is read. The old version is kept as history.
 */
export function ReplaceFile({ upload, onSent }: { upload: KbUpload; onSent?: (next: KbUpload) => void }) {
  const send = useUploadDocument(useClientSession());
  useActionFeedback(send, {
    errorDisplay: "inline",
    successToast: `Reading the new ${upload.name}. It replaces the old one.`,
  });
  const [percent, setPercent] = useState<number | null>(null);
  const [refused, setRefused] = useState("");
  return (
    <div className="min-w-0 space-y-2 has-[[role=progressbar]]:basis-full has-[[role=alert]]:basis-full">
      <FileDrop
        button={{ words: "Replace file", icon: <FileUp aria-hidden className="h-4 w-4" /> }}
        label={`The new file for ${upload.name}`}
        hint={`Up to ${MAX_UPLOAD_MB} MB.`}
        accept={ACCEPT_ATTRIBUTE}
        validate={(file) => {
          if (send.error) send.reset();
          return fileProblem(file);
        }}
        disabled={send.isPending}
        sending={send.isPending ? { file: send.variables.file, percent } : null}
        onFiles={([file]) => {
          if (!file) return;
          setPercent(null);
          send.mutate(
            {
              file,
              name: upload.name,
              onProgress: ({ loaded, total }) =>
                setPercent(total ? Math.min(100, Math.round((loaded / total) * 100)) : null),
            },
            { onSuccess: onSent, onError: () => setRefused(file.name) },
          );
        }}
      />
      {send.error ? <ProblemNotice what={refused ? `Could not add ${refused}.` : undefined} error={send.error} /> : null}
    </div>
  );
}

/** Read a PDF or a web page again. The button goes once it is being read. */
export function ReadAgain({ upload }: { upload: KbUpload }) {
  const reread = useRereadUpload(useClientSession());
  const feedback = useActionFeedback(reread, { errorDisplay: "toast", successToast: `Reading ${upload.name} again` });
  return (
    <ActionButton
      variant="secondary"
      status={feedback.status === "success" ? "idle" : feedback.status}
      pendingLabel="Starting…"
      onClick={() => feedback.run(upload.id)}
    >
      <RefreshCw aria-hidden className="h-4 w-4" />
      Read again
    </ActionButton>
  );
}
