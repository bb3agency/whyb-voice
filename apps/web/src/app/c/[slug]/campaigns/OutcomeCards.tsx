"use client";

import Link from "next/link";
import {
  Bell,
  ChevronRight,
  Flag,
  MessageCircle,
  Phone,
  PhoneForwarded,
  PhoneMissed,
  PhoneOff,
  UserRound,
  type LucideIcon,
} from "lucide-react";
import { useState } from "react";

import { TEXT_ACTION } from "@/components/console/section";
import { formatCount, shareText } from "@/components/ui";
import { ENOUGH_TO_COMPARE, standingOf, type Answer } from "@/lib/campaignAnswers";
import { OUTCOMES } from "@/lib/callFilters";
import { outcomeLabel } from "@/lib/callReview";
import { lightGround } from "@/lib/light/palettes";
import { lookup } from "@/lib/lookup";
import type { Place } from "@/lib/places";

type Look = { icon: LucideIcon; tone: string; one?: string; many?: string };

/** How each result of a call is drawn. The two somebody may have to act on have a colour and a link;
 *  a result this list does not know keeps its own name and a plain mark. */
const LOOKS: Record<string, Look> = {
  needs_you: { icon: Bell, tone: "bg-warn-soft text-warn", one: "Needs you", many: "Need you" },
  call_back_booked: { icon: PhoneForwarded, tone: "bg-info-soft text-info", one: "Call-back", many: "Call-backs" },
  answered: { icon: Phone, tone: "bg-success-soft text-success" },
  transferred: { icon: UserRound, tone: "bg-success-soft text-success" },
  hung_up_early: { icon: PhoneOff, tone: "bg-surface-muted text-ink-muted" },
  missed: { icon: PhoneMissed, tone: "bg-surface-muted text-ink-muted" },
};
const PLAIN: Look = { icon: Phone, tone: "bg-surface-muted text-ink-muted" };

const TO_ACT_ON = ["needs_you", "call_back_booked"];

/**
 * WHAT THE LAST ANSWERED CALL OF EACH PERSON CAME TO, a tile each on the light of "after the call".
 * What waits on somebody stands first and opens those calls; the rest follow by how common they are.
 */
export function ResultTiles({ tags, callsHref }: { tags: Readonly<Record<string, number>>; callsHref: (outcome: string) => string }) {
  const all = Object.entries(tags).filter(([, count]) => count > 0);
  const people = all.reduce((sum, [, count]) => sum + count, 0);
  const rank = (tag: string) => (TO_ACT_ON.includes(tag) ? TO_ACT_ON.indexOf(tag) : TO_ACT_ON.length);
  const tiles = all.sort((a, b) => rank(a[0]) - rank(b[0]) || b[1] - a[1]);
  return (
    <ul
      aria-label="What the calls came to"
      style={lightGround("evening")}
      className="flex flex-wrap gap-2 rounded-[1.375rem] p-2 *:grow *:basis-[calc(50%-0.25rem)] sm:p-2.5 md:*:basis-42"
    >
      {tiles.map(([tag, count]) => {
        const look = lookup(LOOKS, tag) ?? PLAIN;
        const opens = TO_ACT_ON.includes(tag) && OUTCOMES.some(({ value }) => value === tag);
        return (
          <li key={tag} className="relative flex min-w-0 flex-col rounded-[0.9375rem] bg-surface px-3.5 py-3 sm:px-4">
            <div className="flex items-center justify-between gap-2">
              <span aria-hidden className={`grid size-8.5 shrink-0 place-items-center rounded-[0.625rem] ${look.tone}`}>
                <look.icon className="size-4.5" />
              </span>
              <span className="text-[2rem] leading-none font-semibold tracking-tight text-ink tabular-nums">{formatCount(count)}</span>
            </div>
            <p className="mt-2.5 text-body font-semibold text-ink [overflow-wrap:anywhere]">
              {(count === 1 ? look.one : look.many) ?? outcomeLabel(tag)}
            </p>
            {opens ? (
              <Link
                href={callsHref(tag)}
                className="flex items-center gap-0.5 text-body font-emphasis text-brand-strong after:absolute after:inset-0 hover:underline focus-visible:outline-none focus-visible:after:rounded-[0.9375rem] focus-visible:after:ring-2 focus-visible:after:ring-brand dark:text-brand-bright"
              >
                See the calls
                <ChevronRight aria-hidden className="size-4" />
              </Link>
            ) : (
              <p className="text-meta text-ink-muted">{shareText(count, people)} of people</p>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/** The cards' colours in turn: neighbours differ, and a colour says nothing about an answer. */
const TURNS: readonly Place[] = ["evening", "sunrise", "sea", "rose", "festival", "garden"];

export type Question = {
  key: string;
  title: string;
  answers: Answer[];
  /** People who gave none of the answers, and how that is said after their number. */
  silent: { count: number; words: string };
  /** What the card is of: how the call ended, or something the agent asked. */
  about: "ending" | "answer";
};

/** Each question the campaign asks, as a card that says the answer most people gave. */
export function AnswerCards({ questions }: { questions: readonly Question[] }) {
  return (
    <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
      {questions.map((question, at) => (
        <AnswerCard key={question.key} question={question} place={TURNS[at % TURNS.length]!} />
      ))}
    </div>
  );
}

/** Answers named under the bar before the rest wait behind a button. */
const NAMED = 4;

/** How strongly the answer at this place is drawn: each lighter than the one before it. */
const shade = (at: number): string =>
  at === 0 ? "var(--place)" : `color-mix(in srgb, var(--place) ${Math.max(22, 80 - at * 18)}%, var(--place-tint))`;

function AnswerCard({ question, place }: { question: Question; place: Place }) {
  const [all, setAll] = useState(false);
  const { said, leading, others } = standingOf(question.answers);
  const Icon = question.about === "ending" ? Flag : MessageCircle;
  const named = all || others.length <= NAMED + 1 ? others : others.slice(0, NAMED);
  const waiting = others.slice(named.length);
  const parts = [
    ...[...leading, ...named].map((answer, at) => ({ key: answer.key, count: answer.count, colour: shade(at) })),
    ...(waiting.length > 0
      ? [{ key: "", count: waiting.reduce((sum, answer) => sum + answer.count, 0), colour: "var(--chart-neutral)" }]
      : []),
  ];
  return (
    <section
      aria-label={question.title}
      data-place={place}
      className="flex min-w-0 flex-col rounded-[1.125rem] bg-(--place-tint) p-4 sm:p-4.5"
    >
      <h4 className="flex items-center gap-2.5 text-body font-semibold text-(--place)">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-surface">
          <Icon className="size-4.5" />
        </span>
        <span className="min-w-0 [overflow-wrap:anywhere]">{question.title}</span>
      </h4>
      <div className="mt-3 text-[1.25rem] leading-[1.6875rem] font-semibold text-ink">
        {leading.length > 0 ? (
          leading.map((answer) => (
            <p key={answer.key} className="[overflow-wrap:anywhere]">
              {answer.label}
            </p>
          ))
        ) : (
          <p>{said === 0 ? "No answer yet" : "No answer leads"}</p>
        )}
      </div>
      {leading.length > 0 ? <p className="mt-0.5 text-body text-ink-muted">{outOf(leading, said, question.about)}</p> : null}
      {said >= ENOUGH_TO_COMPARE ? (
        <div aria-hidden className="mt-3.5 flex h-2.5 gap-[3px] overflow-hidden rounded-full">
          {parts.map((part) => (
            <span key={part.key} className="min-w-2 rounded-[0.25rem]" style={{ flexGrow: part.count, flexBasis: 0, background: part.colour }} />
          ))}
        </div>
      ) : null}
      {others.length > 0 ? (
        <ul className="mt-2.5 flex flex-wrap items-baseline gap-x-4 gap-y-1 text-body text-ink">
          {named.map((answer, at) => (
            <li key={answer.key} className="flex min-w-0 items-baseline gap-1.5">
              <span aria-hidden className="size-2.5 shrink-0 rounded-[0.1875rem]" style={{ background: shade(leading.length + at) }} />
              <span className="min-w-0 [overflow-wrap:anywhere]">
                {answer.label} <span className="font-semibold tabular-nums">{formatCount(answer.count)}</span>
              </span>
            </li>
          ))}
          {waiting.length > 0 ? (
            <li>
              <button type="button" className={TEXT_ACTION} onClick={() => setAll(true)}>
                {formatCount(waiting.length)} more
              </button>
            </li>
          ) : null}
        </ul>
      ) : null}
      {question.silent.count > 0 ? (
        <p className="mt-auto pt-2.5 text-meta text-ink-muted">
          {formatCount(question.silent.count)} {question.silent.words}
        </p>
      ) : null}
    </section>
  );
}

function outOf(leading: readonly Answer[], said: number, about: Question["about"]): string {
  const count = formatCount(leading[0]!.count);
  const ending = about === "ending";
  if (said === 1) return ending ? "Only 1 person" : "Only 1 person said";
  if (leading.length > 1) return `${count} each, of ${ending ? `${formatCount(said)} people` : `the ${formatCount(said)} who said`}`;
  if (leading[0]!.count === said) return ending ? `All ${formatCount(said)} people` : `All ${formatCount(said)} who said`;
  return ending ? `${count} of ${formatCount(said)} people` : `${count} of the ${formatCount(said)} who said`;
}
