"use client";

/**
 * The one move between the files and notes and the script (D-992): Pip writes the script
 * from what the job is for and the picked files and notes, and the owner reviews it below.
 */

import type { ReactNode } from "react";

import { ActionButton } from "@/components/arc/feedback";

/** The button that asks Pip for a whole script (redesign plan §6: not "Generate"). */
export const GENERATE_LABEL = "Let Pip write it";

export function PipGenerateBand({
  onGenerate,
  busy,
  disabled,
  reason,
  refusal,
  label = GENERATE_LABEL,
  inline = false,
  again = false,
  plain = false,
  heading = "Let Pip, our AI agent, write the script",
  from = "Pip writes it from what it is for and its files and notes.",
  beside,
}: {
  /** Shown before the button, such as the language Pip writes in. */
  beside?: ReactNode;
  /** The band's heading: what Pip will write. */
  heading?: string;
  /** What Pip writes it from, shown while nothing holds Generate back. */
  from?: string;
  /** Inside the Script section: a plain row, not a card of its own. */
  inline?: boolean;
  /** With `inline`: a rule under it in place of a box, and `refusal` said in words. */
  plain?: boolean;
  /** A script is already there, so asking Pip is no longer the section's main act. */
  again?: boolean;
  /** The button's word: Generate, or Try again after a failed draft. */
  label?: string;
  onGenerate: () => void;
  busy: boolean;
  disabled: boolean;
  /** Why Generate waits on this campaign (no main task yet, a draft to review first). */
  reason?: string;
  /** Why this person may not press it; where the page's RestrictionNote already says it, only the control carries it. */
  refusal?: string;
}) {
  return (
    <section
      aria-labelledby="pip-generate"
      className={
        inline
          ? `flex flex-col gap-3 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between ${plain ? "border-b border-line pb-4" : "rounded-card border border-line p-3 sm:p-4"}`
          : "flex flex-col gap-3 border-y border-line py-5 sm:flex-row sm:flex-wrap sm:items-center sm:justify-between"
      }
    >
      {/* The heading keeps a readable width; the choices beside Generate wrap under it first. */}
      <div className="min-w-0 sm:min-w-[14rem] sm:flex-1">
        {inline ? (
          <h3 id="pip-generate" className="text-body font-semibold text-ink">
            {heading}
          </h3>
        ) : (
          <h2 id="pip-generate" className="text-heading text-ink">
            {heading}
          </h2>
        )}
        <p className="mt-0.5 text-meta text-ink-muted">
          {reason ?? (plain ? refusal : undefined) ?? from}
        </p>
      </div>
      {/* Side by side on a phone the two boxes cut their own words ("Pip decide"). */}
      <div className={`shrink-0 items-end gap-3 sm:flex sm:flex-wrap ${beside ? "grid min-[28rem]:grid-cols-2 [&>*]:min-w-0 max-sm:[&>button]:col-span-full" : "flex flex-wrap"}`}>
      {beside}
      <ActionButton
        variant={again ? "secondary" : "primary"}
        className="shrink-0"
        status={busy ? "pending" : "idle"}
        pendingLabel="Writing…"
        disabled={disabled}
        title={reason ?? refusal}
        onClick={onGenerate}
      >
        {label}
      </ActionButton>
      </div>
    </section>
  );
}
