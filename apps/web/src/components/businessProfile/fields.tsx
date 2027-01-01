"use client";

import { useEffect, useRef, useState, type ComponentProps, type ReactNode, type RefObject } from "react";
import { Plus, Trash2 } from "lucide-react";

import { TEXT_ACTION } from "@/components/console/section";
import { FieldMessage } from "@/components/formValidation";
import { FIELD, FIELD_HINT, FIELD_LABEL, SECONDARY_BUTTON_SM, formatPhone } from "@/components/ui";

/** After a refused save (`error`), to the first box its message stands under. An effect, not the
 *  save's own callback: that runs before the marks are drawn, and a slow phone may take longer than
 *  a frame to draw them. */
export function useToFirstWrong(form: RefObject<HTMLFormElement | null>, error: unknown): void {
  useEffect(() => {
    if (error) form.current?.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  }, [form, error]);
}

/**
 * One labelled control with its hint and its error WIRED to it (`aria-describedby`,
 * `aria-invalid`), so a screen reader announces the refusal while tabbing rather than
 * leaving the reader to find it.
 */
export function Field({
  id,
  label,
  hint,
  error,
  labelClassName = FIELD_LABEL,
  className = "",
  children,
}: {
  id: string;
  label: string;
  hint?: string;
  error?: string;
  labelClassName?: string;
  className?: string;
  children: (props: { id: string; "aria-describedby"?: string; "aria-invalid"?: true }) => ReactNode;
}) {
  const hintId = hint ? `${id}-hint` : undefined;
  const errorId = error ? `${id}-error` : undefined;
  const describedBy = [hintId, errorId].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`min-w-0 ${className}`}>
      <label htmlFor={id} className={labelClassName}>
        {label}
      </label>
      {children({
        id,
        "aria-describedby": describedBy,
        ...(error ? { "aria-invalid": true as const } : {}),
      })}
      {hint && (
        <span id={hintId} className={FIELD_HINT}>
          {hint}
        </span>
      )}
      {error && errorId && <FieldMessage id={errorId}>{error}</FieldMessage>}
    </div>
  );
}

/**
 * A one-line answer that grows instead of hiding its end: an address or a service's name is
 * longer than the box on a phone, and an `<input>` shows only the part that fits. It stays one
 * line of text (Enter submits the form and a pasted line break becomes a space), so what is
 * saved is what an `<input>` would have saved.
 */
export function LineField({
  value,
  onValue,
  ...props
}: Omit<ComponentProps<"textarea">, "value" | "onChange" | "rows" | "className"> & {
  value: string;
  onValue: (value: string) => void;
}) {
  return (
    <textarea
      {...props}
      value={value}
      // Read only by a browser without `field-sizing`.
      rows={Math.min(4, 1 + Math.floor(value.length / 40))}
      onChange={(event) => onValue(event.target.value.replace(/\s*\n\s*/g, " "))}
      onKeyDown={(event) => {
        if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.currentTarget.form?.requestSubmit();
      }}
      className={`${FIELD} block field-sizing-content resize-none touch:min-h-11 touch:py-2.5`}
    />
  );
}

/** A mobile number, spaced as it is everywhere else while nobody is typing in it. */
export function PhoneField({
  value,
  onValue,
  ...props
}: Omit<ComponentProps<"input">, "value" | "onChange" | "type" | "className"> & {
  value: string;
  onValue: (value: string) => void;
}) {
  const [typing, setTyping] = useState(false);
  return (
    <input
      {...props}
      type="tel"
      value={typing || value === "" ? value : formatPhone(value)}
      onFocus={() => setTyping(true)}
      onBlur={() => setTyping(false)}
      onChange={(event) => onValue(event.target.value)}
      className={`${FIELD} tabular-nums`}
    />
  );
}

/**
 * A list of rows of the same shape — branches, services, people — with Add and Remove.
 *
 * Rows are keyed by index, which is safe here: every value lives in the draft and is passed
 * down, so a row holds no state of its own for React to mis-associate after a removal.
 */
export function RowList<T>({
  noun,
  rows,
  blank,
  addLabel,
  empty,
  disabled,
  columns = 2,
  onChange,
  children,
}: {
  /** What one row is, for the Remove button's name: "branch", "service". */
  noun: string;
  rows: T[];
  blank: () => T;
  addLabel: string;
  /** What an empty list says. Never blank: "none yet" is an answer. */
  empty: string;
  disabled: boolean;
  columns?: 1 | 2 | 3;
  onChange: (rows: T[]) => void;
  children: (row: T, index: number, patch: (change: Partial<T>) => void) => ReactNode;
}) {
  const [removed, setRemoved] = useState<{ row: T; index: number } | null>(null);
  // Add is pressed to type in the row it gives, so its first box is where the person goes.
  const list = useRef<HTMLDivElement>(null);
  const [added, setAdded] = useState(0);
  useEffect(() => {
    if (added > 0) list.current?.lastElementChild?.querySelector<HTMLElement>("input, textarea")?.focus();
  }, [added]);
  const grid = columns === 3 ? "sm:grid-cols-3" : columns === 2 ? "sm:grid-cols-2" : "";
  return (
    <div className="space-y-3">
      {rows.length === 0 && <p className="text-body text-ink-muted">{empty}</p>}
      {rows.length > 0 && (
        <div ref={list} className="divide-y divide-line">
          {rows.map((row, index) => (
            <div key={index} role="group" aria-label={`${noun} ${index + 1}`} className="flex flex-col gap-1 py-4 first:pt-0 last:pb-0 sm:flex-row sm:gap-2">
              <div className={`grid min-w-0 flex-1 grid-cols-1 gap-3 ${grid}`}>
                {children(row, index, (change) =>
                  onChange(rows.map((current, i) => (i === index ? { ...current, ...change } : current))),
                )}
              </div>
              {/* Beside the first row of boxes, so below the line their labels stand on. */}
              <button
                type="button"
                aria-label={`Remove ${noun} ${index + 1}`}
                disabled={disabled}
                onClick={() => {
                  // An empty row is nothing to bring back.
                  setRemoved(JSON.stringify(row) === JSON.stringify(blank()) ? null : { row, index });
                  onChange(rows.filter((_, i) => i !== index));
                }}
                className="press inline-flex min-h-8 shrink-0 items-center justify-center gap-1.5 self-end rounded-md px-2 text-meta text-ink-muted enabled:hover:bg-ink/[0.05] enabled:hover:text-danger disabled:opacity-50 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:mt-[calc(var(--field-note-line)+0.25rem)] sm:self-start touch:min-h-11 touch:sm:w-11"
              >
                <Trash2 aria-hidden className="h-4 w-4" />
                <span className="sm:hidden">Remove</span>
              </button>
            </div>
          ))}
        </div>
      )}
      {removed ? (
        <p role="status" className="flex flex-wrap items-center gap-x-3 text-body text-ink-muted">
          {`Removed ${noun} ${removed.index + 1}.`}
          <button
            type="button"
            disabled={disabled}
            className={TEXT_ACTION}
            onClick={() => {
              onChange([...rows.slice(0, removed.index), removed.row, ...rows.slice(removed.index)]);
              setRemoved(null);
            }}
          >
            Undo
          </button>
        </p>
      ) : null}
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          setRemoved(null);
          onChange([...rows, blank()]);
          setAdded((count) => count + 1);
        }}
        className={SECONDARY_BUTTON_SM}
      >
        <Plus aria-hidden className="h-3.5 w-3.5" />
        {addLabel}
      </button>
    </div>
  );
}
