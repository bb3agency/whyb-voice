"use client";

/**
 * The answer box of one question, where its card stands: the one Knowledge works through
 * (`improvement/QuestionsToAnswer`), with its draft, its voice and its "Not something we answer".
 */

import { useEffect, useState } from "react";

import { AnswerForm, RemovedRow } from "@/components/improvement/QuestionsToAnswer";
import type { RemovedQuestion } from "@/components/improvement/useRemovedQuestions";
import { Drawer } from "@/components/console/drawer";
import { ProblemNotice, SECONDARY_BUTTON, Skeleton } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm } from "@/lib/api/session";
import { useTeachQuestions, type TeachQuestion } from "@/lib/api/teachQuestions";
import { scriptLang } from "@/lib/languageNames";

export function AnswerDrawer({ questionKey, onClose }: { questionKey: string; onClose: () => void }) {
  const { session } = useClientRealm();
  const questions = useTeachQuestions(session);
  const write = useWriteAccess(session, "kb:write", "answer this");
  const [removed, setRemoved] = useState<RemovedQuestion | null>(null);
  const [asked, setAsked] = useState<TeachQuestion | null>(null);
  const open = questions.data?.items.find((question) => question.key === questionKey) ?? null;
  if (open !== null && open !== asked) setAsked(open);
  // Answered, its question leaves the list and the box has nothing left to do.
  const answered = asked !== null && questions.data !== undefined && open === null && removed === null;
  useEffect(() => {
    if (answered) onClose();
  }, [answered, onClose]);
  return (
    <Drawer
      open
      onClose={onClose}
      title="Answer once for everyone"
      footer={removed ? <button type="button" className={SECONDARY_BUTTON} onClick={onClose}>Done</button> : undefined}
    >
      {removed ? (
        <ul>
          <RemovedRow removed={removed} canWrite={write.allowed} onReturned={() => setRemoved(null)} />
        </ul>
      ) : questions.isLoading ? (
        <Skeleton rows={3} label="Opening the question" />
      ) : !questions.data ? (
        <ProblemNotice what="The question did not load." error={questions.error} onRetry={() => void questions.refetch()} />
      ) : open === null ? (
        <p className="text-body text-ink-muted">That question is already answered.</p>
      ) : (
        <div className="space-y-4">
          <p className="text-heading text-ink [overflow-wrap:anywhere]">
            “<span lang={scriptLang(open.question)}>{open.question}</span>”
          </p>
          <AnswerForm
            question={open}
            canWrite={write.allowed}
            focusOnOpen
            onRemoved={(settled) => {
              if (settled.dismissed_at) setRemoved({ question: open, at: 0, dismissedAt: settled.dismissed_at });
            }}
            onClose={onClose}
          />
        </div>
      )}
    </Drawer>
  );
}
