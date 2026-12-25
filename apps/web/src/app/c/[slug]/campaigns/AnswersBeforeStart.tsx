"use client";

/**
 * The few answers callers will most need that nobody has given (D-1154), beside Start on a
 * campaign and under the script of an inbound line: worst first, one box and one button each.
 * They never hold anything back; the rest of the list is one link away. With nothing to answer,
 * or before that is known, there is no card: the list's own page says "All answered".
 */

import { CircleHelp } from "lucide-react";
import Link from "next/link";
import { useState } from "react";

import { TEXT_ACTION_SM } from "@/components/console/section";
import { QuestionRow, RemovedRow } from "@/components/improvement/QuestionsToAnswer";
import { useRemovedQuestions } from "@/components/improvement/useRemovedQuestions";
import { ProblemNotice, RestrictionNote } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { knowledgeQuestionsHref, useTeachQuestions } from "@/lib/api/teachQuestions";

import { FoldSection } from "./FoldSection";

/** A short list gets answered. */
const SHOWN = 3;

export function AnswersBeforeStart({ slug }: { slug: string }) {
  const { session, href } = useClientRealm();
  const questions = useTeachQuestions(session);
  const write = useWriteAccess(session, "kb:write", "answer these");
  const [held, setHeld] = useState<readonly string[]>([]);
  const removed = useRemovedQuestions();
  // A later read that fails keeps the list, and with it an answer being typed.
  if (!questions.data) {
    return questions.isError ? (
      <ProblemNotice what="What callers will ask did not load." error={questions.error} onRetry={() => void questions.refetch()} />
    ) : null;
  }
  // What set-up leaves open is the profile's to ask; these are what callers will ask.
  const asked = questions.data.items.filter((q) => q.why !== "setup");
  // A question on the card stays until it is answered: the list is ordered by how many callers
  // asked, so a call would otherwise push one off with its half-typed answer.
  const open = new Map(asked.map((q) => [q.key, q]));
  const keys = [...new Set([...held.filter((key) => open.has(key)), ...open.keys()])].slice(0, SHOWN);
  if (keys.join("\n") !== held.join("\n")) setHeld(keys);
  const shown = keys.flatMap((key) => open.get(key) ?? []);
  const total = questions.data.items.length;
  const rows = removed.rowsOf(shown, questions.data.items);
  if (rows.length === 0) return null;
  return (
    <FoldSection
      id="answers-before-start"
      title="Questions"
      tone="materials"
      icon={CircleHelp}
      value={`${total} to answer`}
      hint="What callers will ask, and nobody has answered yet. You can start without them."
    >
      {write.reason ? (
        <div className="pb-3">
          <RestrictionNote reason={write.reason} />
        </div>
      ) : null}
      <ul className="divide-y divide-line" aria-label="What callers will ask">
        {rows.map(({ question, removed: gone }, at) =>
          gone ? (
            <RemovedRow key={question.key} removed={gone} canWrite={write.allowed} onReturned={removed.onReturned} />
          ) : (
            <QuestionRow
              key={question.key}
              question={question}
              canWrite={write.allowed}
              startOpen={false}
              enterClass=""
              rowHeading="h3"
              returned={removed.returned === question.key}
              onRemoved={(settled) => removed.onRemoved(question, at, settled)}
            />
          ),
        )}
      </ul>
      {total > shown.length ? (
        <p className="pt-3">
          <Link href={href(knowledgeQuestionsHref(slug))} className={`${TEXT_ACTION_SM} -ml-2`}>
            See all {total} questions
          </Link>
        </p>
      ) : null}
    </FoldSection>
  );
}
