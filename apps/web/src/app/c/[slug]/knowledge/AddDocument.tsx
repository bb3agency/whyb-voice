"use client";

import { useId, useRef, useState } from "react";
import { Link2 } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { AskAssistant } from "@/components/copilot/AskAssistant";
import { FileDrop } from "@/components/fileDrop";
import { InfoTip } from "@/components/console/infoTip";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { FIELD_INLINE, FIELD_LABEL, ProblemNotice } from "@/components/ui";
import { useFormValidation } from "@/components/formValidation";
import { useAddLink, useUploadDocument } from "@/lib/api/kb";
import { namesWholeSite, useAddSite, webAddress } from "@/lib/api/knowledgeReading";
import { useClientSession } from "@/lib/api/session";
import type { UploadProgress } from "@/lib/api/client";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { READ_FILE_REQUEST } from "./TeachBox";
import {
  ACCEPT_ATTRIBUTE,
  LINK_LINE,
  LINK_NOTE,
  MAX_UPLOAD_MB,
  PDF_LINE,
  PDF_NOTE,
  READ_KINDS_LINE,
  READ_KINDS_SENTENCE,
  SITE_LINE,
  SITE_NOTE,
} from "./uploadCopy";

/**
 * THE FILE HALF OF THE ADD AREA: a price list, a menu or a photo of one.
 *
 * Three things here are decisions, not layout:
 *
 * 1. **The control is the kit's `FileDrop`** (a label around a real, focusable file input).
 *    Only the SIZE is checked in the browser: the API refuses `.doc` with a remediation
 *    naming the fix (Save as .docx), which a generic refusal here would hide.
 * 2. **What reaches the agents is said before a file is chosen**, and a PDF is said apart
 *    (`PDF_NOTE`): its words are read, scanned pages too, and whether the agents use
 *    them is the server's answer per item (`reaches_agents`, D-868), so the note
 *    promises nothing the row may later deny.
 * 3. **Progress is real bytes, not a spinner.** 20 MB over a phone uplink is minutes of
 *    apparent silence, and a form that looks frozen gets pressed twice — the same price
 *    list arriving twice. `apiUpload` reports what has actually left the device.
 *
 * The new row lands in the list below, often off screen on a phone, so a toast says the
 * file arrived and what happens next.
 */
export function AddFile({ allowed, onShowList }: { allowed: boolean; onShowList: () => void }) {
  const session = useClientSession();
  const upload = useUploadDocument(session);
  const panel = useRef<HTMLDivElement>(null);
  // The refusal is drawn under the control (ProblemNotice), so no toast repeats it, unless the
  // person has gone on to another way to add, or folded the card, and cannot see it there.
  useActionFeedback(upload, {
    errorDisplay: () => (panel.current?.checkVisibility?.() === false ? "toast" : "inline"),
    errorTitle: "Could not add your file",
    successToast: (sent) => `${sent.name} received`,
    successDescription: (sent) =>
      sent.source_kind === "pdf"
        ? "Reading every page now."
        : "Reading it now.",
    // The toast's one button, here a way to the new row: sending a file is undone from there.
    undo: onShowList,
    undoLabel: "See it",
  });

  const [progress, setProgress] = useState<UploadProgress | null>(null);
  /** The last file this panel accepted, so the row can say what it is sending. */
  const [sending, setSending] = useState<File | null>(null);
  /** The file the server refused, named in the notice. */
  const [refused, setRefused] = useState("");
  const disabled = !allowed || upload.isPending;

  function send(file: File): void {
    if (disabled) return;
    setSending(file);
    setProgress({ loaded: 0, total: file.size });
    upload.mutate(
      { file, onProgress: setProgress },
      {
        // Cleared on BOTH outcomes: a bar left at 100% under a refusal is the screen
        // saying the file arrived, which is the opposite of what happened.
        onError: () => setRefused(file.name),
        onSettled: () => {
          setProgress(null);
          setSending(null);
        },
      },
    );
  }

  const percent =
    progress && progress.total ? Math.min(100, Math.round((progress.loaded / progress.total) * 100)) : null;

  return (
    <div ref={panel} className="space-y-4">
      {/* One line by default; the full rule is one tap away (ux-writing, progressive
          disclosure). */}
      <p className="flex items-center gap-1 text-body text-ink-muted">
        <span>{READ_KINDS_LINE}</span>
        <InfoTip label="what you can send">
          <p>{READ_KINDS_SENTENCE}</p>
          <p>{PDF_NOTE}</p>
        </InfoTip>
      </p>

      <FileDrop
        label="Your file or photo"
        hint={`One file, up to ${MAX_UPLOAD_MB} MB.`}
        accept={ACCEPT_ATTRIBUTE}
        validate={(file) => {
          // A new file is chosen, so the last one's refusal is no longer the answer.
          if (upload.error) upload.reset();
          return fileProblem(file);
        }}
        disabled={disabled}
        onFiles={([file]) => send(file)}
        sending={sending ? { file: sending, percent } : null}
      />
      {upload.error && (
        <ProblemNotice what={refused ? `Could not add ${refused}.` : undefined} error={upload.error} />
      )}

      <p className="text-meta text-ink-muted">{PDF_LINE}</p>

      <div className="flex flex-wrap items-center gap-x-3 gap-y-2 border-t border-line pt-4">
        <p className="flex items-center gap-1 text-meta text-ink-muted">
          <span>Check each fact first?</span>
          <InfoTip label={`${ASSISTANT_NAME} reading a file`}>
            <p>
              {ASSISTANT_NAME} reads the photo or file and sorts it into facts. You keep the
              ones you want.
            </p>
          </InfoTip>
        </p>
        <AskAssistant
          label={`Let ${ASSISTANT_NAME} read a photo or file`}
          prompt={READ_FILE_REQUEST}
          disabled={!allowed}
        />
      </div>
    </div>
  );
}

/**
 * THE LINK HALF OF THE ADD AREA. A link is stored, its one page read and checked for
 * changes, and sent to the agents as its address (D-868); a page they cannot read says
 * why on its row. The button says "Save", not "Add to
 * your agents".
 *
 * A whole website is the same field (D-1348): an address with no page in it is taken for one, and
 * the choice above it says which, so it can be the other.
 */
export function AddLink({ allowed, reason }: { allowed: boolean; reason: string | null }) {
  const session = useClientSession();
  const link = useAddLink(session);
  const linkFeedback = useActionFeedback(link, {
    errorDisplay: "inline",
    successToast: "Link saved",
    successDescription: "Your agents get the page in a minute.",
  });
  const site = useAddSite(session);
  const siteFeedback = useActionFeedback(site, {
    errorDisplay: "inline",
    successToast: (added) => `Reading ${added.host}`,
    successDescription: "Its pages show below, under Web pages.",
  });
  const urlInputId = useId();
  const [url, setUrl] = useState("");
  // Null until the owner says: then what the address itself looks like decides.
  const [picked, setPicked] = useState<"page" | "site" | null>(null);
  const whole = (picked ?? (namesWholeSite(url) ? "site" : "page")) === "site";
  const status = whole ? siteFeedback.status : linkFeedback.status;
  const pending = link.isPending || site.isPending;
  useUnsavedGuard(url.trim() !== "");
  // The house refusal: our sentence, in our surface, rather than Chrome's bubble in
  // whatever language Chrome is set to (`components/formValidation.tsx`).
  const valid = useFormValidation();

  return (
    <form
      className="space-y-3"
      noValidate
      onSubmit={valid.onSubmit(() => {
        const address = webAddress(url);
        if (!allowed || pending || address === null) return;
        const sent = {
          onSuccess: () => {
            setUrl("");
            setPicked(null);
          },
        };
        if (whole) site.mutate({ url: address }, sent);
        else link.mutate({ url: address }, sent);
      })}
    >
      <SegmentedControl
        label="How much of it to read"
        options={[
          { value: "page", label: "This page" },
          { value: "site", label: "Whole website" },
        ]}
        value={whole ? "site" : "page"}
        onValueChange={(value) => setPicked(value === "site" ? "site" : "page")}
      />
      <p className="flex items-center gap-1 text-body text-ink-muted">
        <span>{whole ? SITE_LINE : LINK_LINE}</span>
        <InfoTip label={whole ? "websites" : "links"}>
          <p>{whole ? SITE_NOTE : LINK_NOTE}</p>
        </InfoTip>
      </p>
      <div>
        <label htmlFor={urlInputId} className={FIELD_LABEL}>
          Web address
        </label>
        <div className="mt-1.5 flex flex-wrap items-start gap-2">
          <div className="min-w-0 flex-1 basis-60">
            <div className="relative">
              <Link2
                aria-hidden
                className="pointer-events-none absolute left-2.5 top-1/2 h-4 w-4 -translate-y-1/2 text-ink-faint"
              />
              <input
                {...valid.field("url", "Enter the full web address.")}
                id={urlInputId}
                // Not `type="url"`, which refuses "yourshop.in": people leave out the https://.
                type="text"
                inputMode="url"
                pattern="https?://\S+|[^\s.]+\.\S+"
                autoCapitalize="none"
                autoCorrect="off"
                enterKeyHint="done"
                required
                value={url}
                disabled={!allowed || pending}
                onChange={(event) => {
                  setUrl(event.target.value);
                  // The refusal was about the address before this one.
                  if (link.error != null) link.reset();
                  if (site.error != null) site.reset();
                }}
                placeholder="https://your-website.in/about"
                className={`${FIELD_INLINE} w-full pl-8`}
              />
            </div>
            {valid.error("url")}
          </div>
          <ActionButton
            type="submit"
            variant="primary"
            // The toast says it was saved, and when the agents get it.
            status={status === "success" ? "idle" : status}
            pendingLabel={whole ? "Starting…" : "Saving…"}
            /* The empty-address rule is NOT repeated here: pressing answers in words,
               where a dead button answers with nothing. */
            disabled={!allowed}
            title={reason ?? undefined}
          >
            {whole ? "Read website" : "Save link"}
          </ActionButton>
        </div>
      </div>
      {link.error && <ProblemNotice what="Could not save that link." error={link.error} />}
      {site.error && <ProblemNotice what="Could not read that website." error={site.error} />}
    </form>
  );
}

/** `sizeProblem` with the file's name, as the server's own refusal under the same box has it. */
export function fileProblem(file: File): string | null {
  const why = sizeProblem(file);
  return why && `${file.name}: ${why}`;
}

/** The one rule the browser previews: the API's `MAX_UPLOAD_BYTES`, said its way. */
export function sizeProblem(file: File): string | null {
  if (file.size === 0) return "That file is empty.";
  if (file.size > MAX_UPLOAD_MB * 1024 * 1024) {
    return `Over ${MAX_UPLOAD_MB} MB. Send a smaller file.`;
  }
  return null;
}
