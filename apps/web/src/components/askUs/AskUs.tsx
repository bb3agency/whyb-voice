"use client";

import { useEffect, useId, useState, type ReactNode } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { INLINE_LINK } from "@/components/contactUs";
import { ModalDialog } from "@/components/modalDialog";
import { FIELD, ProblemNotice, SECONDARY_BUTTON_SM, formatISTDayShort } from "@/components/ui";
import {
  REQUEST_TEXT_MAX,
  REQUEST_WORDS,
  requestFor,
  useAskUs,
  useClientRequests,
  type ClientRequest,
  type RequestKind,
} from "@/lib/api/clientRequests";
import type { Session } from "@/lib/api/client";
import { useOwnAccess } from "@/lib/api/hooks";
import { say } from "@/lib/words/say";

/** What the last request of this kind came to, in the words the place that asked shows. */
export function requestLine(request: ClientRequest): string {
  if (request.status === "open") return say("Asked on {createdAt}. We will tell you here.", { createdAt: formatISTDayShort(request.created_at) });
  const answer = request.answer ? ` ${request.answer}` : "";
  if (request.status === "declined") return say("We said no on {resolvedAt}.{answer}", { resolvedAt: formatISTDayShort(request.resolved_at), answer });
  return say("Done on {resolvedAt}.{answer}", { resolvedAt: formatISTDayShort(request.resolved_at), answer });
}

/**
 * EVERY "ASK US" THAT A YES CAN ANSWER (D-1225): a link in the sentence, or a button, that asks a
 * yes or no question and files a request. While it waits, the same place says when it was asked; once
 * answered, what we said. What we opened shows itself, so its caller draws the thing and not this;
 * where the opened thing still falls short, there is nothing more to ask for.
 *
 * A person who may not ask sees who can. A failed read of earlier requests leaves the link: asking
 * twice is answered with the request already open.
 */
export function AskUs({
  session,
  kind,
  subject = "",
  children,
  label,
  look = "link",
  className = "",
}: {
  session: Session;
  kind: RequestKind;
  /** Which destination, call, address or service, as the server names it. */
  subject?: string;
  /** The words pressed: "Ask us for older ones". */
  children: ReactNode;
  /** Where several stand on one screen: which one this is, as a screen reader says it. */
  label?: string;
  look?: "link" | "button";
  className?: string;
}) {
  const asked = useClientRequests(session);
  const write = useOwnAccess(session, "org:manage", say("ask us for this"));
  const [open, setOpen] = useState(false);
  const reasonId = useId();
  const request = requestFor(asked.data, kind, subject);
  if (request?.status === "open") {
    return (
      <span role="status" className={className}>
        {requestLine(request)}
      </span>
    );
  }
  if (request?.status === "done" && REQUEST_WORDS[kind].once) {
    return <span className={className}>{requestLine(request)}</span>;
  }
  return (
    <span className={className}>
      {request ? <span>{requestLine(request)} </span> : null}
      <button
        type="button"
        className={look === "button" ? SECONDARY_BUTTON_SM : `${INLINE_LINK} touch:py-3 disabled:text-ink-faint disabled:no-underline`}
        disabled={!write.allowed}
        aria-haspopup="dialog"
        aria-label={request ? undefined : label}
        aria-describedby={!write.allowed && write.reason ? reasonId : undefined}
        onClick={() => setOpen(true)}
      >
        {request ? say("Ask again") : children}
      </button>
      {!write.allowed && write.reason ? (
        <span id={reasonId} className="ml-1 text-meta text-ink-muted">
          {write.unknown || session.impersonateOrg ? write.reason : say("Only an owner can ask.")}
        </span>
      ) : null}
      {open ? <AskBox session={session} kind={kind} subject={subject} onClose={() => setOpen(false)} /> : null}
    </span>
  );
}

function AskBox({
  session,
  kind,
  subject,
  onClose,
}: {
  session: Session;
  kind: RequestKind;
  subject: string;
  onClose: () => void;
}) {
  const words = REQUEST_WORDS[kind];
  const ask = useAskUs(session);
  const feedback = useActionFeedback(ask, { errorDisplay: "inline", successToast: say("Sent. We will tell you here.") });
  // Closed from the outcome: only `run` raises the toast from its own promise, which still settles
  // after this box is gone.
  useEffect(() => {
    if (feedback.status === "success") onClose();
  }, [feedback.status, onClose]);
  const [note, setNote] = useState("");
  const [missing, setMissing] = useState(false);
  const pending = ask.isPending;
  const send = () => {
    if (pending) return;
    const written = note.trim();
    if (words.note?.required && written === "") return setMissing(true);
    feedback.run({ kind, subject, note: written === "" ? null : written });
  };

  return (
    <ModalDialog
      title={words.title}
      description={<p>{words.body}</p>}
      onClose={() => {
        if (!pending) onClose();
      }}
      actions={
        <>
          <ActionButton variant="secondary" onClick={onClose} disabled={pending}>
            {say("No")}
          </ActionButton>
          <ActionButton status={feedback.status} pendingLabel={say("Asking…")} successLabel={say("Asked")} onClick={send}>
            {say("Yes, ask")}
          </ActionButton>
        </>
      }
    >
      {words.note ? (
        <div className="mt-4">
          <Field
            label={words.note.label}
            hint={words.note.hint}
            error={missing && note.trim() === "" ? say("Write it in a few words.") : null}
          >
            {(control) => (
              <textarea
                {...control}
                required={words.note?.required}
                className={FIELD}
                rows={2}
                maxLength={REQUEST_TEXT_MAX}
                value={note}
                disabled={pending}
                onChange={(event) => setNote(event.target.value)}
              />
            )}
          </Field>
        </div>
      ) : null}
      {ask.error != null ? (
        <div className="mt-3">
          <ProblemNotice error={ask.error} />
        </div>
      ) : null}
    </ModalDialog>
  );
}
