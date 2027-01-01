"use client";

/**
 * ONE editable capture variable — the row the extraction editor repeats.
 *
 * Its own module for UX-DOCTRINE §6's reason: `extraction.tsx` held the list, the form,
 * the row and the archived read-only view, and the row is half of it. Nothing here reads
 * the network or the session — it is given a draft row and hands back a patch, which is
 * what makes it the piece a reviewer can hold in their head.
 */

import { useState } from "react";

import { AlignLeft, CalendarDays, ChevronDown, ChevronUp, Hash, ListChecks, MessageCircleQuestion, Pencil, Phone, ToggleLeft, Trash2, type LucideIcon } from "lucide-react";

import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  SECONDARY_BUTTON_SM,

  ToggleSwitch,
} from "@/components/ui";
import { TEXT_ACTION } from "@/components/console/section";
import type { FormValidation } from "@/components/formValidation";
import { hasKey } from "@/lib/lookup";

import { FIELD_TYPE_COPY, parseEnumValues, type DraftRow, type FieldType } from "./extractionDraft";
import type { VerticalExamples } from "@/lib/verticalExamples";
import { plainWords } from "@/lib/plainWords";

/** What an answer to it is, after its name: "Preferred day one of 7 answers". */
const ANSWER_WORDS: Record<Exclude<FieldType, "enum">, string> = {
  text: "in their words",
  number: "a number",
  bool: "yes or no",
  date: "a date",
};
function answerWords(row: DraftRow): string {
  if (row.type === "enum") {
    const answers = parseEnumValues(row.enumText).length;
    return answers === 1 ? "one answer" : `one of ${answers} answers`;
  }
  return hasKey(ANSWER_WORDS, row.type) ? ANSWER_WORDS[row.type] : plainWords(row.type);
}

/**
 * One editable variable, as a stacked card so it works on a phone with no sideways scroll.
 *
 * Every control is wrapped in its own `<label>` (implicit association) rather than carrying
 * an `id` — two editors of two agents on one screen would collide on any id scheme, and the
 * wrapping label is what keeps the axe sweep (`tests/a11y.test.tsx`) green without one.
 */
/** In the order the Outcomes section colours the same questions. */
const CARD_TURNS = ["evening", "sunrise", "sea", "rose", "festival", "garden"] as const;
const TYPE_ICONS: Record<string, LucideIcon> = { enum: ListChecks, number: Hash, date: CalendarDays, boolean: ToggleLeft, phone: Phone };
function TypeIcon({ type }: { type: string }) {
  const Icon = TYPE_ICONS[type] ?? AlignLeft;
  return <Icon className="size-4.5" />;
}

export function FieldEditorRow({
  row,
  index,
  total,
  disabled,
  onChange,
  onDelete,
  onMoveUp,
  onMoveDown,
  eg,
  validation,
  noun = "detail",
}: {
  row: DraftRow;
  index: number;
  total: number;
  disabled: boolean;
  /**
   * This tenant's example text. A PROP, not a hook, because this file's own docstring is
   * the reason: it "does not touch the network or the session — it is given a draft row
   * and hands back a patch". Reaching for `/v1/me` here to fill one placeholder would
   * trade that away, and the parent already holds the answer.
   */
  eg: VerticalExamples;
  onChange: (patch: Partial<DraftRow>) => void;
  onDelete: () => void;
  onMoveUp: () => void;
  onMoveDown: () => void;
  /**
   * The LIST's validation, so a nameless variable is answered at the row it is in rather
   * than by one sentence under the whole editor.
   *
   * Ids are still not invented here — the hook mints them from a `useId` held by the
   * panel, so two editors for two agents on one screen get two id spaces, which is the
   * collision this file's docstring refuses to risk. The key is the row's `uid` and not
   * its index, for the same reason the copilot registration uses `uid`: the list can be
   * reordered while it is open.
   */
  validation: FormValidation;
  /** What one row is called on this screen. */
  noun?: string;
}) {
  const named = row.label.trim() || `this ${noun}`;
  // A saved variable is a one-line row until somebody edits it; a new one opens ready to
  // fill. Five fully-open editors were most of this screen's length.
  const [open, setOpen] = useState(row.isNew);
  if (!open) {
    return (
      <li data-place={CARD_TURNS[index % CARD_TURNS.length]} className="flex min-w-0 flex-col rounded-[1.125rem] bg-(--place-tint) p-4 sm:p-4.5">
        <div className="flex items-center gap-2.5">
          <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-surface text-(--place)">
            <TypeIcon type={row.type} />
          </span>
          <b className="min-w-0 flex-1 text-body font-semibold text-(--place) [overflow-wrap:anywhere]">{named}</b>
          <button type="button" onClick={() => setOpen(true)} aria-label={`Change ${named}`} className="press -my-1.5 -mr-1.5 grid size-9 shrink-0 place-items-center rounded-full text-(--place) hover:bg-ink/[0.06] touch:size-11">
            <Pencil aria-hidden className="size-4" />
          </button>
        </div>
        {row.type === "enum" ? (
          <ul aria-label={`Answers for ${named}`} className="mt-3 flex flex-wrap gap-1.5">
            {parseEnumValues(row.enumText).map((answer) => (
              <li key={answer} className="rounded-full bg-surface px-3 py-1 text-meta text-ink">
                {answer}
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-3 text-body text-ink">{answerWords(row).replace(/^./, (c) => c.toUpperCase())}</p>
        )}
        {row.required ? (
          <p className="mt-auto flex items-center gap-1.5 pt-3 text-meta font-semibold text-(--place)">
            <MessageCircleQuestion aria-hidden className="size-3.5" />
            Always asks
          </p>
        ) : null}
      </li>
    );
  }

  return (
    <li className="col-span-full rounded-[1.125rem] bg-surface p-4">
      <div className="flex min-h-8 items-center justify-between gap-3">
        <h4 className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere]">
          {row.isNew ? `New ${noun}` : named}
        </h4>
        {!row.isNew && (
          <button type="button" onClick={() => setOpen(false)} aria-label={`Close ${named}`} className={`${TEXT_ACTION} mx-0 -mr-2 shrink-0`}>
            Close
          </button>
        )}
      </div>

      <div className="settings-enter mt-2 rounded-card bg-app p-4">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <div>
            <label className="block">
              <span className={FIELD_LABEL}>Name</span>
              <input
                {...validation.field(`label-${row.uid}`, `Give this ${noun} a name.`)}
                required
                maxLength={80}
                value={row.label}
                disabled={disabled}
                onChange={(event) => onChange({ label: event.target.value })}
                placeholder={eg.extractionLabel}
                className={FIELD}
              />
            </label>
            {validation.error(`label-${row.uid}`)}
          </div>
          <label className="block">
            <span className={FIELD_LABEL}>Type</span>
            <select
              value={row.type}
              disabled={disabled}
              onChange={(event) => onChange({ type: event.target.value as FieldType })}
              className={FIELD}
            >
              {/* An unrecognised stored type (a value this build's union does not name) is
                  offered as itself, so opening the editor never silently retypes a column. */}
              {!hasKey(FIELD_TYPE_COPY, row.type) && <option value={row.type}>{plainWords(row.type)}</option>}
              {Object.entries(FIELD_TYPE_COPY).map(([value, label]) => (
                <option key={value} value={value}>
                  {label}
                </option>
              ))}
            </select>
          </label>
        </div>

        {row.type === "enum" && (
          <label className="mt-3 block">
            <span className={FIELD_LABEL}>Options</span>
            <textarea
              rows={3}
              value={row.enumText}
              disabled={disabled}
              onChange={(event) => onChange({ enumText: event.target.value })}
              placeholder={`One per line, or separated by commas\nFor example: ${eg.extractionOptions}`}
              className={`${FIELD} py-2`}
            />
            <span className={FIELD_HINT}>The agent must pick one of these for the column.</span>
          </label>
        )}

        <label className="mt-3 block">
          <span className={FIELD_LABEL}>Why you need it (optional)</span>
          <input
            maxLength={200}
            value={row.reason}
            disabled={disabled}
            onChange={(event) => onChange({ reason: event.target.value })}
            placeholder={eg.extractionReason}
            className={FIELD}
          />
        </label>

        <ToggleSwitch
          className="mt-3"
          label="The agent must ask this"
          checked={row.required}
          disabled={disabled}
          onChange={(next) => onChange({ required: next })}
        />

        <div className="mt-3 flex flex-wrap items-center gap-2">
          {/* One on its own has nowhere to move to. */}
          {total > 1 && (
            <>
              <button type="button" onClick={onMoveUp} disabled={disabled || index === 0} aria-label={`Move ${named} up`} className={SECONDARY_BUTTON_SM}>
                <ChevronUp aria-hidden className="h-4 w-4" />
              </button>
              <button
                type="button"
                onClick={onMoveDown}
                disabled={disabled || index === total - 1}
                aria-label={`Move ${named} down`}
                className={SECONDARY_BUTTON_SM}
              >
                <ChevronDown aria-hidden className="h-4 w-4" />
              </button>
            </>
          )}
          <button type="button" onClick={onDelete} disabled={disabled} aria-label={`Delete ${named}`} className={SECONDARY_BUTTON_SM}>
            <Trash2 aria-hidden className="h-4 w-4" />
            Delete
          </button>
        </div>
      </div>
    </li>
  );
}
