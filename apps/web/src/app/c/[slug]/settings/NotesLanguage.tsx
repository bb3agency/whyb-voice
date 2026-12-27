"use client";

import { Languages } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { RowValue } from "@/components/console/rowValue";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { notesLanguageName, useNotesLanguage, useSetNotesLanguage } from "@/lib/api/notesLanguage";
import { useClientSession } from "@/lib/api/session";

import { FoldSection, NOT_LOADED } from "../campaigns/FoldSection";

/**
 * THE LANGUAGE OF WHAT WE WRITE ABOUT CALLS (D-1221), as one row of Settings that opens in place.
 * English until the owner picks another. It changes no button or menu, no transcript and
 * nothing a caller hears, so the row says what it does change and what it leaves.
 */
export function NotesLanguageRow() {
  const session = useClientSession();
  const read = useNotesLanguage(session);
  const save = useSetNotesLanguage(session);
  // The choice itself shows the new state; a refusal is drawn under it.
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", "change the language of notes");
  const held = read.data;
  return (
    <FoldSection
      id="notes-language"
      title="Language of notes"
      tone="settings"
      icon={Languages}
      value={<RowValue>{held ? notesLanguageName(held) : read.isError ? NOT_LOADED() : null}</RowValue>}
    >
      {held ? (
        <div className="space-y-3">
          <div className="text-body text-ink-muted">
            <p>Summaries and details from calls.</p>
            <p>The transcript stays as it was spoken.</p>
          </div>
          <SegmentedControl
            label="Language of notes"
            // Moves at once and holds while it saves; a refusal puts it back.
            options={held.choices.map(({ tag, name }) => ({
              value: tag,
              label: name,
              disabled: !write.allowed || save.isPending,
            }))}
            value={save.isPending ? save.variables : held.language}
            onValueChange={(language) => feedback.run(language)}
          />
          <RestrictionNote reason={write.reason} />
          <p role="status" className="text-meta text-ink-muted empty:hidden">
            {save.isSuccess ? "New calls use this now. The last 30 days follow." : null}
          </p>
          {save.error != null && <ProblemNotice error={save.error} />}
        </div>
      ) : read.isError ? (
        <ProblemNotice error={read.error} what="Your language of notes did not load." onRetry={() => void read.refetch()} />
      ) : (
        <Skeleton rows={2} label="Reading your language of notes" />
      )}
    </FoldSection>
  );
}
