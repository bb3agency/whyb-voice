"use client";

import { CalendarCheck, ChevronRight, Clock, MapPin, MessageCircle, Plus, Tag, Users, type LucideIcon } from "lucide-react";
import Link from "next/link";
import type { ReactNode } from "react";

import { TintCard } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { SECONDARY_BUTTON, formatCount, formatCountOf } from "@/components/ui";
import { stepsFor, type BusinessProfile, type StepId } from "@/lib/api/businessProfile";
import { useClientRealm } from "@/lib/api/session";
import { formatPayableINR } from "@/lib/numberDisplay";
import type { Place } from "@/lib/places";
import { daysWords, weekOf } from "@/lib/weekWords";

import { WeekDots } from "../campaigns/CallingPictures";
import { TINT_ROWS } from "./cards";
import { ANCHORS } from "./tally";

/** The questions callers ask first, in the order the page answers them. */
type Asked = Extract<StepId, "services" | "hours" | "branches" | "staff" | "booking" | "faqs">;

const LOOK: Record<Asked, { icon: LucideIcon; place: Place; add: string; hint?: string }> = {
  services: { icon: Tag, place: "sunrise", add: "Add what you offer" },
  hours: { icon: Clock, place: "sea", add: "Add your hours", hint: "And the days you are closed." },
  branches: { icon: MapPin, place: "rose", add: "Add an address", hint: "Each place callers can visit." },
  staff: { icon: Users, place: "evening", add: "Add a name", hint: "Names your agents may mention." },
  booking: { icon: CalendarCheck, place: "festival", add: "Write it" },
  faqs: { icon: MessageCircle, place: "garden", add: "Add a question", hint: "Short questions, with your answer." },
};
const ORDER = Object.keys(LOOK) as Asked[];

/** Rows of an answer before "See all". */
const ROWS = 3;

const WORDS = "text-body text-ink [overflow-wrap:anywhere]";

/** One answer as its card shows it. `line` says it in a few words, for a phone's row. */
interface Answer {
  /** How many things are in it; 0 is not told yet. */
  count: number;
  /** How many of them the card shows. */
  shown: number;
  line: string;
  body: ReactNode;
}

const found = (query: string, ...values: (string | null | undefined)[]) => {
  const q = query.trim().toLocaleLowerCase();
  return !q || values.some((value) => value?.toLocaleLowerCase().includes(q));
};

/** "Eye test, and 9 more" */
const andMore = (first: string, count: number) => (count > 1 ? `${first}, and ${formatCount(count - 1)} more` : first);

function answerTo(asked: Asked, profile: BusinessProfile, query: string): Answer {
  const searching = query.trim() !== "";
  const first = <T,>(items: readonly T[], most: number) => (searching ? items : items.slice(0, most));
  switch (asked) {
    case "services": {
      const items = profile.services.filter((s) => found(query, s.name, s.notes, s.price_inr));
      const rows = first(items, ROWS);
      const top = items[0];
      return {
        count: items.length,
        shown: rows.length,
        line: top ? andMore([top.name, top.price_inr ? formatPayableINR(top.price_inr) : null].filter(Boolean).join(" "), items.length) : "",
        body: (
          <ul className={TINT_ROWS}>
            {rows.map((item, at) => (
              <li key={`${at}-${item.name}`} className="flex items-baseline justify-between gap-3 py-2">
                <span className="min-w-0">
                  <span className={WORDS}>{item.name}</span>
                  {item.notes ? <span className="block text-meta text-ink-muted [overflow-wrap:anywhere]">{item.notes}</span> : null}
                </span>
                {item.price_inr ? <b className="shrink-0 text-body font-semibold tabular-nums text-ink">{formatPayableINR(item.price_inr)}</b> : null}
              </li>
            ))}
          </ul>
        ),
      };
    }
    case "hours":
      return hoursAnswer(profile, query);
    case "branches": {
      const items = profile.branches.filter((b) => found(query, b.label, b.address));
      const rows = first(items, 2);
      return {
        count: items.length,
        shown: rows.length,
        line: items.map((branch) => branch.label || branch.address).join(", "),
        body: (
          <ul className={TINT_ROWS}>
            {rows.map((branch, at) => (
              <li key={`${at}-${branch.label}`} className="flex items-start gap-2.5 py-2">
                <MapPin aria-hidden className="mt-0.5 size-4.5 shrink-0 text-(--place)" />
                <span className="min-w-0">
                  {branch.label ? <b className="block text-body font-semibold text-ink [overflow-wrap:anywhere]">{branch.label}</b> : null}
                  <span className={branch.label ? "text-body text-ink-muted [overflow-wrap:anywhere]" : WORDS}>{branch.address}</span>
                </span>
              </li>
            ))}
          </ul>
        ),
      };
    }
    case "staff": {
      const items = profile.staff.filter((p) => found(query, p.name, p.role));
      const rows = first(items, ROWS);
      return {
        count: items.length,
        shown: rows.length,
        line: items[0] ? andMore(items[0].name, items.length) : "",
        body: (
          <ul className={TINT_ROWS}>
            {rows.map((person, at) => (
              <li key={`${at}-${person.name}`} className="flex items-baseline justify-between gap-3 py-2">
                <b className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere]">{person.name}</b>
                {person.role ? <span className="min-w-0 text-right text-body text-ink-muted [overflow-wrap:anywhere]">{person.role}</span> : null}
              </li>
            ))}
          </ul>
        ),
      };
    }
    case "booking": {
      const rules = profile.booking_rules?.trim() ?? "";
      const told = rules !== "" && found(query, rules) ? 1 : 0;
      return {
        count: told,
        shown: told,
        line: rules,
        body: <p className={`whitespace-pre-line pt-1 text-heading font-normal! text-ink [overflow-wrap:anywhere] ${searching ? "" : "line-clamp-4"}`}>{rules}</p>,
      };
    }
    case "faqs": {
      const items = profile.faqs.filter((f) => found(query, f.question, f.answer));
      const rows = first(items, 2);
      return {
        count: items.length,
        shown: rows.length,
        line: formatCountOf(items.length, "question"),
        body: (
          <ul className={TINT_ROWS}>
            {rows.map((faq, at) => (
              <li key={`${at}-${faq.question}`} className="py-2">
                <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">{faq.question}</p>
                <p className={`text-body font-semibold text-ink [overflow-wrap:anywhere] ${searching ? "" : "line-clamp-2"}`}>{faq.answer}</p>
              </li>
            ))}
          </ul>
        ),
      };
    }
  }
}

function hoursAnswer(profile: BusinessProfile, query: string): Answer {
  const { open, closed, unset } = weekOf(profile.hours);
  const told = profile.hours.length > 0 && unset.length < 7;
  const closedLine = closed.length > 0 ? (closed.length === 7 ? "Closed every day" : `Closed on ${daysWords(closed)}`) : null;
  const unsetLine = told && unset.length > 0 ? `${unset.length > 3 ? "Other days are" : `${daysWords(unset)} ${unset.length === 1 ? "is" : "are"}`} not told yet` : null;
  const days = (group: (typeof open)[number]) => (group.days.length === 7 ? "Every day" : daysWords(group.days));
  const one = open.length === 1 ? open[0]! : null;
  const words = [...open.flatMap((group) => [days(group), group.when]), closedLine ?? "", "open", "hours"];
  return {
    count: told && found(query, ...words) ? 1 : 0,
    shown: 1,
    line: [one ? one.when : open.length > 1 ? "Different hours by day" : null, open.length > 0 && closed.length > 0 ? `closed ${daysWords(closed)}` : closedLine].filter(Boolean).join(", "),
    body: (
      <>
        {one ? (
          <>
            <p className="text-figure text-ink tabular-nums [overflow-wrap:anywhere]">{one.when}</p>
            <p className="text-body text-ink-muted">{days(one)}</p>
          </>
        ) : (
          <ul className={TINT_ROWS}>
            {open.map((group) => (
              <li key={group.when} className="flex flex-wrap items-baseline justify-between gap-x-3 py-1.5">
                <span className="text-body text-ink-muted">{days(group)}</span>
                <b className="text-body font-semibold tabular-nums text-ink">{group.when}</b>
              </li>
            ))}
          </ul>
        )}
        {open.length > 0 ? (
          <div className="mt-3.5">
            <WeekDots filled days={open.flatMap((group) => group.days)} />
          </div>
        ) : null}
        {[closedLine, unsetLine].filter(Boolean).map((line) => (
          <p key={line} className="mt-2 text-meta text-ink-muted">
            {line}
          </p>
        ))}
      </>
    ),
  };
}

/** How many of the six are told, over how many there are. */
export function answersTold(profile: BusinessProfile): { told: number; of: number } {
  return { told: ORDER.filter((asked) => answerTo(asked, profile, "").count > 0).length, of: ORDER.length };
}

/** How many of the cards a search finds something on. */
export const cardsFound = (profile: BusinessProfile | undefined, query: string): number =>
  profile ? ORDER.filter((asked) => answerTo(asked, profile, query).count > 0).length : 0;

/**
 * WHAT CALLERS ASK, AND WHAT THEY HEAR: the business details as six questions, each answered the way the
 * agents are told it (`tenancy/business_profile.fact_lines`). They are read here and changed in
 * Business details, their one home, where each card leads to its own part.
 */
export function CallerCards({ profile, query, canChange }: { profile: BusinessProfile; query: string; canChange: boolean }) {
  const { session, href } = useClientRealm();
  const searching = query.trim() !== "";
  const steps = stepsFor(profile.wording);
  const needed = new Set<string>(canChange ? profile.blockers.map((blocker) => blocker.step) : []);
  return (
    <div id={ANCHORS.business} className="grid scroll-mt-24 grid-cols-1 gap-2 sm:grid-cols-2 sm:gap-3 @4xl:grid-cols-3">
      {ORDER.map((asked) => {
        const step = steps.find((one) => one.id === asked)!;
        const look = LOOK[asked];
        const answer = answerTo(asked, profile, query);
        const told = answer.count > 0;
        if (searching && !told) return null;
        const to = href(`/c/${session.orgSlug}/settings/business#answers-${asked}`);
        const all = told && answer.count > answer.shown;
        return (
          <div key={asked} id={asked === "services" ? ANCHORS.offers : undefined} className="relative grid min-w-0 scroll-mt-24">
            <TintCard
              icon={look.icon}
              place={look.place}
              title={step.title}
              // What stands at the end of a phone's row has room of its own, clear of the question.
              className={searching ? "" : told ? "max-sm:pr-10" : canChange ? "max-sm:pr-28" : ""}
              end={
                needed.has(asked) && !told ? (
                  <span className="shrink-0 rounded-full bg-surface px-3 py-1 text-meta font-semibold text-ink max-sm:hidden">Needed for calls</span>
                ) : undefined
              }
            >
              {/* On a phone the card is a row: its question, the answer in a few words, and the way in. */}
              {searching ? null : (
                <p className={"truncate pl-10.5 text-body text-ink sm:hidden"}>
                  {told ? answer.line : needed.has(asked) ? "Needed for calls" : "Not told yet"}
                </p>
              )}
              <div className={`mt-2.5 ${searching ? "" : "max-sm:hidden"}`}>
                {told ? (
                  answer.body
                ) : (
                  <div className="rounded-xl bg-surface/75 px-3.5 py-2.5">
                    <p className="text-body font-semibold text-ink">Not told yet</p>
                    <p className="text-meta text-ink-muted">{look.hint ?? step.hint}</p>
                  </div>
                )}
              </div>
              {told ? (
                <div className="mt-auto sm:pt-3.5">
                  <Link
                    href={to}
                    aria-label={`${all ? `See all ${formatCount(answer.count)}` : canChange ? "Change" : "Open"}: ${step.title}`}
                    className={`${TEXT_ACTION} ${searching ? "" : "max-sm:absolute max-sm:inset-0 max-sm:mx-0 max-sm:justify-end max-sm:rounded-[1.125rem] max-sm:px-4"}`}
                  >
                    <span className={searching ? "" : "max-sm:hidden"}>{all ? `See all ${formatCount(answer.count)}` : canChange ? "Change" : "Open"}</span>
                    <ChevronRight aria-hidden className="size-4 shrink-0" />
                  </Link>
                </div>
              ) : canChange ? (
                <div className="mt-auto max-sm:absolute max-sm:right-3.5 max-sm:top-1/2 max-sm:-translate-y-1/2 sm:pt-3.5">
                  <Link href={to} aria-label={look.add} className={SECONDARY_BUTTON}>
                    <Plus aria-hidden className="h-4 w-4" />
                    <span className="max-sm:hidden">{look.add}</span>
                    <span className="sm:hidden">Add</span>
                  </Link>
                </div>
              ) : null}
            </TintCard>
          </div>
        );
      })}
    </div>
  );
}

/** One bar for each of the six, filled as they are told. */
export function ToldBar({ profile }: { profile: BusinessProfile }) {
  const { told, of } = answersTold(profile);
  return (
    <div className="flex items-center gap-2.5">
      <span aria-hidden className="flex gap-1">
        {Array.from({ length: of }, (_, at) => (
          <span key={at} className={`h-2.5 w-6.5 rounded-sm ${at < told ? "bg-brand" : "bg-ink/10"}`} />
        ))}
      </span>
      <span className="text-body tabular-nums text-ink-muted">
        {formatCount(told)} of {formatCount(of)} answered
      </span>
    </div>
  );
}
