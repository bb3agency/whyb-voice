import demoCall from "./demoCall.json";
import { Avatar, StatusPill, type LeadStatus } from "./kit";

/**
 * The call and the lead it leaves, for one illustrative caller: Kavya, ringing a coaching
 * centre in Guntur about a long-term entrance-exam batch.
 *
 * The other mockups depict other trades (a dental clinic, a property office, a school, a
 * shop), so the site does not read as built for one line of work; this one leads because
 * it is the hero's, and `why-whyb-voice`, the auth showcase and `/roi` reuse it.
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
 * Field names are the education template's own (`whyb_shared/verticals.json`):
 * "Course", "Class / year", "Fee concern", "Demo booked". Speakers are labelled "Agent" and
 * "Caller", as the console's transcript labels them.
 */

export const SAMPLE_BUSINESS: string = demoCall.business;

/** A run of words, counted from 0 and both ends included, that puts a detail on the lead. */
export type Heard = { from: number; to: number; value: string };

export type CallTurn = { who: "Agent" | "Caller"; te: string; en: string; heard?: readonly Heard[] };

export const CALL_TURNS: readonly CallTurn[] = demoCall.turns as readonly CallTurn[];

/**
 * A leads-table row for the coaching centre: Name (with source and age under it), Stage,
 * the template's "Course" and "Class / year". Four columns rather than the console's full
 * set, so nothing is cut mid-word at the width the hero gives the table.
 */
export type SampleLead = {
  name: string;
  status: LeadStatus;
  course: string;
  year: string;
  source: string;
  when: string;
};

export const SAMPLE_LEADS: readonly SampleLead[] = [
  { name: "Kavya Reddy", status: "new", course: "EAMCET long-term", year: "Inter 2nd year", source: "Call", when: "just now" },
  { name: "Sai Charan", status: "hot", course: "NEET repeater", year: "Class 12", source: "Call", when: "12 min ago" },
  { name: "Harshitha K", status: "interested", course: "Class 10 foundation", year: "Class 9", source: "Campaign", when: "1 hr ago" },
  { name: "Manoj Kumar", status: "contacted", course: "Weekend maths batch", year: "Class 8", source: "Call", when: "3 hr ago" },
  { name: "Anitha Naidu", status: "won", course: "EAMCET crash course", year: "Inter 2nd year", source: "Campaign", when: "Yesterday" },
  { name: "Imran Shaik", status: "lost", course: "Bank exams", year: "—", source: "Call", when: "Yesterday" },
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
      <span className="min-w-0 flex-1 break-words text-ink">{lead.course}</span>
      <span className="hidden w-28 shrink-0 break-words text-ink-muted md:block">{lead.year}</span>
    </span>
  );
}

/** The header row matching `SampleLeadRow`'s columns. */
export function SampleLeadHeader() {
  return (
    <span className="flex items-center gap-3 border-b border-line bg-app/60 px-4 py-2 text-[13px] font-semibold text-ink-muted">
      <span className="w-40 shrink-0">Name</span>
      <span className="w-24 shrink-0">Stage</span>
      <span className="min-w-0 flex-1">Course</span>
      <span className="hidden w-28 shrink-0 md:block">Class / year</span>
    </span>
  );
}
