"use client";

import { ActionButton } from "@/components/arc/actionButton";
import { LineUnder } from "@/components/authn/nameplate";
import { KIND_QUESTION } from "@/components/authn/setupFrame";
import { FieldMessage, type FormValidation } from "@/components/formValidation";
import { PART, STAGE_FIELD } from "@/components/onboarding/stage";
import { FIELD } from "@/components/controls";
import { businessTypeOption, useBusinessTypes } from "@/lib/businessTypes";

/**
 * The open list, drawn as ours where the browser lets a page do that and there is a mouse: every kind
 * in view at once in two columns. It is still the browser's own `<select>`, so the keyboard, typing
 * to a name and a screen reader work as in any other, and a phone keeps its own full-size list.
 */
const OPEN_LIST = [
  "pointer-fine:supports-[appearance:base-select]:[appearance:base-select]!",
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:[appearance:base-select]",
  "pointer-fine:supports-[appearance:base-select]:flex",
  "pointer-fine:supports-[appearance:base-select]:items-center",
  "pointer-fine:supports-[appearance:base-select]:[&::picker-icon]:hidden",
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:[position-try-order:normal]",
  // Two columns of names need more than half the form's width, and the box is its right half.
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:w-[30rem]",
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:[position-area:block-end_span-inline-start]",
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:my-1",
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:columns-2",
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:gap-1",
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:rounded-xl",
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:border",
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:border-line",
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:bg-surface",
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:p-1.5",
  "pointer-fine:supports-[appearance:base-select]:[&::picker(select)]:shadow-(--elevation-3)",
].join(" ");
const OPTION = [
  "pointer-fine:supports-[appearance:base-select]:min-h-9",
  "pointer-fine:supports-[appearance:base-select]:rounded-md",
  "pointer-fine:supports-[appearance:base-select]:px-2.5",
  "pointer-fine:supports-[appearance:base-select]:text-body",
  "pointer-fine:supports-[appearance:base-select]:text-ink",
  "pointer-fine:supports-[appearance:base-select]:break-inside-avoid",
  "pointer-fine:supports-[appearance:base-select]:hover:bg-ink/[0.05]",
  "pointer-fine:supports-[appearance:base-select]:focus-visible:bg-ink/[0.05]",
  "pointer-fine:supports-[appearance:base-select]:focus-visible:-outline-offset-2",
  "pointer-fine:supports-[appearance:base-select]:checked:bg-brand-soft",
  "pointer-fine:supports-[appearance:base-select]:checked:font-semibold",
  "pointer-fine:supports-[appearance:base-select]:checked:text-brand-strong",
  "pointer-fine:supports-[appearance:base-select]:[&::checkmark]:hidden",
].join(" ");

/** The trade, which has no default: it shapes every agent, script and lead column, so the person says it. */
export function KindOfBusiness({
  id,
  value,
  onChange,
  valid,
  serverError,
}: {
  id: string;
  value: string;
  onChange: (kind: string) => void;
  valid: FormValidation;
  serverError: string | undefined;
}) {
  const types = useBusinessTypes();
  const chosen = value === "" ? undefined : businessTypeOption(types.data, value);
  // First: with no list there is nothing to choose, so asking for a choice is no help.
  const error =
    (types.isError ? "The list did not load." : undefined) ?? valid.message("vertical_template") ?? serverError;
  const noteId = `${id}-note`;
  const errorId = `${id}-error`;
  return (
    <div>
      <label htmlFor={id} className={`block ${PART}`}>
        {KIND_QUESTION.label}
      </label>
      <select
        id={id}
        aria-describedby={error ? errorId : noteId}
        aria-invalid={error ? true : undefined}
        {...valid.track("vertical_template", "Choose the kind of business you run.")}
        required
        value={value}
        onChange={(event) => onChange(event.target.value)}
        className={`${FIELD} mt-2 ${STAGE_FIELD} pr-10! ${OPEN_LIST} ${value === "" ? "text-ink-muted" : ""}`}
      >
        <option value="" disabled className="pointer-fine:supports-[appearance:base-select]:hidden">
          {types.data ? KIND_QUESTION.empty : types.isError ? "Not loaded" : "Loading the kinds of business…"}
        </option>
        {types.data?.choices.map((option) => (
          <option key={option.value} value={option.value} className={OPTION}>
            {option.label}
          </option>
        ))}
      </select>
      <LineUnder id={noteId} two>
        {error ? (
          <FieldMessage id={errorId}>{error}</FieldMessage>
        ) : chosen && chosen.value !== types.data?.custom ? (
          // The server's own words for what this kind keeps about every caller.
          <>For each person you will see: {chosen.hint}</>
        ) : (
          KIND_QUESTION.help
        )}
      </LineUnder>
      {types.isError ? (
        <ActionButton
          variant="text"
          status={types.isFetching ? "pending" : "idle"}
          pendingLabel="Loading…"
          onClick={() => void types.refetch()}
        >
          Try again
        </ActionButton>
      ) : null}
    </div>
  );
}
