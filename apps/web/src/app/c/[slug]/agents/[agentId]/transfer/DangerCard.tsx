"use client";

import { Phone } from "lucide-react";
import { useId } from "react";

import { Panel } from "@/components/console/panel";
import { FIELD } from "@/components/ui";

import { CardHead } from "./parts";

/** The shortest number the save takes (`handoff_routes.HandoffUrgentIn.help_number`). */
export const HELP_MIN = 3;

/** The number a caller in danger is told first, and how that is said. */
export function DangerCard({
  help,
  usual,
  onChange,
}: {
  help: string;
  /** The platform's own number, which an empty box goes back to. */
  usual: string;
  onChange: (help: string) => void;
}) {
  const id = useId();
  const short = help.length > 0 && help.length < HELP_MIN;
  return (
    <Panel>
      <section aria-labelledby={id} className="space-y-3">
        <CardHead id={id} title="If the caller is in danger" />
        <div>
          <label htmlFor={`${id}-number`} className="mb-1.5 block text-meta leading-5 font-semibold text-ink">
            First, tell them to call
          </label>
          <input
            id={`${id}-number`}
            data-help-number=""
            className={`${FIELD} mt-0! min-h-11! w-38! text-[1.0625rem]! font-semibold tabular-nums`}
            inputMode="numeric"
            autoComplete="off"
            maxLength={12}
            value={help}
            aria-invalid={short || undefined}
            aria-describedby={short ? `${id}-short` : undefined}
            onChange={(event) => onChange(event.target.value.replace(/\D/g, ""))}
            onBlur={() => {
              if (help === "") onChange(usual);
            }}
          />
          {short ? (
            <p id={`${id}-short`} role="status" className="mt-1.5 text-meta text-danger">
              Use at least {HELP_MIN} digits.
            </p>
          ) : null}
        </div>
        <div className="flex gap-2.5 rounded-xl bg-app px-3.5 py-3">
          <Phone aria-hidden className="mt-1 size-4.25 shrink-0 text-brand-strong dark:text-brand-bright" />
          <div className="min-w-0">
            <p className="text-meta leading-5 text-ink-muted">Your agent might say</p>
            <p className="text-body text-ink">“Please call {help || usual} now. I am connecting you to the team.”</p>
          </div>
        </div>
        <p className="text-meta leading-5 text-ink-muted">
          <span>Your agent never judges how serious it is.</span> <span>When unsure, it connects the call.</span>
        </p>
      </section>
    </Panel>
  );
}
