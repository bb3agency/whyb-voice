"use client";

import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { CalendarCheck, Plus, User, Users, type LucideIcon } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { CardName, LightTile } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { FIELD, FIELD_LABEL, ProblemNotice } from "@/components/ui";
import { useSaveOwnWords, type OwnWordsRead } from "@/lib/api/ownWords";
import { useClientSession } from "@/lib/api/session";
import { OWN_WORD_MAX, capitalised, inSentence, withArticle, type OwnWordKey } from "@/lib/ownWords";
import type { Place } from "@/lib/places";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { ChangeMark } from "./ChangeMark";

/** One word on the page. Its box also holds the word for the other number, so "patients" is never left
 *  beside "member". */
export interface WordRowSpec {
  readonly key: OwnWordKey;
  readonly label: string;
  readonly icon: LucideIcon;
  readonly place: Place;
  readonly boxes: readonly { readonly key: OwnWordKey; readonly label: string }[];
}

const PEOPLE = [
  { key: "people", label: "Everyone" },
  { key: "person", label: "One person" },
] as const;

export const WORD_ROWS: readonly WordRowSpec[] = [
  { key: "people", label: "Everyone", icon: Users, place: "festival", boxes: PEOPLE },
  { key: "person", label: "One person", icon: User, place: "evening", boxes: PEOPLE },
  {
    key: "booking",
    label: "A booking",
    icon: CalendarCheck,
    place: "sea",
    boxes: [
      { key: "booking", label: "One booking" },
      { key: "bookings", label: "Many bookings" },
    ],
  },
];

/** How the word reads where it is used: a menu entry and "Everyone" begin with a capital. */
const shown = (key: OwnWordKey, word: string) => (key === "person" ? word : capitalised(word));

/** The same word over its tile, where one person has an article: "A patient". */
const onTile = (key: OwnWordKey, word: string) => capitalised(key === "person" ? withArticle(word) : word);

/** One of the business's words, large, with a button or a menu entry as it reads on the screens. */
export function WordTile({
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
  const change = useRef<HTMLButtonElement>(null);
  const value = useId();
  const close = () => {
    onClose();
    change.current?.focus();
  };
  const word = words[row.key];
  return (
    <LightTile>
      <div className="flex items-center justify-between gap-2">
        <CardName icon={row.icon} place={row.place}>
          {row.label}
        </CardName>
        {canWrite ? (
          <ChangeMark
            ref={change}
            name={row.label}
            open={open}
            saved={saved}
            describedBy={value}
            className="flex-row-reverse text-meta text-brand-strong dark:text-brand-bright"
            onPress={() => {
              setSaved(false);
              onOpen();
            }}
          >
            {open ? "Close" : "Change"}
          </ChangeMark>
        ) : null}
      </div>
      <p id={value} className="mt-3 text-figure text-ink [overflow-wrap:anywhere]">
        {onTile(row.key, word)}
      </p>
      {open ? (
        <div className="mt-3">
          <WordForm
            row={row}
            words={words}
            onDone={() => {
              setSaved(true);
              close();
            }}
            onCancel={close}
          />
        </div>
      ) : (
        <div aria-hidden className="mt-auto flex pt-3.5">
          {row.key === "people" ? (
            <Sample place={row.place}>
              <Users className="size-4.25 shrink-0 text-(--place)" />
              {capitalised(word)}
            </Sample>
          ) : (
            <Sample>
              <Plus className="size-4 shrink-0" />
              Add {withArticle(word)}
            </Sample>
          )}
        </div>
      )}
    </LightTile>
  );
}

/** A menu entry in its place's colour, or a button, as the word stands on one. Not pressable. */
function Sample({ place, children }: { place?: Place; children: ReactNode }) {
  return (
    <span
      data-place={place}
      className={`inline-flex min-w-0 items-center gap-2 rounded-[0.5625rem] px-3.5 py-1.75 text-body font-semibold [overflow-wrap:anywhere] ${place ? "bg-(--place-tint) text-ink" : "bg-action text-on-action"}`}
    >
      {children}
    </span>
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
      <div className="grid grid-cols-1 gap-3">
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
