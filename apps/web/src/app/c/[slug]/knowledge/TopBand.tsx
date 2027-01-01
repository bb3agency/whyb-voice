"use client";

import { ChevronRight, CircleQuestionMark, Eye } from "lucide-react";
import Link from "next/link";
import { useId, useState } from "react";

import { CardName, LightBand, LightTile, TileFigure } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import { whyLine } from "@/components/improvement/QuestionsToAnswer";
import { PRIMARY_BUTTON, ProblemNotice, Skeleton, formatCount, formatCountOf } from "@/components/ui";
import type { BusinessProfile } from "@/lib/api/businessProfile";
import { useClientSession } from "@/lib/api/session";
import { useTeachQuestions } from "@/lib/api/teachQuestions";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { scriptLang } from "@/lib/languageNames";

import { AskLikeCaller } from "./AskLikeCaller";
import { CARD_END } from "./cards";
import type { Waiting } from "./SourceCards";
import { useSourceHref } from "./sourceActions";

/** What matters first: try it, answer what callers asked, and put right what waits. */
export function TopBand({
  profile,
  waiting,
  canWrite,
  onAnswer,
}: {
  profile: BusinessProfile | undefined;
  /** Undefined until everything it counts has been read; "failed" when some of it was not. */
  waiting: readonly Waiting[] | "failed" | undefined;
  canWrite: boolean;
  onAnswer: () => void;
}) {
  return (
    <LightBand light="garden" className="sm:grid-cols-2 @4xl:grid-cols-[1.12fr_1fr_1fr]">
      <div className="grid min-w-0 sm:col-span-2 @4xl:col-span-1">
        <AskLikeCaller profile={profile} />
      </div>
      <QuestionsTile canWrite={canWrite} onAnswer={onAnswer} />
      <WaitingTile waiting={waiting} canWrite={canWrite} />
    </LightBand>
  );
}

/** Questions named before the button to all of them. */
const NAMED = 2;

function QuestionsTile({ canWrite, onAnswer }: { canWrite: boolean; onAnswer: () => void }) {
  const questions = useTeachQuestions(useClientSession());
  const open = questions.data?.open_count ?? 0;
  return (
    <LightTile>
      <CardName icon={CircleQuestionMark} place="sunrise" heading="h2">
        Waiting for your answer
      </CardName>
      {!questions.data ? (
        <div className="mt-3">
          {questions.error ? (
            <ProblemNotice what="The questions did not load." error={questions.error} onRetry={() => void questions.refetch()} />
          ) : (
            <Skeleton rows={3} label="Loading the questions" />
          )}
        </div>
      ) : open === 0 ? (
        <TileFigure under="New questions from calls show up here.">All answered</TileFigure>
      ) : (
        <>
          <TileFigure under={canWrite ? "Answer once, every agent knows" : "The account owner can answer them."}>{formatCountOf(open, "question")}</TileFigure>
          <ul className="mt-2 divide-y divide-line">
            {questions.data.items.slice(0, NAMED).map((question) => (
              <li key={question.key} className="py-2.5">
                <p lang={scriptLang(question.question)} className="line-clamp-3 text-body font-semibold text-ink [overflow-wrap:anywhere]">
                  {question.question}
                </p>
                <p className="text-meta text-ink-muted">{`${whyLine(question)}${question.draft ? `. ${ASSISTANT_NAME} has a draft` : ""}`}</p>
              </li>
            ))}
          </ul>
          <div className={CARD_END}>
            <button type="button" className={PRIMARY_BUTTON} onClick={onAnswer}>
              {canWrite ? "Answer them" : "See them"}
            </button>
          </div>
        </>
      )}
    </LightTile>
  );
}

/** Things named before "See all". */
const LOOKS = 3;

function WaitingTile({ waiting, canWrite }: { waiting: readonly Waiting[] | "failed" | undefined; canWrite: boolean }) {
  const sourceHref = useSourceHref();
  const [all, setAll] = useState(false);
  const listId = useId();
  const list = Array.isArray(waiting) ? (waiting as readonly Waiting[]) : [];
  const shown = all ? list : list.slice(0, LOOKS);
  return (
    <LightTile>
      <CardName icon={Eye} place="festival" heading="h2">
        Needs a look
      </CardName>
      {waiting === undefined ? (
        <div className="mt-3">
          <Skeleton rows={3} label="Looking at your files" />
        </div>
      ) : waiting === "failed" ? (
        // The notice over the cards says which of them, with Try again.
        <TileFigure under="Some of your files did not load.">Not known</TileFigure>
      ) : list.length === 0 ? (
        <TileFigure under="No file or page waits for you.">Nothing</TileFigure>
      ) : (
        <>
          <TileFigure under={canWrite ? (list.length === 1 ? "It needs a word from you" : "Each needs a word from you") : "The account owner can settle them."}>
            {formatCountOf(list.length, "thing")}
          </TileFigure>
          <ul id={listId} aria-label="Needs a look" className="mt-2 divide-y divide-line">
            {shown.map(({ id, name, why, icon: Icon, place }) => (
              <li key={id}>
                <Link
                  href={sourceHref(id)}
                  data-place={place}
                  className="-mx-2 flex items-center gap-3 rounded-md px-2 py-2 hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
                >
                  <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-(--place-tint) text-(--place)">
                    <Icon className="size-4.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-body font-semibold text-ink [overflow-wrap:anywhere]">{name}</span>
                    <span className="block text-meta text-ink-muted">{why}</span>
                  </span>
                  <ChevronRight aria-hidden className="size-4.5 shrink-0 text-ink-muted" />
                </Link>
              </li>
            ))}
          </ul>
          {list.length > LOOKS ? (
            <div className="mt-auto pt-2">
              <button type="button" className={TEXT_ACTION} aria-expanded={all} aria-controls={listId} onClick={() => setAll(!all)}>
                {all ? "Show fewer" : `See all ${formatCount(list.length)}`}
                <ChevronRight aria-hidden className={`size-4 shrink-0 ${all ? "-rotate-90" : ""}`} />
              </button>
            </div>
          ) : null}
        </>
      )}
    </LightTile>
  );
}
