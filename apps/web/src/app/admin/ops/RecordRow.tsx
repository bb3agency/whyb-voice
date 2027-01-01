"use client";

import type { ReactNode } from "react";

import { ActionButton } from "@/components/arc/feedback";
import { SavedTick } from "@/components/console/savedTick";

import { useInlineForm } from "./useInlineForm";

export type InlineForm = ReturnType<typeof useInlineForm>;

/**
 * One recorded fact and the one way to change it, for every price, rate, fee and data-use record
 * in the console: what is on record, "Change" (or "Record" the first time) after it, and the form
 * under its own row. A save shows on the row itself: its new value, "Saved", and focus back on
 * the button.
 */
export function RecordRow({
  name,
  recorded,
  access,
  children,
  form,
}: {
  /** What is recorded, so a screen reader's list of buttons is not twenty times "Change". */
  name: string;
  recorded: boolean;
  access: { allowed: boolean; reason: string | null };
  children: ReactNode;
  /** Absent on a row kept as a record, which takes no new entry. */
  form?: (inline: InlineForm) => ReactNode;
}) {
  const inline = useInlineForm();
  const word = recorded ? "Change" : "Record";
  return (
    <>
      <div className="flex flex-col items-start gap-3 sm:flex-row sm:justify-between">
        <div className="w-full min-w-0 sm:flex-1">{children}</div>
        {form && !inline.open && (
          <div className="flex shrink-0 items-center gap-3 sm:flex-row-reverse">
            <ActionButton
              ref={inline.opener}
              variant="secondary-sm"
              aria-label={`${word}: ${name}`}
              title={access.reason ?? undefined}
              disabled={!access.allowed}
              onClick={inline.show}
            >
              {word}
            </ActionButton>
            <SavedTick at={inline.savedAt} />
          </div>
        )}
      </div>
      {form && inline.open && <div className="mt-3 border-t border-line pt-4">{form(inline)}</div>}
    </>
  );
}
