"use client";

import { useEffect, useRef, useState, type ReactNode, type Ref } from "react";
import clsx from "clsx";

import { WriteFailure } from "@/app/admin/writeFailure";
import { ActionButton, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { Field } from "@/components/arc/field";
import { SearchField } from "@/components/arc/search-field";
import { Section } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { useFormValidation } from "@/components/formValidation";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { FIELD, FIELD_HINT, type NoticeTone } from "@/components/ui";
import {
  ADDABLE_KINDS,
  KIND_LABELS,
  entrySummary,
  useBringBack,
  useChangeEntry,
  type EntryAction,
  type EntryKind,
  type LanguageStyle,
  type StyleEntry,
  type StyleValue,
} from "@/lib/api/spokenStyle";
import { ApiProblem } from "@/lib/api/client";
import { lookup } from "@/lib/lookup";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { FormFoot } from "../FormFoot";
import { useOpenRows } from "../useOpenRows";

import { INSTRUCTIONS, OPENING_LABELS, isInstruction } from "./describe";

const STATUS_LABELS: Record<StyleEntry["status"], string> = {
  approved: "Checked",
  needs_review: "Not checked",
  retired: "Removed",
};

/** A list longer than this gets a box to find a word in it. */
const SEARCH_FROM = 20;

/** The toast after a write that leaves the row, or its form, looking different. */
const CHANGE_DONE: Record<Exclude<EntryAction, "retire">, string> = {
  approve: "Kept",
  edit: "Saved",
  add: "Added",
};

const STATUS_TONES: Record<StyleEntry["status"], NoticeTone> = {
  approved: "ok",
  needs_review: "neutral",
  retired: "neutral",
};

/** "Caller: ..." / "Agent: ..." lines, as an example is edited, to and from turns. */
export function turnsToText(turns: StyleValue["turns"]): string {
  return (turns ?? [])
    .map((turn) => `${turn.speaker === "agent" ? "Agent" : "Caller"}: ${turn.text}`)
    .join("\n");
}

export function textToTurns(text: string): NonNullable<StyleValue["turns"]> {
  return text
    .split("\n")
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => {
      const match = /^(caller|agent)\s*:\s*(.*)$/i.exec(line);
      if (!match) return { speaker: "caller" as const, text: line };
      const speaker = match[1].toLowerCase() === "agent" ? ("agent" as const) : ("caller" as const);
      return { speaker, text: match[2].trim() };
    });
}

interface Draft {
  key: string;
  text: string;
  use: string;
  formal: string;
  spoken: string;
  inPrompt: boolean;
  inSpeech: boolean;
  thinking: boolean;
}

function draftOf(entry: StyleEntry | null): Draft {
  const value = entry?.value ?? null;
  return {
    key: entry?.key ?? "",
    text: entry?.kind === "example" ? turnsToText(value?.turns) : (value?.text ?? ""),
    use: value?.use ?? "",
    formal: value?.formal ?? "",
    spoken: value?.spoken ?? "",
    inPrompt: Boolean(value?.in_prompt),
    inSpeech: Boolean(value?.in_speech),
    thinking: Boolean(value?.thinking),
  };
}

function valueOf(kind: EntryKind, draft: Draft): StyleValue {
  if (kind === "swap") {
    return { formal: draft.formal.trim(), spoken: draft.spoken.trim(), in_prompt: draft.inPrompt, in_speech: draft.inSpeech };
  }
  if (kind === "example") return { turns: textToTurns(draft.text) };
  if (kind === "filler") return { text: draft.text.trim(), use: draft.use.trim(), thinking: draft.thinking };
  return { text: draft.text.trim() };
}

/** The first draft of a form, and whether anything in it was changed since. */
function useDraft(entry: StyleEntry | null) {
  const [from] = useState<Draft>(() => draftOf(entry));
  const [draft, setDraft] = useState(from);
  const set = (patch: Partial<Draft>) => setDraft((current) => ({ ...current, ...patch }));
  return { draft, set, dirty: JSON.stringify(draft) !== JSON.stringify(from) };
}

interface Attempt {
  status: FeedbackStatus;
  /** Why it did not go through, or null. */
  error: unknown;
}

/**
 * The entry form, for an edit (`entry` set) or an addition (`entry` null). The fields are
 * the kind's own; a swap's formal word is its key, so it is fixed once the swap exists.
 */
function EntryForm({
  kind,
  entry,
  language,
  busy,
  save,
  onSave,
  onCancel,
}: {
  kind: EntryKind;
  entry: StyleEntry | null;
  language: string;
  busy: boolean;
  /** This form's own save. */
  save: Attempt;
  /** `seen` is the entry's revision the words were written against. */
  onSave: (key: string | null, value: StyleValue, seen: number | null) => void;
  onCancel: () => void;
}) {
  const { draft, set, dirty } = useDraft(entry);
  const current = entry?.revision ?? null;
  const [seen, setSeen] = useState(current);
  // Told that somebody else changed it, and shown their words above: the next Save answers those.
  const overtaken = save.error instanceof ApiProblem && save.error.status === 409;
  useEffect(() => {
    if (overtaken) setSeen(current);
  }, [overtaken, current]);
  useUnsavedGuard(dirty && save.status !== "success");
  const form = useFormValidation();
  const adding = entry === null;
  return (
    <form
      className="space-y-3 rounded-card bg-surface-muted/60 px-4 py-4"
      noValidate
      onSubmit={form.onSubmit(() =>
        onSave(adding && kind === "example" ? draft.key.trim() : (entry?.key ?? null), valueOf(kind, draft), seen),
      )}
    >
      {kind === "swap" ? (
        <>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Formal word" error={form.message("formal")} className="flex flex-col sm:justify-end">
              {(control) => (
                <input
                  {...control}
                  {...form.track("formal", "Write the formal word.")}
                  required
                  lang={language}
                  maxLength={120}
                  value={draft.formal}
                  readOnly={!adding}
                  onChange={(e) => set({ formal: e.target.value })}
                  className={FIELD}
                />
              )}
            </Field>
            <Field
              label="What people say"
              hint="An instruction in brackets, like (leave it out), is fine."
              error={form.message("spoken")}
              className="flex flex-col sm:justify-end"
            >
              {(control) => (
                <input
                  {...control}
                  {...form.track("spoken", "Write what people say instead.")}
                  required
                  lang={language}
                  maxLength={120}
                  value={draft.spoken}
                  onChange={(e) => set({ spoken: e.target.value })}
                  className={FIELD}
                />
              )}
            </Field>
          </div>
          <Tick checked={draft.inPrompt} onChange={(inPrompt) => set({ inPrompt })}>
            Put this one in every agent&apos;s instructions
          </Tick>
          <Tick
            checked={draft.inSpeech}
            onChange={(inSpeech) => set({ inSpeech })}
            hint="Only for a word that fits any sentence unchanged."
          >
            Swap it as the agent speaks
          </Tick>
        </>
      ) : (
        <>
          {adding && kind === "example" ? (
            <Field label="Business type" hint="Like retail or local_services." error={form.message("key")}>
              {(control) => (
                <input
                  {...control}
                  {...form.track("key", "Write the type of business.")}
                  required
                  maxLength={48}
                  autoCapitalize="none"
                  value={draft.key}
                  // The server takes small letters, digits, _ and - only.
                  onChange={(e) => set({ key: e.target.value.toLowerCase().replace(/[^a-z0-9_-]+/g, "_") })}
                  className={FIELD}
                />
              )}
            </Field>
          ) : null}
          <Field
            label={kind === "example" ? "Lines, one per row: Caller: … or Agent: …" : "Text"}
            error={form.message("text")}
          >
            {(control) => (
              <textarea
                {...control}
                {...form.track("text", kind === "example" ? "Write at least one line." : "Write the text.")}
                required
                lang={INSTRUCTIONS.has(kind) ? undefined : language}
                rows={kind === "example" ? 6 : 2}
                maxLength={kind === "example" ? 3000 : 600}
                value={draft.text}
                onChange={(e) => set({ text: e.target.value })}
                className={FIELD}
              />
            )}
          </Field>
          {kind === "filler" ? (
            <>
              <Field label="When it is used (English)">
                {(control) => (
                  <input
                    {...control}
                    maxLength={300}
                    value={draft.use}
                    onChange={(e) => set({ use: e.target.value })}
                    className={FIELD}
                  />
                )}
              </Field>
              <Tick checked={draft.thinking} onChange={(thinking) => set({ thinking })}>
                Say this while a reply is slow
              </Tick>
            </>
          ) : null}
        </>
      )}
      <FormFoot
        problem={save.error != null && <WriteFailure error={save.error} actionLabel={adding ? "Add" : "Save"} />}
        onCancel={onCancel}
      >
        <ActionButton
          type="submit"
          status={save.status}
          disabled={busy && save.status !== "pending"}
          pendingLabel={adding ? "Adding…" : "Saving…"}
        >
          {adding ? "Add" : "Save"}
        </ActionButton>
      </FormFoot>
    </form>
  );
}

function Tick({
  checked,
  onChange,
  hint,
  children,
}: {
  checked: boolean;
  onChange: (checked: boolean) => void;
  hint?: string;
  children: ReactNode;
}) {
  return (
    <label className="flex items-start gap-2 text-body text-ink touch:min-h-11 touch:py-2.5">
      <input
        type="checkbox"
        className="mt-1 shrink-0"
        checked={checked}
        onChange={(e) => onChange(e.target.checked)}
      />
      <span>
        {children}
        {hint ? <span className={FIELD_HINT}>{hint}</span> : null}
      </span>
    </label>
  );
}

/**
 * An entry's words. Only the words themselves carry their language: it picks the font and the
 * voice a screen reader reads them in, and both are wrong for the English around them.
 */
function EntryWords({ entry, language }: { entry: StyleEntry; language: string }) {
  const value = entry.value ?? entry.published_value;
  if (!value) return null;
  const note = (words: string) => <span className="text-meta text-ink-muted"> · {words}</span>;
  const label = (words: string) => <span className="mb-1 block text-meta text-ink-muted">{words}</span>;
  switch (entry.kind) {
    case "swap":
      return (
        <>
          {isInstruction(value.spoken) ? (
            <>
              <span lang={language}>{value.formal}</span> → {value.spoken}
            </>
          ) : (
            <span lang={language}>{entrySummary("swap", value)}</span>
          )}
          {value.in_prompt ? note("in every agent's instructions") : null}
          {value.in_speech ? note("swapped as they speak") : null}
        </>
      );
    case "filler":
      return (
        <>
          <span lang={language}>{value.text}</span>
          {value.use ? <span className="text-meta text-ink-muted"> ({value.use})</span> : null}
          {value.thinking ? note("said while a reply is slow") : null}
        </>
      );
    case "example":
      return (
        <>
          {label(entry.key === "_default" ? "Any business" : entry.key.replace(/_/g, " "))}
          {(value.turns ?? []).map((turn, at) => (
            <span key={at} className="block">
              {turn.speaker === "agent" ? "Agent" : "Caller"}: <span lang={language}>{turn.text}</span>
            </span>
          ))}
        </>
      );
    case "opening":
      return (
        <>
          {label(lookup(OPENING_LABELS, entry.key) ?? entry.key)}
          <span lang={language}>{value.text}</span>
        </>
      );
    default:
      return <>{value.text}</>;
  }
}

/** What a row can be asked to do, besides opening its form. */
type RowAction = "approve" | "retire" | "back";
const ROW_ACTIONS: Record<RowAction, string> = { approve: "Keep", retire: "Remove", back: "Bring back" };

function EntryRow({
  entry,
  language,
  busy,
  added,
  attempt,
  editing,
  editButton,
  onEdit,
  onAction,
  onSave,
  onCancel,
}: {
  entry: StyleEntry;
  language: string;
  busy: boolean;
  /** It was added in this visit, so it is named among the older ones. */
  added: boolean;
  /** How one of this row's writes stands, `idle` unless it was the last one sent. */
  attempt: (action: RowAction | "edit") => Attempt;
  editing: boolean;
  editButton: Ref<HTMLButtonElement>;
  onEdit: () => void;
  onAction: (action: RowAction) => void;
  onSave: (key: string | null, value: StyleValue, seen: number | null) => void;
  onCancel: () => void;
}) {
  const summary = entrySummary(entry.kind, entry.value ?? entry.published_value);
  const actions: RowAction[] =
    entry.status === "retired"
      ? ["back"]
      : [
          ...(entry.status === "needs_review" ? (["approve"] as const) : []),
          ...(entry.kind !== "register" ? (["retire"] as const) : []),
        ];
  const refused = actions.find((action) => attempt(action).error != null);
  const button = (action: RowAction) => (
    <ActionButton
      key={action}
      variant="secondary-sm"
      status={attempt(action).status}
      disabled={busy && attempt(action).status !== "pending"}
      onClick={() => onAction(action)}
      aria-label={`${ROW_ACTIONS[action]}: ${summary.slice(0, 60)}`}
    >
      {ROW_ACTIONS[action]}
    </ActionButton>
  );
  return (
    <li className="space-y-3 py-3 first:pt-0 last:pb-0">
      <div
        className={clsx(
          "flex flex-wrap gap-x-4 gap-y-2",
          entry.kind === "example" ? "items-start" : "items-center",
        )}
      >
        <p className="min-w-0 basis-full text-transcript text-ink [overflow-wrap:anywhere] sm:flex-1 sm:basis-0">
          <EntryWords entry={entry} language={language} />
        </p>
        <div className="flex max-w-full flex-1 flex-wrap items-center gap-x-3 gap-y-2 sm:flex-none">
          {entry.unpublished || added ? (
            <span className="text-meta text-ink-muted">
              {added ? "Just added, not published yet" : "Not published yet"}
            </span>
          ) : null}
          <StatusPill tone={lookup(STATUS_TONES, entry.status) ?? "neutral"}>
            {lookup(STATUS_LABELS, entry.status) ?? entry.status}
          </StatusPill>
          {!editing ? (
            <div className="ml-auto flex gap-2">
              {actions.includes("approve") ? button("approve") : null}
              {entry.status !== "retired" ? (
                <ActionButton
                  ref={editButton}
                  variant="secondary-sm"
                  disabled={busy}
                  onClick={onEdit}
                  aria-label={`Edit: ${summary.slice(0, 60)}`}
                >
                  Edit
                </ActionButton>
              ) : null}
              {actions.filter((action) => action !== "approve").map(button)}
            </div>
          ) : null}
        </div>
      </div>
      {refused && !editing ? (
        <WriteFailure error={attempt(refused).error} actionLabel={ROW_ACTIONS[refused]} />
      ) : null}
      {editing ? (
        <EntryForm
          kind={entry.kind}
          entry={entry}
          language={language}
          busy={busy}
          save={attempt("edit")}
          onSave={onSave}
          onCancel={onCancel}
        />
      ) : null}
    </li>
  );
}

const rowId = (entry: Pick<StyleEntry, "kind" | "key">) => `${entry.kind}:${entry.key}`;
const addId = (kind: EntryKind) => `add ${kind}`;
const IDLE: Attempt = { status: "idle", error: null };

/**
 * One language's entries of the kinds named, for correcting any of them without going through
 * the review: keep, edit, remove or add. A change waits in the working copy, like a decision in
 * the review, until the language is published.
 */
export function StyleEntries({ view, kinds }: { view: LanguageStyle; kinds: readonly EntryKind[] }) {
  // Removing has its own mutation, so only its message offers Undo.
  const wordsOf = ({ kind, key, value }: { kind: EntryKind; key?: string | null; value?: StyleValue | null }) => {
    const entry = view.entries.find((one) => one.kind === kind && one.key === key);
    return entrySummary(kind, value ?? entry?.value ?? entry?.published_value);
  };
  const change = useChangeEntry(view.language);
  const remove = useChangeEntry(view.language);
  const back = useBringBack(view.language);
  // A toast for every outcome: a kept or removed entry loses the button that was pressed, and a
  // saved form closes, so the button cannot carry the result.
  const changed = useActionFeedback(change, {
    errorDisplay: "inline",
    successToast: (_data, vars) => (vars.action === "retire" ? null : `${CHANGE_DONE[vars.action]}: ${wordsOf(vars)}`),
  });
  const brought = useActionFeedback(back, { errorDisplay: "inline", successToast: (_data, vars) => `Back in the list: ${wordsOf(vars)}` });
  const removed = useActionFeedback(remove, {
    errorDisplay: "inline",
    successToast: (_data, vars) => `Removed: ${wordsOf(vars)}`,
    undo: (_data, vars) => back.mutate({ kind: vars.kind, key: vars.key ?? "" }),
  });
  const open = useOpenRows();
  const [search, setSearch] = useState("");
  const [show, setShow] = useState<"review" | "all">("all");
  const [added, setAdded] = useState<string | null>(null);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());
  // The row whose form just closed: focus goes to its Edit button once it is drawn.
  const landOn = useRef<string | null>(null);
  useEffect(() => {
    const button = landOn.current === null ? null : editButtons.current.get(landOn.current);
    if (!button) return;
    landOn.current = null;
    button.focus();
  });
  const mine = view.entries.filter((entry) => kinds.includes(entry.kind));
  const waiting = mine.filter((entry) => entry.status === "needs_review").length;
  const needle = search.trim().toLowerCase();
  const busy = change.isPending || remove.isPending || back.isPending;
  const alone = kinds.length === 1;

  const attempt = (kind: EntryKind, action: RowAction | "edit" | "add", key: string | null): Attempt => {
    const [sent, feedback] =
      action === "back" ? [back, brought] : action === "retire" ? [remove, removed] : [change, changed];
    const vars = sent.variables;
    const mineNow =
      vars !== undefined &&
      vars.kind === kind &&
      (!("action" in vars) || vars.action === action) &&
      // An addition's key is what was typed.
      (action === "add" || vars.key === key);
    return mineNow ? { status: feedback.status, error: sent.error } : IDLE;
  };
  const save = (
    kind: EntryKind,
    action: "edit" | "add",
    key: string | null,
    value: StyleValue,
    revision: number | null,
  ) =>
    change.mutate(
      { kind, action, key, value, revision },
      {
        onSuccess: (now) => {
          if (action === "edit") {
            open.close(`${kind}:${key}`);
            landOn.current = `${kind}:${key}`;
            return;
          }
          open.close(addId(kind));
          const known = new Set(mine.map(rowId));
          const fresh = now.entries.find((entry) => entry.kind === kind && !known.has(rowId(entry)));
          if (!fresh) return;
          setShow("all");
          setSearch("");
          setAdded(rowId(fresh));
          landOn.current = rowId(fresh);
        },
      },
    );
  const act = (entry: StyleEntry, action: RowAction) => {
    const at = { kind: entry.kind, key: entry.key };
    if (action === "back") back.mutate(at);
    else if (action === "retire") remove.mutate({ ...at, action, value: null, revision: entry.revision });
    else change.mutate({ ...at, action, value: null, revision: entry.revision });
  };
  const shown = (entry: StyleEntry) =>
    // An entry being written stays, whatever is looked for next.
    open.has(rowId(entry)) ||
    ((show === "all" || entry.status === "needs_review") &&
      (!needle ||
        entrySummary(entry.kind, entry.value ?? entry.published_value).toLowerCase().includes(needle)));
  const addButton = (kind: EntryKind, className?: string) =>
    ADDABLE_KINDS.has(kind) && !open.has(addId(kind)) ? (
      <ActionButton
        variant="secondary-sm"
        disabled={busy}
        onClick={() => open.open(addId(kind))}
        className={className}
        aria-label={`Add: ${lookup(KIND_LABELS, kind)?.title ?? kind}`}
      >
        Add
      </ActionButton>
    ) : undefined;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center gap-3">
        <SegmentedControl
          label="Show"
          value={show}
          onValueChange={(value) => setShow(value === "review" ? "review" : "all")}
          options={[
            { value: "all", label: "All" },
            { value: "review", label: `Not checked (${waiting})` },
          ]}
        />
        {mine.length > SEARCH_FROM ? (
          <SearchField
            label="Find a word"
            hideLabel
            placeholder="Find a word"
            value={search}
            onValueChange={setSearch}
            className="max-sm:order-1 max-sm:flex-1 max-sm:basis-40 sm:w-64"
          />
        ) : null}
        {/* The fold's own title already names a kind shown alone, so its Add stands here. */}
        {alone ? addButton(kinds[0], "ml-auto max-sm:order-2") : null}
      </div>
      {mine.length > 0 && !kinds.some((kind) => open.has(addId(kind))) && !mine.some(shown) ? (
        <p className="text-body text-ink-muted">{needle ? "Nothing matches." : "Everything here is checked."}</p>
      ) : null}
      {kinds.map((kind) => {
        const entries = mine.filter((entry) => entry.kind === kind && shown(entry));
        const adding = open.has(addId(kind));
        if (entries.length === 0 && !adding && !(ADDABLE_KINDS.has(kind) && !alone && show === "all" && !needle)) {
          return null;
        }
        const label = lookup(KIND_LABELS, kind);
        const body = (
          <div className="space-y-3">
            {adding ? (
              <EntryForm
                kind={kind}
                entry={null}
                language={view.language}
                busy={busy}
                save={attempt(kind, "add", null)}
                onSave={(key, value) => save(kind, "add", key, value, null)}
                onCancel={() => open.close(addId(kind))}
              />
            ) : null}
            {entries.length > 0 ? (
              <ul className="divide-y divide-line">
                {entries.map((entry) => {
                  const id = rowId(entry);
                  return (
                    <EntryRow
                      key={id}
                      entry={entry}
                      language={view.language}
                      busy={busy}
                      added={added === id}
                      attempt={(action) => attempt(entry.kind, action, entry.key)}
                      editing={open.has(id)}
                      editButton={(button) => {
                        if (button) editButtons.current.set(id, button);
                        else editButtons.current.delete(id);
                      }}
                      onEdit={() => open.open(id)}
                      onAction={(action) => act(entry, action)}
                      onSave={(key, value, seen) => save(entry.kind, "edit", key, value, seen)}
                      onCancel={() => {
                        open.close(id);
                        landOn.current = id;
                      }}
                    />
                  );
                })}
              </ul>
            ) : null}
          </div>
        );
        return alone ? (
          <div key={kind}>{body}</div>
        ) : (
          <Section key={kind} headingLevel={3} title={label?.title ?? kind} description={label?.hint} action={addButton(kind)}>
            {body}
          </Section>
        );
      })}
    </div>
  );
}
