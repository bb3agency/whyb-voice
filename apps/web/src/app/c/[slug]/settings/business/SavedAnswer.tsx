import type { ReactNode } from "react";

import { formatCount } from "@/components/ui";
import type { LanguageChoice } from "@/lib/api/agentLanguages";
import type { ProfileDraft, SectionId } from "@/lib/api/businessProfile";
import { formatPayableINR } from "@/lib/numberDisplay";

/** What a card draws of one topic's saved answer. */
export interface Answer {
  /** Null where nothing is answered. */
  body: ReactNode;
  /** "and 3 more", when the card has no room for all of it. */
  more: string | null;
}

const more = (left: number): string | null => (left > 0 ? `and ${formatCount(left)} more` : null);

function rows<T>(list: readonly T[], most: number, row: (item: T) => ReactNode): Answer {
  return {
    body:
      list.length === 0 ? null : (
        <ul className="divide-y divide-(--place)/20">
          {list.slice(0, most).map((item, at) => (
            <li key={at} className="py-2 first:pt-0 last:pb-0">
              {row(item)}
            </li>
          ))}
        </ul>
      ),
    more: more(list.length - most),
  };
}

function chips(words: readonly string[], most: number): Answer {
  return {
    body:
      words.length === 0 ? null : (
        <ul className="flex flex-wrap gap-2">
          {words.slice(0, most).map((word, at) => (
            <li key={at} className="max-w-full rounded-full bg-surface px-3 py-1 text-body [overflow-wrap:anywhere]">
              {word}
            </li>
          ))}
        </ul>
      ),
    more: more(words.length - most),
  };
}

const NAME = "font-semibold [overflow-wrap:anywhere]";

/** One topic's saved answer, as its card shows it: the first few of a list, and how many more. */
export function savedAnswer(saved: ProfileDraft, section: Exclude<SectionId, "hours">, languages: readonly LanguageChoice[]): Answer {
  switch (section) {
    case "services":
      return rows(saved.services, 3, (row) => (
        <span className="flex items-baseline justify-between gap-3">
          <span className={`min-w-0 ${NAME}`}>{row.name}</span>
          {row.price_inr ? <span className="shrink-0 text-ink-muted tabular-nums">{formatPayableINR(row.price_inr)}</span> : null}
        </span>
      ));
    case "faqs":
      return rows(saved.faqs, 3, (row) => <span className="line-clamp-2 [overflow-wrap:anywhere]">{row.question}</span>);
    case "branches":
      return rows(saved.branches, 2, (row) => (
        <>
          <span className={`block ${NAME}`}>{row.label || row.address}</span>
          {row.label && row.address ? <span className="line-clamp-2 text-meta text-ink-muted">{row.address}</span> : null}
        </>
      ));
    case "contacts":
      return rows(saved.escalation_contacts, 3, (row) => <span className={NAME}>{row.name}</span>);
    case "staff":
      return chips(saved.staff.map((row) => row.name), 5);
    case "languages":
      return chips(
        saved.languages.map((tag) => languages.find((choice) => choice.value === tag)?.label ?? tag),
        6,
      );
    case "facts":
      return rows(
        saved.facts.filter((row) => row.value.trim() !== ""),
        3,
        (row) => (
          <span className="flex items-baseline justify-between gap-3">
            <span className="min-w-0 [overflow-wrap:anywhere]">{row.label}</span>
            <span className="line-clamp-2 max-w-[60%] text-right text-ink-muted [overflow-wrap:anywhere]">{row.value}</span>
          </span>
        ),
      );
    case "booking": {
      const words = saved.booking_rules.trim();
      return { body: words === "" ? null : <p className="line-clamp-4 whitespace-pre-line [overflow-wrap:anywhere]">{words}</p>, more: null };
    }
  }
}
