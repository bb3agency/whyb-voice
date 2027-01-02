"use client";

/**
 * WHAT WAITS FOR THE OWNER: a few cards on light, each true now and each with one button that does
 * what it says (`campaigns/improve_needs.py`, which ranks them). The count on the Improve tab is the
 * number of cards, from the same read.
 */

import Link from "next/link";
import { useState, type ReactNode } from "react";
import { CircleCheck, FileCheck2, Flame, MessageCircleQuestion, Phone, PhoneMissed, Sparkles, type LucideIcon } from "lucide-react";

import { LightBand, LightTile } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { PRIMARY_BUTTON_SM, ProblemNotice, Skeleton, formatCount, formatPhone } from "@/components/ui";
import { holderVersionsHref, useNeedsYou, type Need } from "@/lib/api/accountImprove";
import { useWriteAccess } from "@/lib/api/hooks";
import { useOwnWords } from "@/lib/api/ownWords";
import { useClientRealm } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { openAssistant } from "@/lib/copilot/launcher";
import { scriptLang } from "@/lib/languageNames";
import type { Place } from "@/lib/places";
import { shortWhen } from "@/lib/shortWhen";

import { AnswerDrawer } from "./AnswerDrawer";
import { SectionHead, namesWords, outOf } from "./shared";

export const NEEDS_TITLE = "Needs you";

export function NeedsYou({ slug }: { slug: string }) {
  const { session } = useClientRealm();
  const needs = useNeedsYou(session);
  const [all, setAll] = useState(false);
  const [answering, setAnswering] = useState<string | null>(null);
  const cards = needs.data?.cards ?? [];
  const shown = all ? cards : cards.slice(0, needs.data?.shown);
  const more = cards.length - shown.length;
  return (
    <section aria-label={NEEDS_TITLE} className="space-y-3">
      <SectionHead>{NEEDS_TITLE}</SectionHead>
      {needs.isLoading ? (
        <Skeleton rows={3} label="Looking for what needs you" />
      ) : !needs.data ? (
        <ProblemNotice what="What needs you did not load." error={needs.error} onRetry={() => void needs.refetch()} />
      ) : cards.length === 0 ? (
        <p className="flex items-center gap-2 text-body text-ink-muted">
          <CircleCheck aria-hidden className="size-4.5 shrink-0 text-brand" />
          Nothing needs you now.
        </p>
      ) : (
        <LightBand light="sunrise">
          {shown.map((need, at) => (
            <NeedTile key={`${need.kind}-${need.question?.key ?? need.holder?.id ?? need.number?.e164 ?? at}`} need={need} slug={slug} onAnswer={setAnswering} />
          ))}
        </LightBand>
      )}
      {more > 0 || (all && cards.length > (needs.data?.shown ?? 0)) ? (
        <button type="button" className={`${TEXT_ACTION} -mx-2`} aria-expanded={all} onClick={() => setAll(!all)}>
          {all ? "Show fewer" : `${formatCount(more)} more`}
        </button>
      ) : null}
      {answering !== null ? <AnswerDrawer questionKey={answering} onClose={() => setAnswering(null)} /> : null}
    </section>
  );
}

function Tile({ icon: Icon, place, title, sub, children }: { icon: LucideIcon; place: Place; title: string; sub: ReactNode; children: ReactNode }) {
  return (
    <LightTile>
      <div className="flex items-center gap-3.5">
        <span aria-hidden data-place={place} className="grid size-11 shrink-0 place-items-center rounded-xl bg-(--place-tint) text-(--place)">
          <Icon className="size-5.5" />
        </span>
        <div className="min-w-0 flex-1">
          <h3 className="text-body font-semibold text-ink [overflow-wrap:anywhere]">{title}</h3>
          <p className="line-clamp-2 text-meta text-ink-muted [overflow-wrap:anywhere]">{sub}</p>
        </div>
        {children}
      </div>
    </LightTile>
  );
}

const BUTTON = `${PRIMARY_BUTTON_SM} shrink-0`;

function NeedTile({ need, slug, onAnswer }: { need: Need; slug: string; onAnswer: (key: string) => void }) {
  const { session, href } = useClientRealm();
  const own = useOwnWords();
  const mayCall = useWriteAccess(session, "calls:place", "call them").allowed;
  const n = need.people;
  const count = formatCount(n);
  switch (need.kind) {
    case "ready": {
      const people = n === 1 ? own.person : own.people;
      const title = need.stage ? `${count} ${people} at ${need.stage}` : `${count} ${people} ${n === 1 ? "is" : "are"} ready`;
      return (
        <Tile icon={Flame} place="sunrise" title={title} sub={need.names.length > 0 ? namesWords(need.names, n) : "Waiting for you"}>
          <Link href={href(`/c/${slug}/leads?status=hot&waiting=true`)} className={BUTTON} aria-label={`${mayCall ? "Call them" : "See them"}: ${title}`}>
            {mayCall ? "Call them" : "See them"}
          </Link>
        </Tile>
      );
    }
    case "callbacks": {
      const title = n === 1 ? "1 call-back promised" : `${count} call-backs promised`;
      return (
        <Tile icon={Phone} place="sea" title={title} sub={need.now ? `Due since ${shortWhen(need.next_at)}` : `${n === 1 ? "Today" : "Next one"} at ${shortWhen(need.next_at)}`}>
          <Link href={href(`/c/${slug}/callbacks`)} className={BUTTON} aria-label={`See them: ${title}`}>
            See them
          </Link>
        </Tile>
      );
    }
    case "question": {
      const question = need.question;
      if (!question) return null;
      return (
        <Tile
          icon={MessageCircleQuestion}
          place="festival"
          // Counted by call: one person who rang three times is not three callers.
          title={n === 1 ? "1 caller asked this" : `Asked on ${count} calls`}
          sub={<>“<span lang={scriptLang(question.question)}>{question.question}</span>”</>}
        >
          <button type="button" className={BUTTON} aria-haspopup="dialog" aria-label={`Answer: ${question.question}`} onClick={() => onAnswer(question.key)}>
            Answer
          </button>
        </Tile>
      );
    }
    case "draft":
      if (!need.holder) return null;
      return (
        <Tile icon={FileCheck2} place="evening" title={`${ASSISTANT_NAME}'s fix is ready to check`} sub={`${need.holder.name}: ${need.mistake ?? ""}`}>
          <Link href={href(holderVersionsHref(slug, need.holder))} className={BUTTON} aria-label={`Check it: ${need.holder.name}`}>
            Check it
          </Link>
        </Tile>
      );
    case "pip_off":
      return (
        <Tile
          icon={Sparkles}
          place="evening"
          title={`${ASSISTANT_NAME} could fix ${need.mistakes === 1 ? "this" : `${formatCount(need.mistakes)} mistakes`}`}
          sub={need.mistake}
        >
          <button type="button" className={BUTTON} onClick={() => openAssistant()}>
            Turn on {ASSISTANT_NAME}
          </button>
        </Tile>
      );
    case "number": {
      const number = need.number;
      if (!number) return null;
      const phone = formatPhone(number.e164);
      return (
        <Tile
          icon={PhoneMissed}
          place="rose"
          title="Fewer people pick up"
          sub={`${phone}: ${outOf(number.recent_answered, number.recent_placed)} last week, ${outOf(number.baseline_answered, number.baseline_placed)} before`}
        >
          <Link href={href(`/c/${slug}/phone-number`)} className={BUTTON} aria-label={`Open your numbers: ${phone}`}>
            Open numbers
          </Link>
        </Tile>
      );
    }
    default:
      // A kind the server has learned since this page was loaded.
      return null;
  }
}
