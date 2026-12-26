"use client";

/**
 * WHAT THE AGENT HAS BEEN TAUGHT ABOUT HOW IT SOUNDS (founder, 17 Nov 2026): the notes its
 * owner wrote after hearing lines in its voice, from any campaign's Call flow or here. Every
 * call it makes follows them, its campaigns' and lines' among them, from the next one. A note is
 * retired, never deleted.
 */

import { GraduationCap, Plus } from "lucide-react";
import { isImeComposing } from "@/lib/imeEnter";
import { languageLabel } from "@/lib/languageNames";
import { useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, RowInfo, RowOpener, SentenceRow, ValueChip } from "@/components/callSentence";
import { FIELD, ProblemNotice, Skeleton, formatIST } from "@/components/ui";
import { useClientSession } from "@/lib/api/session";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { useRetireVoiceNote, useTeachVoiceNote, useVoiceNotes } from "@/lib/api/voiceNotes";

function languageOf(tag: string): string {
  return tag ? languageLabel(tag) : "Every language";
}

export function AgentVoiceNotes({ agentId, canWrite = true }: { agentId: string; canWrite?: boolean }) {
  const session = useClientSession();
  const notes = useVoiceNotes(session, agentId);
  const teach = useTeachVoiceNote(session, agentId);
  const retire = useRetireVoiceNote(session, agentId);
  const teachFeedback = useActionFeedback(teach, { errorDisplay: "inline" });
  useActionFeedback(retire, { errorTitle: "Could not remove the note", successToast: "Note removed" });
  const [typed, setTyped] = useState("");
  useUnsavedGuard(typed.trim() !== "");

  const items = notes.data?.items ?? [];
  const full = notes.data ? items.length >= notes.data.limit : false;
  const add = () => {
    const note = typed.trim();
    // Enter reaches here past the button, so it waits for what the button waits for.
    if (!note || full || teach.isPending) return;
    teach.mutate({ note, language: "", source: "Agent page" }, { onSuccess: () => setTyped("") });
  };

  const [open, setOpen] = useState(false);
  if (!notes.data) {
    return (
      <SentenceRow icon={GraduationCap} place="festival" plain>
        {notes.error != null ? (
          <ProblemNotice what="What it was taught did not load." error={notes.error} onRetry={() => notes.refetch()} />
        ) : (
          <Skeleton rows={1} label="Loading what it was taught" />
        )}
      </SentenceRow>
    );
  }
  return (
    <SentenceRow
      icon={GraduationCap}
      place="festival"
      end={canWrite ? <RowOpener label="Teach it" about="how to sound" open={open} onPress={() => setOpen(!open)} /> : undefined}
    >
      {items.length === 0 ? (
        "Nothing taught yet"
      ) : (
        <>
          You taught it{" "}
          <ValueChip name="What you taught it" verb="Open" open={open} onPress={() => setOpen(!open)}>
            {items.length === 1 ? "1 thing" : `${items.length} things`}
          </ValueChip>
        </>
      )}
      <RowInfo about="what you taught it">
        <p>
          Notes you wrote after hearing it, here or in a campaign&apos;s call steps. It follows them from the next
          call, on every line and campaign it works on.
        </p>
      </RowInfo>
      <OpenUnder open={open}>
      {items.length > 0 && (
        <ul className="-mt-2.5 divide-y divide-line leading-normal">
          {items.map((n) => (
            <li key={n.id} className="flex items-start gap-3 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-body text-ink">{n.note}</p>
                <p className="text-meta text-ink-muted">
                  {languageOf(n.language)}
                  {n.source ? ` · ${n.source}` : ""} · {formatIST(n.created_at)}
                </p>
              </div>
              {canWrite && (
                <ActionButton
                  variant="text"
                  className="-my-1.5 -mr-2 shrink-0"
                  aria-label={`Remove "${n.note}"`}
                  status={retire.isPending && retire.variables === n.id ? "pending" : "idle"}
                  pendingLabel="Removing…"
                  disabled={retire.isPending && retire.variables !== n.id}
                  onClick={() => retire.mutate(n.id)}
                >
                  Remove
                </ActionButton>
              )}
            </li>
          ))}
        </ul>
      )}
      {canWrite && (
        <div className="mt-3 flex items-center gap-2">
          <input
            aria-label="Teach it how to sound"
            className={`${FIELD} mt-0 min-w-0 flex-1`}
            placeholder="Speak slower"
            value={typed}
            // Words typed while the last note is saving would be emptied with it.
            readOnly={teach.isPending}
            maxLength={300}
            onChange={(e) => setTyped(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Enter" && !isImeComposing(e)) {
                e.preventDefault();
                add();
              }
            }}
          />
          <ActionButton
            variant="secondary"
            status={teachFeedback.status}
            pendingLabel="Teaching…"
            successLabel="Taught"
            disabled={!typed.trim() || full}
            onClick={add}
          >
            <Plus aria-hidden className="h-4 w-4" />
            Teach
          </ActionButton>
        </div>
      )}
      {full && <p className="mt-1 text-meta text-ink-muted">It keeps {notes.data?.limit} notes. Remove one to add another.</p>}
      {teach.error != null && (
        <div className="mt-2">
          <ProblemNotice error={teach.error} />
        </div>
      )}
      </OpenUnder>
    </SentenceRow>
  );
}
