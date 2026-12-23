"use client";

import { useState } from "react";

import type { QuestionSettled, TeachQuestion } from "@/lib/api/teachQuestions";

/** A question somebody said is not theirs to answer, kept where it stood so it can come back. */
export type RemovedQuestion = {
  question: TeachQuestion;
  /** Its place on the screen when it was removed, other removed rows counted. */
  at: number;
  /** The server's name for this dismissal, sent back as it came to undo it. */
  dismissedAt: string;
};

export type QuestionRowOf =
  | { removed: null; question: TeachQuestion }
  | { removed: RemovedQuestion; question: TeachQuestion };

/**
 * The rows of a Questions to answer list: what the server says is open, with each question
 * removed on this screen still in its place, holding its Undo. A removed row goes once its
 * question is open again, whoever brought it back.
 */
export function useRemovedQuestions() {
  const [removed, setRemoved] = useState<readonly RemovedQuestion[]>([]);
  /** The question an Undo here brought back: its row takes the focus the Undo button had. */
  const [returned, setReturned] = useState<string | null>(null);

  return {
    returned,
    onReturned: setReturned,
    onRemoved: (question: TeachQuestion, at: number, settled: QuestionSettled) => {
      const { dismissed_at: dismissedAt } = settled;
      if (!dismissedAt) return;
      setRemoved((all) => [...all.filter((r) => r.question.key !== question.key), { question, at, dismissedAt }]);
    },
    /** `shown` with the removed rows in their places. `open` is every question still waiting. */
    rowsOf: (shown: readonly TeachQuestion[], open: readonly TeachQuestion[] = shown): QuestionRowOf[] => {
      const waiting = new Set(open.map((q) => q.key));
      const still = removed.filter((r) => !waiting.has(r.question.key));
      if (still.length !== removed.length) setRemoved(still);
      // A row kept for its half-typed answer gives way to the line that says it was removed.
      const rows: QuestionRowOf[] = shown
        .filter((question) => !still.some((r) => r.question.key === question.key))
        .map((question) => ({ removed: null, question }));
      for (const row of [...still].sort((a, b) => a.at - b.at)) {
        rows.splice(row.at, 0, { removed: row, question: row.question });
      }
      return rows;
    },
  };
}
