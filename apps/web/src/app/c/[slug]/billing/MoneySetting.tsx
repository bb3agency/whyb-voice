"use client";

import { useEffect, type ReactNode } from "react";

import type { FeedbackStatus } from "@/components/arc/feedback";
import { MoneyInput } from "@/components/arc/money-input";
import { EditableSetting, RowEditor, useRowChange, useRowEditor } from "@/components/callHandlingRows";
import { sameRupees } from "@/lib/api/credits";
import { say } from "@/lib/words/say";

/**
 * A sum of money as a value in a sentence: pressed, its box opens under the sentence with a Save that
 * shows once the sum differs. Money stays a decimal string (hard rule 7).
 */
export function MoneySetting({
  name,
  label,
  saved,
  canChange,
  paise = true,
  hint,
  problem,
  status,
  error,
  saveLabel = say("Save"),
  note,
  onSave,
  onChanged,
  children,
}: {
  /** What the sum is of; also its box's label unless `label` says otherwise. */
  name: string;
  label?: string;
  /** The saved sum, "" for none. */
  saved: string;
  canChange: boolean;
  paise?: boolean;
  hint?: string | ((draft: string) => string);
  /** Why this sum cannot be saved. */
  problem: (draft: string) => string | null;
  /** Of this sum's own save, not of another that the same request carries. */
  status: FeedbackStatus;
  error: Error | null;
  saveLabel?: string;
  /** What saving this sum would do, where the button does not say it. */
  note?: (draft: string) => ReactNode;
  /** Call `done` once it is saved: the box closes on it. */
  onSave: (sum: string, done: () => void) => void;
  /** Whether the open box holds a sum that is not saved. */
  onChanged?: (changed: boolean) => void;
  /** The sum as the sentence says it. */
  children: ReactNode;
}) {
  const editor = useRowEditor(() => saved, error);
  const { editing, form: draft, setForm: setDraft, close } = editor;
  const changed = editing && draft !== saved && !sameRupees(draft, saved);
  useRowChange(editor, changed);
  useEffect(() => onChanged?.(changed), [changed, onChanged]);
  const fault = changed ? problem(draft) : null;
  return (
    <EditableSetting
      name={name}
      value={children}
      canChange={canChange}
      editing={editing}
      changed={changed}
      status={status}
      onOpen={editor.open}
      onClose={close}
    >
      <RowEditor
        label={saveLabel}
        changed={changed}
        disabled={fault !== null}
        status={status}
        refusal={editor.refusal}
        onCancel={close}
        onSave={() => onSave(draft, close)}
      >
        <MoneyInput
          label={label ?? name}
          hideLabel={label === undefined}
          paise={paise}
          value={draft}
          onChange={setDraft}
          hint={typeof hint === "function" ? hint(draft) : hint}
          error={fault ?? undefined}
        />
        {changed && note ? note(draft) : null}
      </RowEditor>
    </EditableSetting>
  );
}
