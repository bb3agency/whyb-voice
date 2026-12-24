import { Check } from "lucide-react";

import { type CallTurn } from "./callCards";
import { DrawnButton, Panel, Tag } from "./kit";
import { founderLine } from "@/lib/founderLines";

/**
 * The remaining product screens, each drawn for the one section that talks about it, from
 * the console screen named above it. Sample people and counts are illustrative (see
 * `kit.tsx` for the rules they follow).
 */

/* ---------------------------------------------------------------- call detail */

/**
 * One call, opened — `app/c/[slug]/calls/[callId]`: the header (number, status, outcome,
 * the "date · length · line · direction" line), the "Conversation" card with "Agent"/"Caller"
 * turns, and the right-hand cards "Summary", "What they told you" and "Key moments".
 *
 * An illustrative dental clinic in Hyderabad, so this section shows a different trade from
 * the hero's coaching centre; the captured fields are the clinic template's
 * (`whyb_shared/verticals.json`).
 */
export const CLINIC_TURNS: readonly CallTurn[] = [
  {
    who: "Agent",
    te: founderLine("marketing.feature_mockups.0"),
    en: "Namaskaram, Sunrise Dental. I am an AI assistant, and this call is recorded. How can I help?" },
  {
    who: "Caller",
    te: founderLine("marketing.feature_mockups.1"),
    en: "Do you do root canal? What does it cost?" },
  {
    who: "Agent",
    te: founderLine("marketing.feature_mockups.2"),
    en: "We do. It depends on the tooth — shall I book a check-up first?" },
  {
    who: "Caller",
    te: founderLine("marketing.feature_mockups.3"),
    en: "Yes. Tuesday evening. My name is Priya." },
  {
    who: "Agent",
    te: founderLine("marketing.feature_mockups.4"),
    en: "Booked for Tuesday at 6 PM." },
];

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
            <span className="min-w-0 flex-1 text-[13px] font-emphasis text-ink">{label}</span>
          </span>
        ))}
      </span>
      <span className="mt-4 flex flex-col gap-1.5 rounded-lg bg-app px-3 py-2.5 text-[13px] leading-snug text-ink-muted">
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

