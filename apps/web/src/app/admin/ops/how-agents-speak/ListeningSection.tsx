"use client";

import { useEffect, useMemo, useState } from "react";

import { WriteFailure } from "@/app/admin/writeFailure";
import { FormEnd } from "@/components/admin/writeEnd";
import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { SearchField } from "@/components/arc/search-field";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { SegmentedControl } from "@/components/interior/segmented-control";
import {
  Disclosure,
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
  formatIST,
} from "@/components/ui";
import {
  GROUP_LABELS,
  textToValue,
  useCallWord,
  useCallWords,
  useChangeCallWord,
  valueToText,
  type CallWord,
} from "@/lib/api/callWords";
import { Why } from "@/components/why";
import { lookup } from "@/lib/lookup";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { useOpenRows } from "../useOpenRows";

import { firstSentence, tableParts, tidyTable, whatItHolds, withPart } from "./listenWords";

const SHOWS = ["asked", "edited", "all"] as const;
type Show = (typeof SHOWS)[number];

const SHAPE_HINTS: Record<CallWord["shape"], string> = {
  pattern: "One pattern. Separate alternatives with |.",
  list: "One word or phrase per line.",
  table: "The whole table as JSON. Keep the shape of the shipped one.",
};

/** The name of a list without its group: "detection.topic.pricing" → "Topic pricing". */
export function entryName(key: string): string {
  const rest = key.includes(".") ? key.slice(key.indexOf(".") + 1) : key;
  const words = rest.replace(/^_+/, "").replace(/[._]+/g, " ").trim().toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/**
 * Whether a list still waits for the founder's words. `asked_for` is the shipped file's
 * request and a save never changes the file, so a list he has already written is not
 * waiting any more; its request stays on the row, muted, as what was asked.
 */
export function needsWords(entry: Pick<CallWord, "asked_for" | "edited">): boolean {
  return Boolean(entry.asked_for) && !entry.edited;
}

function groupLabel(group: string): string {
  return lookup(GROUP_LABELS, group) ?? group.replace(/_/g, " ");
}

function EntryEditor({ entry, onClose }: { entry: CallWord; onClose: () => void }) {
  const detail = useCallWord(entry.key);
  const change = useChangeCallWord();
  const feedback = useActionFeedback(change, {
    errorDisplay: "inline",
    successToast: (_data, vars) => (vars.value === null ? "Shipped words back in use" : "Saved"),
  });
  const [from] = useState(() => valueToText(entry.shape, entry.value));
  const [text, setText] = useState(from);
  const [note, setNote] = useState("");
  useUnsavedGuard(text !== from || note.trim() !== "");
  const parsed = textToValue(entry.shape, text);
  // A table opens as one box per list of words; as one text only when asked, or when it holds
  // something a box cannot.
  const [asText, setAsText] = useState(false);
  const parts = entry.shape === "table" && !asText && parsed.ok ? tableParts(parsed.value) : null;
  const setPart = (path: readonly string[], words: string | string[]) => {
    if (parsed.ok && typeof parsed.value === "object" && !Array.isArray(parsed.value)) {
      setText(JSON.stringify(withPart(parsed.value, path, words), null, 2));
    }
  };
  const id = `words-${entry.key.replace(/[^A-Za-z0-9]/g, "-")}`;
  const pressedReset = change.variables?.value === null;

  // Closed from the outcome, not a per-call `onSuccess`: only `run` raises the toast from
  // its own promise, which still settles after this editor has unmounted.
  useEffect(() => {
    if (feedback.status === "success") onClose();
  }, [feedback.status, onClose]);

  const send = (value: CallWord["value"] | null) =>
    feedback.run({ key: entry.key, value, note, confirmation: entry.confirmation });

  return (
    <form
      className="space-y-3 rounded-card bg-surface-muted/60 px-4 py-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (parsed.ok) send(parts ? tidyTable(parsed.value) : parsed.value);
      }}
    >
      {parts ? (
        <fieldset className="space-y-3">
          <legend className={FIELD_LABEL}>Words</legend>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            {parts.map((part) => {
              const boxId = `${id}-${part.path.join("-")}`;
              const lines = Array.isArray(part.value);
              return (
                <label key={part.path.join(".")} className="block" htmlFor={boxId}>
                  <span className={FIELD_LABEL}>
                    {part.name}
                    {lines ? ", one per line" : ""}
                  </span>
                  <textarea
                    id={boxId}
                    rows={3}
                    spellCheck={false}
                    value={Array.isArray(part.value) ? part.value.join("\n") : part.value}
                    onChange={(e) => setPart(part.path, lines ? e.target.value.split("\n") : e.target.value)}
                    className={FIELD}
                  />
                </label>
              );
            })}
          </div>
        </fieldset>
      ) : (
        <label className="block" htmlFor={`${id}-value`}>
          <span className={FIELD_LABEL}>Words</span>
          <span className={FIELD_HINT}>{SHAPE_HINTS[entry.shape]}</span>
          <textarea
            id={`${id}-value`}
            rows={entry.shape === "pattern" ? 4 : 10}
            value={text}
            spellCheck={false}
            onChange={(e) => setText(e.target.value)}
            aria-invalid={!parsed.ok}
            aria-describedby={parsed.ok ? undefined : `${id}-parse`}
            className={entry.shape === "list" ? FIELD : `${FIELD} font-mono`}
          />
        </label>
      )}
      {!parsed.ok ? (
        <p id={`${id}-parse`} className="text-body text-danger">
          {parsed.reason}
        </p>
      ) : null}
      {entry.shape === "table" && parsed.ok && tableParts(parsed.value) ? (
        <button type="button" className={`${TEXT_ACTION_SM} -ml-2`} onClick={() => setAsText(!asText)}>
          {asText ? "Edit it box by box" : "Edit it as one text, to add or remove a box"}
        </button>
      ) : null}
      <label className="block" htmlFor={`${id}-note`}>
        <span className={FIELD_LABEL}>Why (optional)</span>
        <input
          id={`${id}-note`}
          maxLength={300}
          value={note}
          onChange={(e) => setNote(e.target.value)}
          className={FIELD}
        />
      </label>
      <FormEnd error={change.error} failure={<WriteFailure error={change.error} actionLabel="Save" />}>
        <div className="flex flex-wrap gap-2">
          <ActionButton
            type="submit"
            status={pressedReset ? "idle" : feedback.status}
            disabled={!parsed.ok || (change.isPending && pressedReset)}
            pendingLabel="Saving…"
          >
            Save
          </ActionButton>
          {entry.edited ? (
            <ActionButton
              variant="secondary"
              status={pressedReset ? feedback.status : "idle"}
              disabled={change.isPending && !pressedReset}
              pendingLabel="Putting back…"
              onClick={() => send(null)}
            >
              Use the shipped words
            </ActionButton>
          ) : null}
          <ActionButton variant="secondary" disabled={change.isPending} onClick={onClose}>
            Cancel
          </ActionButton>
        </div>
      </FormEnd>
      {detail.data && detail.data.history.length > 0 ? (
        <div className="space-y-1">
          <p className={FIELD_LABEL}>Changed before</p>
          <ul className="space-y-1 text-meta text-ink-muted">
            {detail.data.history.map((item) => (
              <li key={item.changed_at}>
                {formatIST(item.changed_at, { year: true })}
                {" · "}
                {item.value === null ? "shipped words put back" : "saved"}
                {item.note ? ` · ${item.note}` : ""}
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </form>
  );
}

function EntryRow({
  entry,
  editing,
  onEdit,
  onClose,
}: {
  entry: CallWord;
  editing: boolean;
  onEdit: () => void;
  onClose: () => void;
}) {
  const name = entryName(entry.key);
  const asks = needsWords(entry);
  // What was asked for while it waits; else the first words of the note say what the list is for.
  const lead = asks ? entry.asked_for : entry.note ? firstSentence(entry.note) : null;
  const note = entry.note && entry.note !== lead ? entry.note : null;
  return (
    <li className="space-y-3 py-3 first:pt-0 last:pb-0">
      <div className="flex flex-wrap items-start gap-x-4 gap-y-2">
        <div className="min-w-0 basis-full sm:flex-1 sm:basis-0">
          <div className="max-w-prose space-y-1">
            <p className="text-body font-semibold text-ink">{name}</p>
            {lead ? <p className="break-words text-body text-ink">{lead}</p> : null}
            <p className="break-words text-meta text-ink-muted">{whatItHolds(entry)}</p>
            {note || (entry.asked_for && !asks) ? (
              <Why label="Details">
                {note ? <p className="break-words">{note}</p> : null}
                {entry.asked_for && !asks ? <p className="break-words">Asked for: {entry.asked_for}</p> : null}
              </Why>
            ) : null}
          </div>
        </div>
        <div className="flex max-w-full flex-1 items-center gap-3 sm:flex-none">
          {asks ? (
            <StatusPill tone="warn">Needs your words</StatusPill>
          ) : (
            <StatusPill tone={entry.edited ? "ok" : "neutral"}>{entry.edited ? "Edited" : "As shipped"}</StatusPill>
          )}
          {!editing ? (
            <button
              type="button"
              className={`${SECONDARY_BUTTON_SM} ml-auto`}
              onClick={onEdit}
              aria-label={`Edit: ${name}`}
            >
              Edit
            </button>
          ) : null}
        </div>
      </div>
      {editing ? <EntryEditor entry={entry} onClose={onClose} /> : null}
    </li>
  );
}

/**
 * The words the call checks listen for, in every language (G-C2), which the founder writes and
 * corrects. The shipped file is the default; a save is used by every check within a minute,
 * without a release. Opens on the lists that wait for his words.
 */
export function ListeningSection({ enabled }: { enabled: boolean }) {
  const list = useCallWords(enabled);
  const [show, setShow] = useState<Show>("asked");
  const [search, setSearch] = useState("");
  const editing = useOpenRows();
  // A group's React key. Another choice of lists draws the groups afresh, open or closed as that
  // choice has them, but not one with a list half written in it.
  const [drawn, setDrawn] = useState<{ turn: number; kept: ReadonlyMap<string, number> }>({ turn: 0, kept: new Map() });
  const drawnKey = (group: string) => drawn.kept.get(group) ?? drawn.turn;

  const isOpen = editing.has;
  const entries = useMemo(() => list.data?.entries ?? [], [list.data]);
  const asked = entries.filter(needsWords).length;
  const groups = useMemo(() => {
    const needle = search.trim().toLowerCase();
    const shown = entries.filter(
      (entry) =>
        // A list being written stays, whatever is looked for next.
        isOpen(entry.key) ||
        ((show === "all" || (show === "asked" ? needsWords(entry) : entry.edited)) &&
          (!needle ||
            entry.key.toLowerCase().includes(needle) ||
            entryName(entry.key).toLowerCase().includes(needle) ||
            (entry.note ?? "").toLowerCase().includes(needle))),
    );
    const byGroup = new Map<string, CallWord[]>();
    for (const entry of shown) byGroup.set(entry.group, [...(byGroup.get(entry.group) ?? []), entry]);
    return [...byGroup.entries()];
  }, [entries, show, search, isOpen]);

  if (!list.data) {
    return list.error != null ? (
      <ProblemNotice error={list.error} what="The word lists could not be read." onRetry={() => void list.refetch()} />
    ) : (
      <Skeleton rows={4} label="Loading the word lists" />
    );
  }
  return (
    <div className="space-y-6">
      <p className="max-w-prose text-body text-ink-muted">
        {asked > 0 ? (
          <>
            <b className="font-semibold text-ink">{`${asked} list${asked === 1 ? "" : "s"} need${asked === 1 ? "s" : ""} your words`}</b>. Until
            then those checks miss what is not listed.{" "}
          </>
        ) : null}
        A saved list is used within a minute.
      </p>
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          label="Show"
          value={show}
          onValueChange={(value) => {
            const written = groups.filter(([, rows]) => rows.some((entry) => editing.has(entry.key)));
            setDrawn({ turn: drawn.turn + 1, kept: new Map(written.map(([group]) => [group, drawnKey(group)])) });
            setShow(SHOWS.find((one) => one === value) ?? "asked");
          }}
          options={[
            { value: "asked", label: "Needs your words", count: formatCount(asked) },
            { value: "edited", label: "Edited" },
            { value: "all", label: "All", count: formatCount(entries.length) },
          ]}
        />
        <SearchField
          label="Find a list"
          hideLabel
          placeholder="Find a list"
          value={search}
          onValueChange={setSearch}
          className="w-full sm:w-64"
        />
      </div>
      {groups.length === 0 ? (
        <p className="text-body text-ink-muted">
          {search.trim()
            ? "No list matches."
            : show === "edited"
              ? "Nothing edited yet: every list is as shipped."
              : show === "asked"
                ? "No list is waiting for your words."
                : "No word lists yet."}
        </p>
      ) : (
        <div className="border-t border-line">
          {groups.map(([group, rows]) => (
            <Disclosure
              key={`${group} ${drawnKey(group)}`}
              variant="inline"
              headingLevel={3}
              title={groupLabel(group)}
              status={`${formatCount(rows.length)} ${rows.length === 1 ? "list" : "lists"}`}
              // All of them at once is hundreds of lists, so there the groups start closed.
              defaultOpen={show !== "all" || search.trim() !== "" || rows.some((entry) => editing.has(entry.key))}
            >
              <ul className="divide-y divide-line">
                {rows.map((entry) => (
                  <EntryRow
                    key={entry.key}
                    entry={entry}
                    editing={editing.has(entry.key)}
                    onEdit={() => editing.open(entry.key)}
                    onClose={() => editing.close(entry.key)}
                  />
                ))}
              </ul>
            </Disclosure>
          ))}
        </div>
      )}
      <Why label="About these lists">
        <p className="whitespace-pre-line [overflow-wrap:anywhere]">{list.data.about}</p>
      </Why>
    </div>
  );
}
