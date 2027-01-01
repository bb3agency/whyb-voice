"use client";

import { CircleCheck, Languages } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { TintCard } from "@/components/console/lightCards";
import { ProblemNotice, RestrictionNote, Skeleton } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useNotesLanguage, useSetNotesLanguage } from "@/lib/api/notesLanguage";
import { useClientSession } from "@/lib/api/session";

import { CardFoot } from "./cards";
import { ChoicePills } from "./ChoicePills";

/**
 * THE LANGUAGE OF WHAT WE WRITE ABOUT CALLS (D-1221), chosen on its own card of Settings. English until
 * the owner picks another. It changes no button or menu, no transcript and nothing a caller hears, so
 * the card says what it does change and what it leaves.
 */
export function NotesLanguageCard({ className = "" }: { className?: string }) {
  const session = useClientSession();
  const read = useNotesLanguage(session);
  const save = useSetNotesLanguage(session);
  // The choice itself shows the new state; a refusal is drawn under it.
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const write = useWriteAccess(session, "org:manage", "change the language of notes");
  const held = read.data;
  return (
    <div id="notes-language" className={`grid scroll-mt-24 ${className}`}>
      <TintCard icon={Languages} place="garden" title="Language of notes">
        {held ? (
          <>
            <ChoicePills
              label="Language of notes"
              options={held.choices.map(({ tag, name }) => ({ value: tag, label: name }))}
              // Moves at once and holds while it saves; a refusal puts it back.
              value={save.isPending ? save.variables : held.language}
              disabled={!write.allowed}
              saving={save.isPending}
              onChoose={(language) => feedback.run(language)}
            />
            <div className="mt-3 space-y-3 empty:hidden">
              <RestrictionNote reason={write.reason} />
              {save.error != null && <ProblemNotice error={save.error} />}
            </div>
            <CardFoot>
              <p role="status" className="flex items-start gap-2 text-body font-semibold text-brand-strong empty:hidden dark:text-brand-bright">
                {save.isSuccess ? (
                  <>
                    <CircleCheck aria-hidden className="mt-0.5 size-4.5 shrink-0" />
                    <span>New calls use this now. The last 30 days follow.</span>
                  </>
                ) : null}
              </p>
              {save.isSuccess ? null : (
                <p className="text-meta text-ink-muted">
                  <span>Summaries and details from calls.</span> <span>The transcript stays as it was spoken.</span>
                </p>
              )}
            </CardFoot>
          </>
        ) : (
          <div className="mt-3.5">
            {read.isError ? (
              <ProblemNotice error={read.error} what="Your language of notes did not load." onRetry={() => void read.refetch()} />
            ) : (
              <Skeleton rows={2} label="Reading your language of notes" />
            )}
          </div>
        )}
      </TintCard>
    </div>
  );
}
