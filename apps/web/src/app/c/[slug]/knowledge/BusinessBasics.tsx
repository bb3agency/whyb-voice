"use client";

import { Store } from "lucide-react";

import { formatCountOf } from "@/components/ui";
import { DAYS, DAY_LABELS, type BusinessProfile } from "@/lib/api/businessProfile";
import { openWords } from "@/lib/clock";

import { EditInDetails, Group, NONE_YET } from "./KnowledgeGroup";

interface Basic {
  label: string;
  value: string;
}

/**
 * The rest of what every agent is told from the business details, beside the offers and
 * common questions `ProfileKnowledge` lists: the same parts, in the same order, that
 * `tenancy/business_profile.fact_lines` writes into every agent's facts (hours, each
 * address, the team, the booking rules, then the business's own facts under their own
 * names). Contact numbers are not among them: they never
 * reach an agent. Read-only here; Business details is where they change.
 */
export function profileBasics(profile: BusinessProfile): Basic[] {
  const basics: Basic[] = [];
  // One row for the week, as the agents get one line for it.
  const week = DAYS.flatMap((day) => {
    const hours = profile.hours.find((h) => h.day === day);
    if (!hours) return [];
    const { opens, closes } = hours;
    const time = hours.closed || !opens || !closes ? "Closed" : openWords({ ...hours, opens, closes });
    return [`${DAY_LABELS[day]} ${time}`];
  });
  if (week.length > 0) basics.push({ label: "Hours", value: week.join("\n") });
  for (const branch of profile.branches) {
    basics.push({ label: branch.label || "Address", value: branch.address });
  }
  for (const person of profile.staff) {
    basics.push({ label: person.role || "Team", value: person.name });
  }
  if (profile.booking_rules?.trim()) {
    basics.push({ label: "Booking rules", value: profile.booking_rules.trim() });
  }
  for (const fact of profile.facts) {
    basics.push({ label: fact.label, value: fact.value });
  }
  return basics;
}

/** How many of these the agents are told: one per row, as `fact_lines` writes them. */
export function basicsCount(profile: BusinessProfile | undefined): number {
  return profile ? profileBasics(profile).length : 0;
}

/** Which of them there are, for the folded row: "Hours, 2 branches, staff names". */
export function basicsWords(profile: BusinessProfile): string {
  const words = [
    profile.hours.length > 0 ? "hours" : null,
    profile.branches.length > 0 ? formatCountOf(profile.branches.length, "branch", "branches") : null,
    profile.staff.length > 0 ? "staff names" : null,
    profile.booking_rules?.trim() ? "rules for callers" : null,
    profile.facts.length > 0 ? formatCountOf(profile.facts.length, "other fact") : null,
  ]
    .filter(Boolean)
    .join(", ");
  return words ? words.charAt(0).toUpperCase() + words.slice(1) : NONE_YET;
}

export function BusinessBasics({ id, profile, query }: { id: string; profile: BusinessProfile; query: string }) {
  const all = profileBasics(profile);
  const q = query.trim().toLocaleLowerCase();
  const shown = q
    ? all.filter((b) => b.label.toLocaleLowerCase().includes(q) || b.value.toLocaleLowerCase().includes(q))
    : all;
  return (
    <Group
      id={id}
      title="Your business"
      tone="settings"
      icon={Store}
      value={basicsWords(profile)}
      done={all.length > 0}
      searching={q !== ""}
      hidden={q !== "" && shown.length === 0}
      info={<p>From your business details. Every agent is told these.</p>}
    >
      {all.length === 0 ? (
        <p className="text-meta text-ink-muted">Nothing here yet.</p>
      ) : (
        <dl className="divide-y divide-line border-y border-line">
          {shown.map((basic, index) => (
            <div key={`${basic.label}-${index}`} className="grid grid-cols-1 gap-x-4 gap-y-0.5 py-2.5 sm:grid-cols-[10rem_1fr]">
              <dt className="text-meta text-ink-muted">{basic.label}</dt>
              <dd className="whitespace-pre-line text-body text-ink tabular-nums [overflow-wrap:anywhere]">
                {basic.value}
              </dd>
            </div>
          ))}
        </dl>
      )}
      <EditInDetails />
    </Group>
  );
}
