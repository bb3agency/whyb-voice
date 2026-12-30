"use client";

/**
 * RENAME IN PLACE: a heading-style text (an agent's name, a campaign's name, a lead's name
 * on its own page) that becomes a field when pressed. Enter or Save saves, Escape or
 * Cancel cancels, leaving the field saves. Adapted from uiarc's `inline-edit` (MIT, see
 * ./LICENSE), with the catalogue's changes: `maxLength` passes through, 44px touch actions,
 * every string a prop, no blur or drawn-tick motion, and the save's outcome comes from the
 * caller's `useActionFeedback(...).status`, so it follows the feedback standard rather than
 * owning a second error surface.
 *
 * While the save runs the field stays open and busy; on success it closes and shows a tick
 * for a moment; on failure it stays open with the person's text and the reason under it.
 * Nothing is sent when the text did not change.
 *
 * Not for a table cell whose text is also a link (the leads table keeps `InlineName`,
 * which puts the pencil beside a link).
 */

import { useEffect, useId, useRef, useState, type ElementType } from "react";
import { Check, Pencil } from "lucide-react";
import clsx from "clsx";

import { FieldMessage } from "@/components/formValidation";
import { isLost } from "@/lib/useArrivalFocus";

import { ActionButton, hasFailed, type FeedbackStatus } from "./feedback";

export type InlineEditProps = {
  value: string;
  /** Start the save; give the result back through `status`. */
  onSave: (next: string) => void;
  /** From `useActionFeedback(mutation, …).status`. Omit for a synchronous change. */
  status?: FeedbackStatus;
  /** What the text is: "Agent name". Used in the controls' accessible names. */
  label: string;
  as?: ElementType;
  /** Classes for the text in both modes (size and weight), e.g. "text-title". */
  textClassName?: string;
  maxLength?: number;
  /**
   * Let the text wrap instead of cutting it with an ellipsis. A page title is the record's
   * name: cut to "Site-visit reminders for pas…" on a phone, the owner cannot read it.
   */
  wrap?: boolean;
  placeholder?: string;
  /** Return a sentence to refuse the text, or null. */
  validate?: (next: string) => string | null;
  /** The failure sentence when `status` is "error". */
  errorMessage?: string;
  editLabel?: (label: string) => string;
  saveLabel?: string;
  cancelLabel?: string;
  savedLabel?: string;
  disabled?: boolean;
  /** The pencil shows under the pointer or the keyboard alone, where another way in is offered. */
  quiet?: boolean;
  /** Each new value opens the box ("Rename" in a menu). */
  begin?: number;
  className?: string;
};

export function InlineEdit({
  value,
  onSave,
  status: statusProp,
  label,
  as: Tag = "span",
  textClassName = "text-heading",
  maxLength = 120,
  wrap = false,
  placeholder,
  validate,
  errorMessage = "Could not save that. Your text is still here; try again.",
  editLabel = (what) => `Edit ${what}`,
  saveLabel = "Save",
  cancelLabel = "Cancel",
  savedLabel = "Saved",
  disabled = false,
  className,
  quiet = false,
  begin: asked = 0,
}: InlineEditProps) {
  const tracked = statusProp !== undefined;
  const status = statusProp ?? "idle";
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(value);
  const [problem, setProblem] = useState<string | null>(null);
  const [awaiting, setAwaiting] = useState(false);
  const [saved, setSaved] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  /** The person left for another control: neither the end of the edit nor a refusal takes them from it. */
  const wentOn = useRef(false);
  const display = useRef<HTMLButtonElement>(null);
  const messageId = useId();

  useEffect(() => {
    if (editing) input.current?.select();
  }, [editing]);

  // The caller's mutation decides when an edit is over: success closes, failure keeps it.
  // Only a status reached AFTER this save started counts — a "success" still showing from
  // the previous save must not close the next one.
  const statusAtSend = useRef<FeedbackStatus>("idle");
  const moved = useRef(false);
  useEffect(() => {
    if (!awaiting) return;
    if (status !== statusAtSend.current) moved.current = true;
    if (!moved.current) return;
    if (status === "success") {
      setAwaiting(false);
      setEditing(false);
      setSaved(true);
    } else if (hasFailed(status)) {
      setAwaiting(false);
      setProblem(errorMessage);
      if (!wentOn.current) input.current?.focus();
    }
  }, [status, awaiting, errorMessage]);

  useEffect(() => {
    if (!saved) return undefined;
    const timer = window.setTimeout(() => setSaved(false), 2000);
    return () => window.clearTimeout(timer);
  }, [saved]);

  // Focus goes back to the text when an edit ends, never on first render, and only from the edit
  // itself: a save can end seconds later, when the person is typing in another box.
  const wasEditing = useRef(false);
  useEffect(() => {
    if (wasEditing.current && !editing && !wentOn.current && isLost(document.activeElement)) {
      display.current?.focus({ preventScroll: true });
    }
    wasEditing.current = editing;
  }, [editing]);

  const begin = () => {
    if (disabled) return;
    setDraft(value);
    setProblem(null);
    setEditing(true);
  };
  const lastAsked = useRef(asked);
  useEffect(() => {
    if (asked === lastAsked.current) return undefined;
    lastAsked.current = asked;
    // A menu hands the keyboard back to its button as it closes; the box opens after that.
    const timer = window.setTimeout(begin);
    return () => window.clearTimeout(timer);
  });
  const cancel = () => {
    setDraft(value);
    setProblem(null);
    setEditing(false);
  };
  const commit = () => {
    const next = draft.trim();
    if (next === value.trim()) return cancel();
    const refusal = next === "" ? "Enter a name, or press Escape to keep the old one." : (validate?.(next) ?? null);
    if (refusal) {
      setProblem(refusal);
      if (!wentOn.current) input.current?.focus();
      return;
    }
    setProblem(null);
    onSave(next);
    // A caller with no `status` changed it synchronously: nothing to wait for.
    if (tracked) {
      statusAtSend.current = status;
      moved.current = false;
      setAwaiting(true);
    }
    else setEditing(false);
  };

  const busy = status === "pending" && awaiting;
  if (!editing) {
    // A save's tick takes the pencil's own place, so the name keeps its width and its lines.
    const mark = saved ? (
      <Check aria-hidden className="inline-block h-3.5 w-3.5 shrink-0 align-[-0.1em] text-brand-strong" />
    ) : (
      <Pencil
        aria-hidden
        className={clsx(
          "inline-block h-3.5 w-3.5 shrink-0 align-[-0.1em] text-ink-faint group-hover:opacity-100",
          quiet ? "opacity-0 group-focus-within:opacity-100" : "opacity-60",
        )}
      />
    );
    return (
      // The hover pad's optical offset sits on the wrapper, not as `-mx-1` on the button:
      // a negative margin on a shrinkable child inside a content-sized flex box shaves
      // those pixels off the box, and the name truncated with room to spare ("Anj…"). The
      // cap is the parent's width PLUS that offset for the same reason: `max-w-full` held
      // the wrapper 4px under its own margin box and cut the last letters of a short name.
      <Tag className={clsx("group -ml-1 inline-flex max-w-[calc(100%+0.25rem)] items-center gap-1.5", className)}>
        <button
          ref={display}
          type="button"
          onClick={begin}
          disabled={disabled}
          aria-label={`${editLabel(label)}: ${value || (placeholder ?? "")}`}
          className={clsx(
            "press inline-flex min-w-0 max-w-full items-center gap-1.5 rounded-md px-1 text-left text-ink hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-default disabled:hover:bg-transparent touch:min-h-11 touch:min-w-11",
            textClassName,
          )}
        >
          <span className={wrap ? "min-w-0 [overflow-wrap:anywhere]" : "min-w-0 truncate"}>
            {value || placeholder}
            {/* In the text's own line: a wrapped name fills its box, so a mark beside the box stands far
                from the words. A line can break before a picture whatever stands there, so its room is
                held as padding on a word joiner, which cannot leave the last word, and it lies in that.
                The joiner is drawn, not written, so the text is the name alone. */}
            {wrap && !disabled ? (
              // A quiet one holds no room for a mark that is not there: it shows past the name's end.
              <span className={clsx("relative before:content-['\\2060']", !quiet && "pr-5")}>
                <span className={clsx("absolute top-1/2 flex -translate-y-1/2", quiet ? "left-1.5" : "right-0")}>{mark}</span>
              </span>
            ) : null}
          </span>
          {wrap || disabled ? null : mark}
        </button>
        <span role="status" className="sr-only">
          {saved ? savedLabel : null}
        </span>
      </Tag>
    );
  }

  return (
    <div className={clsx("min-w-0", className)}>
      <form
        noValidate
        // The box's own edge and padding hang over the line, so opening it does not move the page.
        className="-my-[3px] flex items-center gap-1 max-sm:flex-wrap touch:my-0"
        onSubmit={(event) => {
          event.preventDefault();
          commit();
        }}
      >
        <input
          ref={input}
          aria-label={label}
          aria-invalid={problem ? true : undefined}
          aria-describedby={problem ? messageId : undefined}
          aria-busy={busy || undefined}
          readOnly={busy}
          value={draft}
          maxLength={maxLength}
          placeholder={placeholder}
          enterKeyHint="done"
          onChange={(event) => {
            setDraft(event.target.value);
            setProblem(null);
          }}
          onFocus={() => {
            wentOn.current = false;
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.preventDefault();
              event.stopPropagation();
              cancel();
            }
          }}
          onBlur={(event) => {
            // Moving to Save or Cancel is not leaving the edit.
            if (event.currentTarget.form?.contains(event.relatedTarget as Node | null)) return;
            wentOn.current = event.relatedTarget !== null;
            if (!busy) commit();
          }}
          className={clsx(
            "touch:min-h-11 min-w-0 flex-1 max-sm:basis-full rounded-md border bg-surface px-1.5 py-0.5 text-ink focus:border-brand focus:outline-none focus-visible:ring-2 focus-visible:ring-brand/25",
            problem ? "border-danger" : "border-line",
            textClassName,
          )}
        />
        <ActionButton
          type="submit"
          variant="text"
          status={busy ? "pending" : "idle"}
          // The button is as wide as its widest face. None is wider than "Save", so the field keeps
          // its width once a save has been tried.
          pendingLabel=""
          successLabel=""
          errorLabel=""
          className="mx-0! -my-1 shrink-0 touch:my-0"
        >
          {saveLabel}
        </ActionButton>
        <ActionButton
          variant="text"
          onClick={cancel}
          disabled={busy}
          className="mx-0! -my-1 shrink-0 text-ink-muted! hover:text-ink! touch:my-0"
        >
          {cancelLabel}
        </ActionButton>
      </form>
      {problem ? <FieldMessage id={messageId}>{problem}</FieldMessage> : null}
    </div>
  );
}
