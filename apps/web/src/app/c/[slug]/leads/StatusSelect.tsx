"use client";

import { Check, ChevronDown, LoaderCircle } from "lucide-react";

import { RESULT_CHIP, ResultChip } from "@/components/console/resultChip";
import type { LeadStatus } from "@/lib/api/leads";
import { stageLabel, type StageLabels } from "@/lib/goalStage";
import { stageResult } from "@/lib/resultTone";
import { say } from "@/lib/words/say";

/**
 * ONE spelling of the pipeline stages, shared by the table, the desk and the lead's own
 * page. Fixed enum (D-21): clients cannot add statuses, because analytics and the
 * hot-lead rules key off exactly these values.
 *
 * Lifted out of `leads/page.tsx` when the detail screen gained a stage control
 * (ux-audit client-daily-work LD1) — a third local copy of this list is where the drift
 * starts.
 */
export const STATUSES: LeadStatus[] = ["new", "contacted", "interested", "hot", "won", "lost"];

/**
 * The stage control. The caller supplies the accessible name (each row's names its own
 * lead) and the classes, because the table cell, the desk card and the detail header
 * dress it differently while the options must never differ.
 */
export function StatusSelect({
  value,
  label,
  disabled,
  onChange,
  className,
  labels,
}: {
  value: LeadStatus;
  label: string;
  disabled: boolean;
  onChange: (next: LeadStatus) => void;
  className: string;
  /** The business's own stage names (`useStageLabels`); the platform's without. */
  labels?: StageLabels;
}) {
  return (
    <select
      value={value}
      aria-label={label}
      disabled={disabled}
      onChange={(e) => onChange(e.target.value as LeadStatus)}
      className={className}
    >
      {STATUSES.map((s) => (
        <option key={s} value={s}>
          {stageLabel(s, labels)}
        </option>
      ))}
    </select>
  );
}

/**
 * The stage control drawn as the stage's own chip, so a column of them reads by colour and each is
 * still the native select: keyboard, screen reader and a phone's picker are unchanged. The marks
 * are `ResultChip`'s: hollow for a lead nobody has worked, a tick for one that is won.
 */
export function StageChipSelect({
  saving = false,
  inColumn = false,
  fit = false,
  ...props
}: Omit<Parameters<typeof StatusSelect>[0], "className"> & {
  /** The stage shown is on its way to the server. */
  saving?: boolean;
  /** One least width, so a column of them ends on one line whatever the stage. */
  inColumn?: boolean;
  /** As wide as the stage's own words, for a one-line row: a select is as wide as its longest choice, and on
   *  a phone as large as the 16px it must keep. The native select lies unseen over the chip. */
  fit?: boolean;
}) {
  const { family, mark } = stageResult(props.value);
  if (fit) {
    return (
      <span className="relative inline-flex min-w-0 max-w-full items-center rounded-[7px] has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand touch:min-h-11">
        <ResultChip family={family} mark={mark} className="min-w-0 max-w-full">
          <span aria-hidden className="min-w-0 truncate">
            {stageLabel(props.value, props.labels)}
          </span>
          {saving ? (
            <span role="status" className="flex shrink-0">
              <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" />
              <span className="sr-only">{say("Saving")}</span>
            </span>
          ) : props.disabled ? null : (
            <ChevronDown aria-hidden className="size-3.5 shrink-0" />
          )}
        </ResultChip>
        <StatusSelect
          {...props}
          className="absolute inset-0 h-full w-full cursor-pointer appearance-none opacity-0 disabled:cursor-not-allowed"
        />
      </span>
    );
  }
  return (
    <span className="relative inline-flex max-w-full items-center">
      {mark === "done" ? (
        <Check aria-hidden strokeWidth={2.5} className="pointer-events-none absolute left-2 size-3.5 text-success" />
      ) : null}
      <StatusSelect
        {...props}
        className={`chip max-w-full ${inColumn ? "min-w-36" : ""} cursor-pointer appearance-none text-ellipsis ${mark === "done" ? "pl-6.5!" : ""} pr-6! focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-not-allowed touch:min-h-11 [&>option]:bg-surface [&>option]:font-normal [&>option]:text-ink ${
          mark === "hollow"
            ? "bg-transparent text-ink-muted shadow-[inset_0_0_0_1px_var(--text-faint)]"
            : RESULT_CHIP[family]
        }`}
      />
      {saving ? (
        <span role="status" className="pointer-events-none absolute right-1.5 flex">
          <LoaderCircle aria-hidden className="size-3.5 motion-safe:animate-spin" />
          <span className="sr-only">{say("Saving")}</span>
        </span>
      ) : props.disabled ? null : (
        <ChevronDown
          aria-hidden
          className={`pointer-events-none absolute right-1.5 size-3.5 ${mark === "hollow" ? "text-ink-muted" : RESULT_CHIP[family].split(" ")[1]}`}
        />
      )}
    </span>
  );
}
