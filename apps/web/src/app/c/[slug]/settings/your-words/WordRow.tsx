"use client";

import { useEffect, useRef, useState } from "react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { OpenUnder, TIGHT_ON_TOUCH, ThingRow, ValueChip } from "@/components/callSentence";
import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, FIELD_LABEL, ProblemNotice } from "@/components/ui";
import { useSaveOwnWords, type OwnWordsRead } from "@/lib/api/ownWords";
import { useClientSession } from "@/lib/api/session";
import { OWN_WORD_MAX, capitalised, inSentence, withArticle, type OwnWordKey } from "@/lib/ownWords";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

/** One word on the page. Its box also holds the word for the other number, so "patients" is never left
 *  beside "member". */
export interface WordRowSpec {
  readonly key: OwnWordKey;
  readonly label: string;
  readonly boxes: readonly { readonly key: OwnWordKey; readonly label: string }[];
}

const PEOPLE = [
  { key: "people", label: "Everyone" },
  { key: "person", label: "One person" },
] as const;

export const WORD_ROWS: readonly WordRowSpec[] = [
  { key: "people", label: "Everyone", boxes: PEOPLE },
  { key: "person", label: "One person", boxes: PEOPLE },
  {
    key: "booking",
    label: "A booking",
    boxes: [
      { key: "booking", label: "One booking" },
      { key: "bookings", label: "Many bookings" },
    ],
  },
];

/** How the word reads where it is used: a menu entry and "Everyone" begin with a capital. */
const shown = (key: OwnWordKey, word: string) => (key === "person" ? word : capitalised(word));

export function WordRow({
  row,
  words,
  open,
  canWrite,
  onOpen,
  onClose,
}: {
  row: WordRowSpec;
  words: OwnWordsRead;
  open: boolean;
  canWrite: boolean;
  onOpen: () => void;
  onClose: () => void;
}) {
  const [saved, setSaved] = useState(false);
  const chip = useRef<HTMLButtonElement>(null);
  const close = () => {
    onClose();
    chip.current?.focus();
  };
  return (
    <ThingRow
      className={TIGHT_ON_TOUCH}
      end={
        <ValueChip
          ref={chip}
          mark="edit"
          name={row.label}
          open={open}
          saved={saved}
          onPress={
            canWrite
              ? () => {
                  setSaved(false);
                  onOpen();
                }
              : undefined
          }
        >
          {shown(row.key, words[row.key])}
        </ValueChip>
      }
    >
      <span className="text-ink-muted">{row.label}</span>
      <OpenUnder open={open}>
        {open ? (
          <WordForm
            row={row}
            words={words}
            onDone={() => {
              setSaved(true);
              close();
            }}
            onCancel={close}
          />
        ) : null}
      </OpenUnder>
    </ThingRow>
  );
}

function WordForm({ row, words, onDone, onCancel }: { row: WordRowSpec; words: OwnWordsRead; onDone: () => void; onCancel: () => void }) {
  const save = useSaveOwnWords(useClientSession());
  const feedback = useActionFeedback(save, { errorDisplay: "inline" });
  const [typed, setTyped] = useState<Partial<Record<OwnWordKey, string>>>(() =>
    Object.fromEntries(row.boxes.map(({ key }) => [key, shown(key, words[key])])),
  );
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => first.current?.focus(), []);

  const word = (key: OwnWordKey) => inSentence(typed[key] ?? "") || words.suggested[key];
  const changed = row.boxes.filter(({ key }) => word(key) !== words[key]);
  useUnsavedGuard(changed.length > 0);
  const own = row.boxes.some(({ key }) => words.owner_set.includes(key));
  const [one, many] = row.key === "booking" ? [word("booking"), word("bookings")] : [word("person"), word("people")];

  const submit = () => {
    if (save.isPending) return;
    if (changed.length === 0) return onCancel();
    // The suggested word is sent as none of the owner's, so it goes on being the suggested one.
    save.mutate(Object.fromEntries(changed.map(({ key }) => [key, word(key) === words.suggested[key] ? null : word(key)])), {
      onSuccess: onDone,
    });
  };
  return (
    <form
      noValidate
      aria-label={row.label}
      className="space-y-4"
      onSubmit={(event) => {
        event.preventDefault();
        submit();
      }}
    >
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        {row.boxes.map(({ key, label }) => (
          <label key={key} className="block min-w-0">
            <span className={FIELD_LABEL}>{label}</span>
            <input
              ref={key === row.key ? first : undefined}
              value={typed[key] ?? ""}
              maxLength={OWN_WORD_MAX}
              autoCapitalize="none"
              autoComplete="off"
              enterKeyHint="done"
              placeholder={shown(key, words.suggested[key])}
              onChange={(event) => setTyped({ ...typed, [key]: event.target.value })}
              className={FIELD}
            />
          </label>
        ))}
      </div>
      <p aria-live="polite" className="text-meta text-ink-muted">
        {row.key === "booking"
          ? `It will read: “${capitalised(many)}”, “Add ${withArticle(one)}”.`
          : `It will read: “${capitalised(many)}”, “Choose ${many}”, “Add ${withArticle(one)}”.`}
      </p>
      {save.error ? <ProblemNotice error={save.error} /> : null}
      <div className="flex flex-wrap items-center gap-3">
        <ActionButton type="submit" status={feedback.status} pendingLabel="Saving…">
          Save
        </ActionButton>
        <button type="button" className={TEXT_ACTION} onClick={onCancel}>
          Cancel
        </button>
        {own ? (
          <button
            type="button"
            className={TEXT_ACTION}
            onClick={() => {
              if (!save.isPending) save.mutate(Object.fromEntries(row.boxes.map(({ key }) => [key, null])), { onSuccess: onDone });
            }}
          >
            {`Use “${shown(row.key, words.suggested[row.key])}” again`}
          </button>
        ) : null}
      </div>
    </form>
  );
}
