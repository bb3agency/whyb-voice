"use client";

/**
 * KNOWLEDGE GAPS ACROSS EVERYTHING: what callers asked that no agent could answer, across
 * every agent, campaign and line, most asked first (`teach/questions.py`, the list "Knowledge" works through). "Teach an answer" opens that question there, where one answer
 * becomes a fact every agent gives on its next call.
 */

import Link from "next/link";
import { MessageCircleQuestion } from "lucide-react";

import { NOT_LOADED } from "@/app/c/[slug]/campaigns/FoldSection";
import { ActionRow, ActionRows } from "@/components/console/actionRow";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { ProblemNotice, SECONDARY_BUTTON_SM, Skeleton, formatCount } from "@/components/ui";
import { useClientRealm } from "@/lib/api/session";
import { knowledgeQuestionsHref, useTeachQuestions } from "@/lib/api/teachQuestions";

import { AccountRow, Quiet, type AccountCardProps, type RowSays } from "./shared";

export const GAPS_TITLE = "Open questions";
/** The most asked shown here; the rest are in Knowledge. */
const SHOWN = 5;

export function KnowledgeGapsCard({ slug }: AccountCardProps) {
  const { session, href } = useClientRealm();
  const questions = useTeachQuestions(session);
  const asked = (questions.data?.items ?? []).filter((q) => q.why === "callers");
  const says: RowSays = !questions.data
    ? { value: questions.isLoading ? null : NOT_LOADED() }
    : asked[0]
      ? { value: asked[0].question, chip: { tone: "warn", words: `${formatCount(asked.length)} to answer` } }
      : { value: "None open", done: true };
  return (
    <AccountRow
      id="improve-questions"
      tone="task"
      icon={MessageCircleQuestion}
      says={says}
      title={GAPS_TITLE}
      hint="What callers asked and no agent could answer. Answer once for all of them."
      info="An answer becomes a fact every agent gives on its next call."
    >
      {questions.isLoading ? (
        <Skeleton rows={3} label="Reading what callers asked" />
      ) : !questions.data ? (
        <ProblemNotice what="Your callers' questions did not load." error={questions.error} onRetry={() => void questions.refetch()} />
      ) : asked.length === 0 ? (
        <Quiet>Your agents had an answer for everything callers asked.</Quiet>
      ) : (
        <ActionRows label={GAPS_TITLE}>
          {asked.slice(0, SHOWN).map((q) => (
            <ActionRow
              key={q.key}
              title={q.question}
              detail={
                <>
                  Asked on {formatCount(q.callers)} {q.callers === 1 ? "call" : "calls"}
                  {q.agent_ids.length > 1 ? ` to ${formatCount(q.agent_ids.length)} agents` : ""}
                </>
              }
              action={
                <Link
                  href={href(knowledgeQuestionsHref(slug, q.key))}
                  className={SECONDARY_BUTTON_SM}
                  aria-label={`Teach an answer: ${q.question}`}
                >
                  Teach an answer
                </Link>
              }
            />
          ))}
        </ActionRows>
      )}
      <Link
        href={href(asked.length > SHOWN ? knowledgeQuestionsHref(slug) : `/c/${slug}/knowledge`)}
        className={`${TEXT_ACTION_SM} -mx-2 -mb-1.5 mt-2 touch:-mb-3`}
      >
        {asked.length > SHOWN ? `See all ${formatCount(asked.length)} questions` : "Knowledge"}
      </Link>
    </AccountRow>
  );
}
