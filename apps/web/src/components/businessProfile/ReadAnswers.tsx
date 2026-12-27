import type { ReactNode } from "react";

import { formatPhone } from "@/components/ui";
import type { LanguageChoice } from "@/lib/api/agentLanguages";
import { DAY_LABELS, showsPrice, type DayDraft, type ProfileDraft, type ProfileWording, type SectionId } from "@/lib/api/businessProfile";
import { openTimes, openWords } from "@/lib/clock";
import { LANGUAGE_NAMES } from "@/lib/languageNames";
import { formatPayableINR } from "@/lib/numberDisplay";

/**
 * One topic's answers as plain words, for a reader who cannot change them: a page of greyed boxes
 * reads as a form that is broken, and an empty one as a question asked of the wrong person.
 */
export function ReadAnswers({
  step,
  draft,
  wording,
  languages,
}: {
  step: SectionId;
  draft: ProfileDraft;
  wording: ProfileWording;
  languages: readonly LanguageChoice[];
}) {
  switch (step) {
    case "hours":
      return draft.business_hours.every((day) => hoursWords(day) === null) ? (
        <Nothing>No hours yet.</Nothing>
      ) : (
        <Pairs rows={draft.business_hours.map((day) => [DAY_LABELS[day.day], hoursWords(day) ?? "Not set"])} />
      );
    case "branches":
      return <Entries empty="No address yet." rows={draft.branches.map((row) => ({ title: row.label, lines: [row.address] }))} />;
    case "services": {
      const priced = showsPrice(wording, draft.services);
      return (
        <Entries
          empty="Nothing listed yet."
          rows={draft.services.map((row) => ({
            title: row.name,
            lines: [priced && row.price_inr ? formatPayableINR(row.price_inr) : "", row.notes],
          }))}
        />
      );
    }
    case "faqs":
      return <Entries empty="No questions yet." rows={draft.faqs.map((row) => ({ title: row.question, lines: [row.answer] }))} />;
    case "staff":
      return (
        <Entries
          empty="Nobody yet."
          rows={draft.staff.map((row) => ({
            title: row.name,
            lines: [row.role, row.pronunciation ? `Said as ${row.pronunciation}` : ""],
          }))}
        />
      );
    case "booking":
      return draft.booking_rules.trim() ? (
        <p className="whitespace-pre-line text-body text-ink [overflow-wrap:anywhere]">{draft.booking_rules}</p>
      ) : (
        <Nothing>No rules yet.</Nothing>
      );
    case "facts": {
      const known = draft.facts.filter((row) => row.value.trim() !== "");
      return <Entries empty="Nothing yet." rows={known.map((row) => ({ title: row.label, lines: [row.value] }))} />;
    }
    case "contacts":
      return (
        <Entries
          empty="Nobody yet."
          rows={draft.escalation_contacts.map((row) => ({
            title: row.name,
            lines: [row.phone_e164 ? formatPhone(row.phone_e164) : "", row.hours],
          }))}
        />
      );
    case "languages":
      return draft.languages.length === 0 ? (
        <Nothing>None picked yet.</Nothing>
      ) : (
        <p className="text-body text-ink">
          {draft.languages
            .map((tag) => languages.find((choice) => choice.value === tag)?.label ?? LANGUAGE_NAMES[tag])
            .join(", ")}
        </p>
      );
  }
}

/** A day in words; null while nobody has said. */
function hoursWords(day: DayDraft): string | null {
  if (day.closed) return "Closed";
  return day.opens && day.closes ? openWords(openTimes(day)) : null;
}

function Nothing({ children }: { children: ReactNode }) {
  return <p className="text-body text-ink-muted">{children}</p>;
}

function Pairs({ rows }: { rows: readonly (readonly [string, string])[] }) {
  return (
    <dl className="grid grid-cols-[auto_minmax(0,1fr)] gap-x-6 gap-y-2 text-body">
      {rows.map(([name, value]) => (
        <div key={name} className="contents">
          <dt className="text-ink-muted">{name}</dt>
          <dd className={value === "Not set" ? "text-ink-muted" : "tabular-nums text-ink"}>{value}</dd>
        </div>
      ))}
    </dl>
  );
}

function Entries({ rows, empty }: { rows: readonly { title: string; lines: readonly string[] }[]; empty: string }) {
  if (rows.length === 0) return <Nothing>{empty}</Nothing>;
  return (
    <ul className="divide-y divide-line">
      {rows.map((row, index) => {
        const lines = row.lines.filter((line) => line.trim() !== "");
        return (
          <li key={index} className="py-2.5 first:pt-0 last:pb-0">
            {row.title ? <p className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{row.title}</p> : null}
            {lines.map((line) => (
              <p key={line} className="whitespace-pre-line text-body text-ink-muted [overflow-wrap:anywhere]">
                {line}
              </p>
            ))}
          </li>
        );
      })}
    </ul>
  );
}
