import { Check } from "lucide-react";

import { DrawnButton, Panel, Tag } from "./kit";

/**
 * The remaining product screens, each drawn for the one section that talks about it, from
 * the console screen named above it. Sample people and counts are illustrative (see
 * `kit.tsx` for the rules they follow).
 */

/* ------------------------------------------------------------- launch check */

/**
 * The check a campaign passes before it can dial — `campaigns/LaunchGate.tsx` ("Before it can
 * call", "All checks done") and "Start campaign", with what the gate asks for satisfied (live
 * agent, AI disclosure line, verified business, calling number, people, where the list came
 * from), and the form's own two lines about calling hours and the do-not-call list
 * (`NewCampaignSteps.tsx`).
 */
export function LaunchCheckMock() {
  const checks = [
    "Agent is live",
    "AI disclosure line on file",
    "Business verified",
    "Calling number chosen",
    "People added",
    "List came from: people who contacted us",
  ] as const;
  return (
    <Panel className="p-4 sm:p-5">
      <span className="flex items-center justify-between gap-3">
        <span className="text-[14px] font-semibold text-ink">Before it can call</span>
        <Tag tone="emerald">All checks done</Tag>
      </span>
      <span className="mt-4 flex flex-col gap-1.5">
        {checks.map((label, i) => (
          <span
            key={label}
            className={`mk-rise mk-s${Math.min(i + 1, 6)} flex items-center gap-3 rounded-lg border border-line bg-surface px-3 py-2`}
          >
            <Check className="h-3.5 w-3.5 shrink-0 text-brand-strong dark:text-brand-bright" strokeWidth={2.5} />
            <span className="min-w-0 flex-1 text-[12px] font-emphasis text-ink">{label}</span>
          </span>
        ))}
      </span>
      <span className="mt-4 flex flex-col gap-1.5 rounded-lg bg-app px-3 py-2.5 text-[12px] leading-snug text-ink-muted">
        <span>Never before 9am or after 9pm IST.</span>
        <span>Numbers on your do-not-call list are always skipped.</span>
      </span>
      <span className="mt-4 flex justify-end">
        <DrawnButton>
          Start campaign
        </DrawnButton>
      </span>
    </Panel>
  );
}

/* ------------------------------------------------------------- voice picker */

