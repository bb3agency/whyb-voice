"use client";

import { useId, useState, type KeyboardEvent } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, formatIST } from "@/components/ui";
import type { Session } from "@/lib/api/client";
import { useMe, useWriteAccess } from "@/lib/api/hooks";
import { NOTE_MAX_CHARS, useAddNote, useEditNote, useRemoveNote, type TimelineNote } from "@/lib/api/leadNotes";
import { isImeComposing } from "@/lib/imeEnter";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { say } from "@/lib/words/say";

/** Within this many characters of the limit, the box says how many are left. */
const NEAR_LIMIT = 200;

/** Ctrl/Cmd+Enter sends; a plain Enter is a new line, because a note is often two. */
function sendsOnKey(event: KeyboardEvent<HTMLTextAreaElement>): boolean {
  return event.key === "Enter" && (event.metaKey || event.ctrlKey) && !isImeComposing(event);
}

function CharsLeft({ text }: { text: string }) {
  const left = NOTE_MAX_CHARS - text.length;
  if (left > NEAR_LIMIT) return null;
  return (
    <span className={`text-meta tabular-nums ${left < 0 ? "text-danger" : "text-ink-faint"}`}>
      {left < 0 ? say("{value} too many", { value: -left }) : say("{left} left", { left })}
    </span>
  );
}

/**
 * THE NOTE BOX: a short note for the team, on a lead's page or from one of its calls.
 *
 * Kept on the server as the team's own words (`lead_notes`), shown on the lead's history with
 * who wrote it. From a call page it is filed under that call, and the history links back.
 */
export function NoteComposer({
  session,
  leadId,
  callId,
}: {
  session: Session;
  leadId: string;
  callId?: string;
}) {
  const id = useId();
  const [text, setText] = useState("");
  const add = useAddNote(session);
  const adding = useActionFeedback(add, { errorTitle: say("Could not save the note") });
  const write = useWriteAccess(session, "leads:write", say("write a note"));
  const trimmed = text.trim();
  const tooLong = text.length > NOTE_MAX_CHARS;
  useUnsavedGuard(trimmed !== "");

  const send = () => {
    if (!trimmed || tooLong || adding.status === "pending" || !write.allowed) return;
    add.mutate(
      { leadId, body: trimmed, callId },
      // Cleared only once the server kept it: a failed save must not lose what was typed.
      { onSuccess: () => setText("") },
    );
  };

  if (!write.allowed && write.reason) {
    return <p className="text-meta text-ink-muted">{write.reason}</p>;
  }

  return (
    <form
      noValidate
      className="space-y-2"
      onSubmit={(event) => {
        event.preventDefault();
        send();
      }}
    >
      <label htmlFor={`${id}-note`} className="sr-only">
        {say("A note for your team")}
      </label>
      <textarea
        id={`${id}-note`}
        rows={2}
        value={text}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (sendsOnKey(event)) {
            event.preventDefault();
            send();
          }
        }}
        aria-invalid={tooLong || undefined}
        placeholder={callId ? say("What should your team know about this call?") : say("What should your team know?")}
        className={`${FIELD} mt-0 min-h-16 resize-y [overflow-wrap:anywhere]`}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <CharsLeft text={text} />
        <ActionButton
          type="submit"
          variant="secondary-sm"
          status={adding.status}
          retryable={adding.retryable}
          successLabel={say("Saved")}
          disabled={!trimmed || tooLong}
          className="ml-auto"
        >
          {say("Add note")}
        </ActionButton>
      </div>
    </form>
  );
}

/**
 * One note's words on the lead's history, with Edit and Remove for its writer or the owner.
 *
 * An edit sends the version it began from, not the newest one on the page: the history is
 * re-read while somebody types (live, and after a refusal), so the newest version may hold a
 * colleague's words the writer never saw. Those are shown, and only a choice goes over them.
 */
export function NoteBody({
  session,
  leadId,
  callId,
  note,
}: {
  session: Session;
  leadId: string;
  callId?: string | null;
  note: TimelineNote;
}) {
  const me = useMe(session);
  const write = useWriteAccess(session, "leads:write", say("change a note"));
  const edit = useEditNote(session);
  const editing = useActionFeedback(edit, { errorTitle: say("Could not change the note"), successToast: say("Note saved") });
  const remove = useRemoveNote(session);
  const removing = useActionFeedback(remove, { errorTitle: say("Could not remove the note") });
  const [draft, setDraft] = useState<string | null>(null);
  const [from, setFrom] = useState(note.version);
  const changedMeanwhile = draft !== null && note.version !== from;
  useUnsavedGuard(draft !== null && draft !== note.body);
  const [confirming, setConfirming] = useState(false);
  const [discarding, setDiscarding] = useState(false);
  const id = useId();

  const mine = me.data?.user_id != null && me.data.user_id === note.author_user_id;
  const mayChange = write.allowed && (mine || me.data?.role === "owner");

  const save = () => {
    const body = draft?.trim() ?? "";
    if (!body || body.length > NOTE_MAX_CHARS || changedMeanwhile || editing.status === "pending") return;
    edit.mutate(
      { leadId, noteId: note.id, body, expectedVersion: from },
      { onSuccess: stopEditing },
    );
  };

  const startEditing = () => {
    setFrom(note.version);
    setDraft(note.body);
  };

  const stopEditing = () => {
    setDraft(null);
    setDiscarding(false);
  };

  if (draft !== null) {
    return (
      <form
        noValidate
        className="mt-2 space-y-2"
        onSubmit={(event) => {
          event.preventDefault();
          save();
        }}
      >
        <label htmlFor={`${id}-edit`} className="sr-only">
          {say("Change this note")}
        </label>
        <textarea
          id={`${id}-edit`}
          rows={3}
          value={draft}
          // Focus follows the press that opened the editor.
          // eslint-disable-next-line jsx-a11y/no-autofocus
          autoFocus
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              if (draft === note.body) stopEditing();
              else setDiscarding(true);
            }
            else if (sendsOnKey(event)) {
              event.preventDefault();
              save();
            }
          }}
          aria-invalid={draft.length > NOTE_MAX_CHARS || undefined}
          className={`${FIELD} mt-0 min-h-16 resize-y [overflow-wrap:anywhere]`}
        />
        {changedMeanwhile ? (
          <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink">
            <span className="basis-full">Someone changed this note while you wrote. It now says:</span>
            <span className="basis-full whitespace-pre-wrap text-ink-muted [overflow-wrap:anywhere]">{note.body}</span>
            <button type="button" className={TEXT_ACTION} onClick={() => setFrom(note.version)}>
              {say("Replace it with mine")}
            </button>
            <button type="button" className={TEXT_ACTION} onClick={stopEditing}>
              {say("Keep theirs")}
            </button>
          </div>
        ) : null}
        {discarding ? (
          <div role="alert" className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink">
            <span className="basis-full">{say("Discard your change?")}</span>
            <button type="button" className={TEXT_ACTION} onClick={stopEditing}>
              {say("Discard")}
            </button>
            <button type="button" className={TEXT_ACTION} onClick={() => setDiscarding(false)}>
              {say("Keep editing")}
            </button>
          </div>
        ) : null}
        <div className={discarding ? "hidden" : "flex flex-wrap items-center gap-2"}>
          <ActionButton
            type="submit"
            variant="secondary-sm"
            status={editing.status}
            retryable={editing.retryable}
            successLabel={say("Saved")}
            disabled={!draft.trim() || draft.length > NOTE_MAX_CHARS || changedMeanwhile}
          >
            {say("Save")}
          </ActionButton>
          <button type="button" className={TEXT_ACTION} onClick={stopEditing}>
            {say("Cancel")}
          </button>
          <CharsLeft text={draft} />
        </div>
      </form>
    );
  }

  return (
    <div className="mt-1.5 space-y-1">
      <p className="whitespace-pre-line text-body text-ink [overflow-wrap:anywhere]">{note.body}</p>
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-meta text-ink-faint">
        {note.edited_at && <span>{say("Edited {editedAt}", { editedAt: formatIST(note.edited_at) })}</span>}
        {mayChange && !confirming && (
          <>
            <button type="button" className={TEXT_ACTION} onClick={startEditing}>
              {say("Edit")}
            </button>
            <button type="button" className={TEXT_ACTION} onClick={() => setConfirming(true)}>
              {say("Remove")}
            </button>
          </>
        )}
        {mayChange && confirming && (
          <span role="group" aria-label={say("Remove this note?")} className="flex flex-wrap items-center gap-2">
            <span className="basis-full text-ink-muted">{say("Remove this note?")}</span>
            <ActionButton
              variant="danger"
              className="min-h-8 px-2.5 text-meta"
              status={removing.status}
              retryable={removing.retryable}
              successLabel={say("Removed")}
              onClick={() => removing.run({ leadId, noteId: note.id, callId })}
            >
              {say("Remove")}
            </ActionButton>
            <button type="button" className={TEXT_ACTION} onClick={() => setConfirming(false)}>
              {say("Keep")}
            </button>
          </span>
        )}
      </div>
    </div>
  );
}
