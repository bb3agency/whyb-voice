import demoCall from "./demoCall.json";
import { Avatar, StatusPill, type LeadStatus } from "./kit";

/**
 * One whole call, for one illustrative caller: Kavya, ringing a coaching centre in Guntur about a
 * long-term entrance-exam batch. The language pages show it, beside words that name its trade. The
 * home page's calls, one for each of several trades, are `heroCalls.json`.
 *
 * Telugu because an agent starts as a Telugu agent (`language_primary` defaults to
 * `te-IN`). The agent's first line carries both opening sentences every agent has on file
 * — the AI disclosure and the recording notice — as an agent whose owner switched both on
 * (D-163; a new agent volunteers neither, D-669).
 * The Telugu runs carry `lang="te"` so a screen reader switches voice; each has its English
 * underneath so a reader who does not speak Telugu can follow.
 *
 * The spoken lines are the founder's, in `demoCall.json` beside this file: no Indian-language
 * words are hand-written in code. This module only lays them out.
 *
 * Speakers are labelled "Agent" and "Caller", as the console's transcript labels them.
 */

/** A run of words, counted from 0 and both ends included, that puts a detail on the lead. */
export type Heard = { from: number; to: number; value: string };

export type CallTurn = { who: "Agent" | "Caller"; te: string; en: string; heard?: readonly Heard[] };

export const CALL_TURNS: readonly CallTurn[] = demoCall.turns as readonly CallTurn[];

/** The clinic of the home page's console screens. */
export const SAMPLE_CLINIC = "Sri Clinic";

/**
 * A leads-table row for the clinic the home page's screens show: Name (with source and age under
 * it), Stage, and the clinic template's own fields (`whyb_shared/verticals.json`). Four columns
 * rather than the console's full set, so nothing is cut mid-word at the width the table gets.
 */
export type SampleLead = {
  name: string;
  status: LeadStatus;
  reason: string;
  slot: string;
  source: string;
  when: string;
};

export const SAMPLE_LEADS: readonly SampleLead[] = [
  { name: "Lakshmi Reddy", status: "new", reason: "Fever since yesterday", slot: "Tue, 10:30 am", source: "Call", when: "just now" },
  { name: "Sai Charan", status: "hot", reason: "Tooth pain", slot: "Today, 6 pm", source: "Call", when: "12 min ago" },
  { name: "Harshitha K", status: "interested", reason: "Skin check", slot: "Sat morning", source: "Campaign", when: "1 hr ago" },
  { name: "Manoj Kumar", status: "contacted", reason: "Back pain", slot: "Wed evening", source: "Call", when: "3 hr ago" },
  { name: "Anitha Naidu", status: "won", reason: "Full body check-up", slot: "Mon, 9 am", source: "Campaign", when: "Yesterday" },
  { name: "Imran Shaik", status: "lost", reason: "Eye test", slot: "—", source: "Call", when: "Yesterday" },
];

export function SampleLeadRow({
  lead,
  highlight = false,
  className = "",
}: {
  lead: SampleLead;
  highlight?: boolean;
  className?: string;
}) {
  return (
    <span
      className={`flex items-center gap-3 px-4 py-2.5 text-[13px] ${highlight ? "bg-brand-soft/60 dark:bg-brand-strong/20" : ""} ${className}`}
    >
      <span className="flex w-40 shrink-0 items-center gap-2">
        <Avatar name={lead.name} tone={highlight ? "brand" : "base"} className="h-6 w-6" />
        <span className="flex min-w-0 flex-col">
          <span className="break-words font-semibold text-ink">{lead.name}</span>
          <span className="text-[13px] leading-snug whitespace-nowrap text-ink-muted">
            {lead.source} · {lead.when}
          </span>
        </span>
      </span>
      <span className="w-24 shrink-0">
        <StatusPill status={lead.status} />
      </span>
      <span className="min-w-0 flex-1 break-words text-ink">{lead.reason}</span>
      <span className="hidden w-28 shrink-0 break-words text-ink-muted md:block">{lead.slot}</span>
    </span>
  );
}

/** The header row matching `SampleLeadRow`'s columns. */
export function SampleLeadHeader() {
  return (
    <span className="flex items-center gap-3 border-b border-line bg-app/60 px-4 py-2 text-[13px] font-semibold text-ink-muted">
      <span className="w-40 shrink-0">Name</span>
      <span className="w-24 shrink-0">Stage</span>
      <span className="min-w-0 flex-1">Symptom / reason</span>
      <span className="hidden w-28 shrink-0 md:block">Preferred slot</span>
    </span>
  );
}
