"use client";

import { CircleCheck, MessageCircle, Phone, PhoneIncoming, Sparkles, Store, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState } from "react";

import { CardName, LightBand, LightTile } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { ProblemNotice, RestrictionNote, SECONDARY_BUTTON, Skeleton } from "@/components/ui";
import { ShowAll } from "@/components/showAll";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import type { QuestionSettled, TeachQuestion } from "@/lib/api/teachQuestions";
import { scriptLang } from "@/lib/languageNames";
import type { Place } from "@/lib/places";

import { AnswerForm, RemovedRow, answerWord, useQuestionList, whyLine } from "./QuestionsToAnswer";

/** The first one, open to answer, and two rows of two under it. */
const FIRST_SHOWN = 5;

/** What asked it, by a colour and a sign as well as its line. */
const WHO: Record<TeachQuestion["why"], { icon: LucideIcon; place: Place }> = {
  callers: { icon: Phone, place: "sea" },
  likely: { icon: Sparkles, place: "evening" },
  practice: { icon: MessageCircle, place: "festival" },
  setup: { icon: Store, place: "rose" },
};

/**
 * EVERY QUESTION THE AGENTS NEED ANSWERED (D-893), on Knowledge: the first one open and ready, the next
 * ones as cards that open where they stand. The same questions, form and Undo as an agent's own list
 * (`QuestionsToAnswer`).
 */
export function QuestionsPage({ focus = null }: { /** A question key to open first (from a link). */ focus?: string | null }) {
  const write = useWriteAccess(useClientSession(), "kb:write", "answer these");
  const { questions, rows, removed, enter, hold, all, setAll, focusMissing } = useQuestionList({ focus, firstShown: FIRST_SHOWN });
  const listId = useId();
  // The one that stands open stays there until it is settled: a question asked more meanwhile does not
  // push it away. The next to take its place is never one being answered on its own card.
  const [lead, setLead] = useState<string | null>(focus);
  const [openCards, setOpenCards] = useState<ReadonlySet<string>>(new Set());
  const waiting = rows.filter((row) => row.removed === null);
  const first =
    waiting.find((row) => row.question.key === lead) ??
    waiting.find((row) => !openCards.has(row.question.key) && row.question.key !== removed.returned);
  const firstKey = first?.question.key ?? null;
  useEffect(() => {
    if (firstKey !== null) setLead(firstKey);
  }, [firstKey]);

  if (questions.isLoading) {
    return (
      <LightBand light="sunrise">
        <LightTile>
          <Skeleton rows={4} label="Loading the questions to answer" />
        </LightTile>
      </LightBand>
    );
  }
  // A later read that fails keeps the list, and with it an answer being typed.
  if (!questions.data) {
    return (
      <ProblemNotice
        what="The questions to answer did not load."
        error={questions.error ?? new Error("Nothing came back.")}
        onRetry={() => void questions.refetch()}
      />
    );
  }

  const { items } = questions.data;
  // Two asked as often, or one asked once, are not the most asked.
  const [top, next] = items;
  const mostAsked = top?.why === "callers" && top.callers > (next?.why === "callers" ? next.callers : 1) ? top.key : null;
  const settled = (question: TeachQuestion) => (done: QuestionSettled) => removed.onRemoved(question, rows.findIndex((row) => row.question.key === question.key), done);
  const rest = rows.filter((row) => row.question.key !== firstKey);
  return (
    <div className="space-y-3">
      {items.length > 0 ? (
        <div className="mb-4">
          <h2 className="text-title text-ink">Answer once, every agent knows it</h2>
          <p className="text-body text-ink-muted">From the next call. The most asked comes first.</p>
        </div>
      ) : null}
      {questions.error ? (
        <ProblemNotice what="The newest questions did not load." error={questions.error} onRetry={() => void questions.refetch()} />
      ) : null}
      <RestrictionNote reason={write.reason} />
      {focusMissing ? (
        <p role="status" className="text-body text-ink-muted">
          That question is already answered.
        </p>
      ) : null}

      {first ? (
        <LeadQuestion
          key={first.question.key}
          question={first.question}
          most={first.question.key === mostAsked}
          // Brought back by an Undo, it takes the focus the Undo button had.
          named={first.question.key === focus || first.question.key === removed.returned}
          canWrite={write.allowed}
          onRemoved={settled(first.question)}
          onTyped={(on) => hold(first.question.key, on)}
        />
      ) : null}

      {rest.length > 0 ? (
        <section aria-label="The next ones">
          {first ? <h2 className="mb-3 mt-6 text-heading text-ink">The next ones</h2> : null}
          <ul id={listId} aria-label="Questions to answer" className="grid grid-cols-1 items-stretch gap-3 md:grid-cols-2">
            {rest.map(({ question, removed: gone }) =>
              gone ? (
                <RemovedRow
                  key={question.key}
                  removed={gone}
                  canWrite={write.allowed}
                  onReturned={removed.onReturned}
                  className="rounded-[1.125rem] border border-line bg-surface px-4 py-3 md:col-span-2"
                />
              ) : (
                <QuestionCard
                  key={question.key}
                  question={question}
                  canWrite={write.allowed}
                  enterClass={enter(question.key)}
                  returned={removed.returned === question.key}
                  onRemoved={settled(question)}
                  onTyped={(on) => hold(question.key, on)}
                  onOpen={(open) =>
                    setOpenCards((was) => {
                      const now = new Set(was);
                      if (open) now.add(question.key);
                      else now.delete(question.key);
                      return now;
                    })
                  }
                />
              ),
            )}
          </ul>
        </section>
      ) : null}
      {items.length > FIRST_SHOWN ? <ShowAll count={items.length} shown={FIRST_SHOWN} all={all} onChange={setAll} listId={listId} /> : null}

      {items.length === 0 ? (
        <div data-place="green" className="flex items-center gap-3 rounded-[1.125rem] border border-line bg-surface p-4 sm:p-4.5">
          <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-(--place-tint) text-(--place)">
            <CircleCheck className="size-4.5" />
          </span>
          <div>
            <p className="text-body font-semibold text-ink">All answered</p>
            <p className="text-body text-ink-muted">New questions from calls show up here.</p>
          </div>
        </div>
      ) : null}
    </div>
  );
}

function OpenCall({ id }: { id: string | null }) {
  const { session, href } = useClientRealm();
  if (!id) return null;
  return (
    <Link href={href(`/c/${session.orgSlug}/calls/${id}`)} className={TEXT_ACTION}>
      Open the call
    </Link>
  );
}

/** What one caller said, where it is not the question itself. */
function Said({ question }: { question: TeachQuestion }) {
  if (!question.example || question.example === question.question) return null;
  return (
    <figure className="mt-3.5">
      <blockquote lang={scriptLang(question.example)} className="w-fit max-w-full rounded-2xl rounded-bl-md bg-surface-muted px-3.5 py-2 text-body text-ink [overflow-wrap:anywhere]">
        {question.example}
      </blockquote>
      <figcaption className="mt-1 text-meta text-ink-muted">What one caller said</figcaption>
    </figure>
  );
}

function LeadQuestion({
  question,
  most,
  named,
  canWrite,
  onRemoved,
  onTyped,
}: {
  question: TeachQuestion;
  /** Callers asked it more than any other. */
  most: boolean;
  /** A link named it or an Undo brought it back, so it takes the focus. */
  named: boolean;
  canWrite: boolean;
  onRemoved: (settled: QuestionSettled) => void;
  onTyped: (on: boolean) => void;
}) {
  const box = useRef<HTMLDivElement>(null);
  // Once open, it stays through a moment when the permission could not be read again.
  const [opened, setOpened] = useState(canWrite);
  if (canWrite && !opened) setOpened(true);
  useEffect(() => {
    if (named) box.current?.scrollIntoView?.({ block: "center" });
  }, [named]);
  return (
    <div ref={box}>
      <LightBand light="sunrise" className={opened ? "md:grid-cols-[1fr_1.25fr]" : ""}>
        <LightTile>
          <CardName icon={question.why === "callers" ? PhoneIncoming : WHO[question.why].icon} place="sunrise" heading="h3">
            {most ? "Asked most" : whyLine(question)}
          </CardName>
          <p lang={scriptLang(question.question)} className="mt-3 text-title text-ink [overflow-wrap:anywhere]">
            {question.question}
          </p>
          <Said question={question} />
          <div className="mt-auto flex flex-wrap items-center gap-x-5 gap-y-1 pt-4">
            {most ? <span className="text-body text-ink">{whyLine(question)}</span> : null}
            <OpenCall id={question.latest_call_id} />
          </div>
        </LightTile>
        {opened ? (
          <LightTile>
            <AnswerForm question={question} canWrite={canWrite} focusOnOpen={named} onRemoved={onRemoved} onTyped={onTyped} />
          </LightTile>
        ) : null}
      </LightBand>
    </div>
  );
}

function QuestionCard({
  question,
  canWrite,
  enterClass,
  returned,
  onRemoved,
  onTyped,
  onOpen,
}: {
  question: TeachQuestion;
  canWrite: boolean;
  enterClass: string;
  /** An Undo just brought it back: Answer takes the focus the Undo button had. */
  returned: boolean;
  onRemoved: (settled: QuestionSettled) => void;
  onTyped: (on: boolean) => void;
  /** Told while its form is open, so it is not moved into the first one's place. */
  onOpen: (open: boolean) => void;
}) {
  const [open, setOpen] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  const [closed, setClosed] = useState(false);
  const formId = useId();
  const { icon: Icon, place } = WHO[question.why];
  const change = (next: boolean) => {
    setOpen(next);
    setClosed(!next);
    onOpen(next);
  };
  // Cancel unmounts the form that held the focus; it goes back to the button that opened it.
  useEffect(() => {
    if (closed && !open) button.current?.focus();
  }, [closed, open]);
  const [cameBack] = useState(returned);
  useEffect(() => {
    // Only while the focus is lost: somebody who moved on meanwhile is left where they are.
    if (cameBack && document.activeElement === document.body) button.current?.focus();
  }, [cameBack]);
  return (
    <li data-place={place} className={`flex min-w-0 flex-col rounded-[1.125rem] bg-(--place-tint) p-4 ${open ? "md:col-span-2" : ""} ${enterClass}`}>
      <div className="flex items-start gap-3">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-surface text-(--place)">
          <Icon className="size-4.5" />
        </span>
        <div className="min-w-0">
          <h3 lang={scriptLang(question.question)} className="text-body font-semibold text-ink [overflow-wrap:anywhere]">
            {question.question}
          </h3>
          <p className="text-meta text-ink-muted">{whyLine(question)}</p>
        </div>
      </div>
      {open ? (
        <div id={formId} className="mt-3 rounded-xl bg-surface p-4">
          <AnswerForm question={question} canWrite={canWrite} focusOnOpen onRemoved={onRemoved} onTyped={onTyped} onClose={() => change(false)} />
          <Said question={question} />
        </div>
      ) : null}
      <div className="mt-auto flex flex-wrap items-center gap-x-4 gap-y-2 pt-3.5 empty:hidden">
        {canWrite && !open ? (
          <button ref={button} type="button" className={SECONDARY_BUTTON} aria-expanded={false} aria-controls={formId} aria-label={`${answerWord(question)}: ${question.question}`} onClick={() => change(true)}>
            {answerWord(question)}
          </button>
        ) : null}
        <OpenCall id={question.latest_call_id} />
      </div>
    </li>
  );
}
