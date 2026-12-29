import { Avatar, StatusPill, type LeadStatus } from "./kit";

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
  { name: "Neha Gupta", status: "new", reason: "Fever since yesterday", slot: "Tue, 10:30 am", source: "Call", when: "just now" },
  { name: "Arjun Mehta", status: "hot", reason: "Tooth pain", slot: "Today, 6 pm", source: "Call", when: "12 min ago" },
  { name: "Harshitha Reddy", status: "interested", reason: "Skin check", slot: "Sat morning", source: "Campaign", when: "1 hr ago" },
  { name: "Rohit Singh", status: "contacted", reason: "Back pain", slot: "Wed evening", source: "Call", when: "3 hr ago" },
  { name: "Simran Kaur", status: "won", reason: "Full body check-up", slot: "Mon, 9 am", source: "Campaign", when: "Yesterday" },
  { name: "Imran Khan", status: "lost", reason: "Eye test", slot: "—", source: "Call", when: "Yesterday" },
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
