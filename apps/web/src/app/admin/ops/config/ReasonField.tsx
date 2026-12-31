"use client";

import { useEffect, useRef, useState } from "react";
import { Check } from "lucide-react";

import { FIELD, FIELD_LABEL } from "@/components/ui";

/** The server's minimum for a reason (`ConfigSetIn.reason`). */
const REASON_MIN = 3;

/** The pill that opens a box for a reason of the operator's own. */
const OTHER = "Other";

/**
 * A one-tap reason as a quiet pill. Not `FilterChip`, whose `capitalize` would turn
 * "Correcting a mistake" into title case; the same shape and tones otherwise.
 */
const REASON_PILL =
  "press inline-flex items-center gap-1 rounded-full border px-3 py-1 text-meta touch:min-h-11 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2";
const REASON_PILL_ON = "border-ink/60 bg-ink/[0.06] font-semibold text-ink";
const REASON_PILL_OFF = "border-line text-ink-muted hover:bg-ink/[0.04] hover:text-ink";

/** What is still wrong with a reason, or null. */
export function reasonMissing(reason: string): string | null {
  return reason.trim().length >= REASON_MIN ? null : "Say why, in a few words.";
}

/** Why a setting is changed, which is the audit log: one tap, or words of the operator's own. */
export function ReasonField({
  presets,
  reason,
  onReason,
  invalid,
}: {
  presets: readonly string[];
  reason: string;
  onReason: (reason: string) => void;
  invalid: boolean;
}) {
  const [writesOwn, setWritesOwn] = useState(false);
  const own = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (writesOwn) own.current?.focus();
  }, [writesOwn]);
  return (
    <fieldset className="min-w-0 border-t border-line pt-5">
      <legend className="sr-only">Why are you changing it?</legend>
      <p aria-hidden className={FIELD_LABEL}>
        Why are you changing it?
      </p>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {[...presets, OTHER].map((preset) => {
          const on = preset === OTHER ? writesOwn : !writesOwn && reason === preset;
          return (
            <button
              key={preset}
              type="button"
              aria-pressed={on}
              onClick={() => {
                setWritesOwn(preset === OTHER);
                onReason(preset === OTHER ? "" : preset);
              }}
              className={`${REASON_PILL} ${on ? REASON_PILL_ON : REASON_PILL_OFF}`}
            >
              {on && <Check aria-hidden className="h-3 w-3" />}
              {preset}
            </button>
          );
        })}
      </div>
      {writesOwn && (
        <input
          aria-label="Why are you changing it?"
          ref={own}
          value={reason}
          onChange={(event) => onReason(event.target.value)}
          maxLength={500}
          placeholder="Write your own reason"
          aria-invalid={invalid || undefined}
          className={`${FIELD} mt-2`}
        />
      )}
    </fieldset>
  );
}
