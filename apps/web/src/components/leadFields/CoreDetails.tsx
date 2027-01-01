"use client";

/**
 * THE DETAILS EVERY CALL WRITES DOWN, under the client's own names (founder decision 15): what each
 * holds never changes, only the name shown. The client's page and the operator's share the rename.
 */

import { useState } from "react";
import type { UseMutationResult } from "@tanstack/react-query";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { LoadTheLatest, isChangedElsewhere } from "@/components/changedElsewhere";
import { FIELD, ProblemNotice, SECONDARY_BUTTON } from "@/components/ui";
import type { CoreLabelsIn, LeadFields } from "@/lib/api/leadFields";
import { lookup } from "@/lib/lookup";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/** The core, in the owner's words. The server's labels head each row; these explain them. */
const CORE_MEANING: Readonly<Record<string, string>> = {
  name: "Who called",
  need: "What they want, or why they called",
  preferred_time: "When they'd like it, or a time to call back",
  other_number: "Another number they asked to be reached on",
  language: "The language they spoke",
  notes: "Anything else worth knowing before you call back",
};

/** What a core detail holds. The client reads it of calls made as well as calls answered, where the
 *  person on the line did not call. */
export function coreMeaning(key: string, audience: "client" | "operator"): string | undefined {
  return audience === "client" && key === "name" ? "Who was on the call" : lookup(CORE_MEANING, key);
}

/** `CoreLabelsIn.labels`' limit (`lead_fields.CORE_LABEL_MAX_CHARS`). */
const CORE_LABEL_MAX = 40;

const labelsOf = (data: LeadFields) => Object.fromEntries(data.core_fields.map((f) => [f.key, f.label]));

/** One rename, from the press to the saved names. */
export function useCoreNames({
  data,
  rename,
  reload,
}: {
  data: LeadFields;
  rename: UseMutationResult<LeadFields, Error, CoreLabelsIn>;
  /** Read the lead details again now. Rejects when it cannot. */
  reload: () => Promise<LeadFields>;
}) {
  const fields = data.core_fields;
  const defaults = data.core_default_labels;
  const [names, setNames] = useState<Record<string, string> | null>(null);
  // The names this edit was opened on, which a save says it is changing.
  const [began, setBegan] = useState(data);
  const renaming = useActionFeedback(rename, { errorDisplay: "inline", successToast: "Names saved" });
  const editing = names !== null;
  useUnsavedGuard(editing && fields.some((f) => (names?.[f.key] ?? "").trim() !== f.label));
  const start = () => {
    rename.reset();
    setBegan(data);
    setNames(labelsOf(data));
  };
  const save = () => {
    if (!names) return;
    // A name left as the default, or cleared, is sent blank: the platform's name again.
    const labels: CoreLabelsIn["labels"] = Object.fromEntries(
      fields.map((f) => {
        const typed = (names[f.key] ?? "").trim();
        return [f.key, typed === lookup(defaults, f.key) ? "" : typed];
      }),
    );
    rename.mutate({ labels, expected_digest: began.core_labels_digest }, { onSuccess: () => setNames(null) });
  };
  const loadLatest = async () => {
    const latest = await reload();
    const opened = labelsOf(began);
    setNames((typed) => {
      if (!typed) return typed;
      const mine = Object.entries(typed).filter(([key, name]) => name !== opened[key]);
      return { ...labelsOf(latest), ...Object.fromEntries(mine) };
    });
    setBegan(latest);
    rename.reset();
  };
  return { fields, defaults, names, setNames, editing, start, save, loadLatest, error: rename.error, status: renaming.status };
}

export function CoreNamesForm({ edit, audience }: { edit: ReturnType<typeof useCoreNames>; audience: "client" | "operator" }) {
  const { fields, defaults, names, setNames, error } = edit;
  if (!names) return null;
  return (
    <form
      noValidate
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        edit.save();
      }}
    >
      <ul className="grid grid-cols-[repeat(auto-fit,minmax(min(100%,14rem),1fr))] gap-x-8 gap-y-3">
        {fields.map((field) => (
          <li key={field.key} className="min-w-0">
            <label className="block">
              <span className="block text-meta text-ink-muted">
                {coreMeaning(field.key, audience) ?? lookup(defaults, field.key)}
              </span>
              <input
                value={names[field.key] ?? ""}
                maxLength={CORE_LABEL_MAX}
                placeholder={lookup(defaults, field.key)}
                onChange={(event) => setNames({ ...names, [field.key]: event.target.value })}
                className={FIELD}
              />
            </label>
          </li>
        ))}
      </ul>
      <p className="text-meta text-ink-muted">Leave one empty to use the usual name.</p>
      {error ? <ProblemNotice error={error} /> : null}
      {isChangedElsewhere(error) ? <LoadTheLatest onLoad={edit.loadLatest} /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <ActionButton type="submit" status={edit.status} pendingLabel="Saving…">
          Save names
        </ActionButton>
        <button type="button" className={SECONDARY_BUTTON} onClick={() => setNames(null)}>
          Cancel
        </button>
      </div>
    </form>
  );
}
