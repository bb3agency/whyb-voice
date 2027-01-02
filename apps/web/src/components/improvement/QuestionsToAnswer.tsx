"use client";

import Link from "next/link";
import { useCallback, useEffect, useId, useRef, useState } from "react";
import { CheckCircle2, Phone } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { Section, TEXT_ACTION_SM } from "@/components/console/section";
import { useFormValidation } from "@/components/formValidation";
import { useEnterClass } from "@/components/live/arrivals";
import {
  FIELD,
  FIELD_HINT,
  ProblemNotice,
  RestrictionNote,
  SECONDARY_BUTTON_SM,
  Skeleton,
  formatCount,
} from "@/components/ui";
import { PipMark } from "@/components/illustration/pip";
import { VoiceButton } from "@/components/voiceButton";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientRealm, useClientSession } from "@/lib/api/session";
import {
  useAnswerQuestion,
  useDismissQuestion,
  useTeachQuestions,
  useUndoDismissQuestion,
  type QuestionSettled,
  type TeachQuestion,
} from "@/lib/api/teachQuestions";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import { useHeldRows } from "@/lib/useHeldRows";
import { useDirtyReport, useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { ShowAll } from "@/components/showAll";
import { scriptLang } from "@/lib/languageNames";

import { useRemovedQuestions, type RemovedQuestion } from "./useRemovedQuestions";
import { useVoiceWords } from "./useVoiceWords";
import { ANSWER_ALONE, ANSWER_HOW } from "./answerHow";

/** Rows before "Show all": under this list stand Try it, the agent's mistakes and its tests. */
const FIRST_SHOWN = 3;

/** How answering works, in one line. */
export const ANSWER_ONCE = "Answer once, and every agent knows it from the next call.";

/**
 * What both faces of the list hold: the questions, the most asked first, with one being answered kept in
 * its place, and each one removed here leaving its line.
 */
export function useQuestionList({ agentId, focus, firstShown }: { agentId?: string; focus: string | null; firstShown: number }) {
  const questions = useTeachQuestions(useClientSession(), agentId);
  const removed = useRemovedQuestions();
  const enter = useEnterClass(questions.data ? questions.data.items.map((q) => q.key) : null);
  const [all, setAll] = useState(false);
  // The most asked come first; the one a link named is shown wherever it stands.
  const firstOnes = questions.data?.items.filter((q, at) => all || at < firstShown || q.key === focus);
  // Answered by somebody else meanwhile, or no longer among the first, a question leaves the list;
  // not while an answer to it is being typed here.
  const answering = useHeldRows(firstOnes, (q) => q.key);
  const rows = questions.data ? removed.rowsOf(answering.rows, questions.data.items) : [];
  return {
    questions,
    rows,
    removed,
    enter,
    hold: answering.hold,
    all,
    setAll,
    focusMissing: focus !== null && !rows.some((row) => row.question.key === focus),
  };
}

/**
 * QUESTIONS TO ANSWER (D-893, PIP-AGENT-PLAN §5), on an agent's own page: what its callers asked that
 * nobody knew, most asked first. Each row opens to answer it in place: keep the draft Pip wrote from
 * the business's own words (named beside it), edit it, type or say an answer, or mark it "Not
 * something we answer". Saving makes it a fact every agent uses on its next call. A question
 * removed that way leaves a line in its place with its Undo, until the page is left.
 *
 * Every "Add prices"-style link lands on a list with `focus` set, so the question it named is
 * open and ready to answer rather than a blank page. The whole account's are `QuestionsPage`.
 */
export function QuestionsToAnswer({
  agentId,
  focus = null,
  headingLevel = 3,
}: {
  /** One agent's callers' questions; the account's practice and setup questions too. */
  agentId?: string;
  /** A question key to open first (from a link). */
  focus?: string | null;
  headingLevel?: 2 | 3;
}) {
  const write = useWriteAccess(useClientSession(), "kb:write", "answer these");
  const { questions, rows, removed, enter, hold, all, setAll, focusMissing } = useQuestionList({ agentId, focus, firstShown: FIRST_SHOWN });
  const title = "Questions to answer";
  const listId = useId();

  if (questions.isLoading) {
    return (
      <Section panel title={title} headingLevel={headingLevel}>
        <Skeleton rows={3} label="Loading the questions to answer" />
      </Section>
    );
  }
  // A later read that fails keeps the list, and with it an answer being typed.
  if (!questions.data) {
    return (
      <Section panel title={title} headingLevel={headingLevel}>
        <ProblemNotice
          what="The questions to answer did not load."
          error={questions.error ?? new Error("Nothing came back.")}
          onRetry={() => void questions.refetch()}
        />
      </Section>
    );
  }

  const { items, open_count } = questions.data;
  return (
    <Section
      panel
      title={open_count > 0 ? `${formatCount(open_count)} ${open_count === 1 ? "question" : "questions"} to answer` : title}
      headingLevel={headingLevel}
      info={items.length > 0 ? <p>{ANSWER_ONCE}</p> : undefined}
    >
      {questions.error ? (
        <div className="pb-3">
          <ProblemNotice what="The newest questions did not load." error={questions.error} onRetry={() => void questions.refetch()} />
        </div>
      ) : null}
      {write.reason ? (
        <div className="pb-3">
          <RestrictionNote reason={write.reason} />
        </div>
      ) : null}
      {focusMissing ? (
        <p role="status" className="pb-3 text-meta text-ink-muted">
          That question is already answered.
        </p>
      ) : null}
      {rows.length > 0 ? (
        <ul id={listId} className="divide-y divide-line" aria-label={title}>
          {rows.map(({ question, removed: gone }, at) =>
            gone ? (
              <RemovedRow key={question.key} removed={gone} canWrite={write.allowed} onReturned={removed.onReturned} />
            ) : (
              <QuestionRow
                key={question.key}
                question={question}
                canWrite={write.allowed}
                startOpen={question.key === focus && removed.returned !== question.key}
                enterClass={enter(question.key)}
                rowHeading={headingLevel === 3 ? "h4" : "h3"}
                returned={removed.returned === question.key}
                onRemoved={(settled) => removed.onRemoved(question, at, settled)}
                onTyped={(on) => hold(question.key, on)}
              />
            ),
          )}
        </ul>
      ) : null}
      {items.length > FIRST_SHOWN ? (
        <div className="-mb-2 pt-1.5 touch:-mb-3">
          <ShowAll count={items.length} shown={FIRST_SHOWN} all={all} onChange={setAll} listId={listId} />
        </div>
      ) : null}
      {items.length === 0 ? (
        <p className={`flex items-center gap-2 text-body text-ink-muted ${rows.length > 0 ? "pt-3.5" : ""}`}>
          <CheckCircle2 aria-hidden className="h-4 w-4 shrink-0 text-brand-strong" />
          <span>
            <span className="font-semibold text-ink">All answered.</span> New questions from
            calls show up here.
          </span>
        </p>
      ) : null}
    </Section>
  );
}

/** Why it is asked, in one line. */
export function whyLine(question: TeachQuestion): string {
  if (question.why === "callers") {
    return question.callers === 1 ? "Asked on 1 call" : `Asked on ${formatCount(question.callers)} calls`;
  }
  if (question.why === "likely") return "Callers are likely to ask this";
  return question.why === "practice" ? "Practice callers ask this" : "Your setup leaves this open";
}

/** What the button that opens its form says. */
export const answerWord = (question: TeachQuestion) => (question.draft ? "Look at the draft" : "Answer");

/** Where a question stood that was just said to be nobody's to answer, with the way back. */
export function RemovedRow({
  removed: { question, dismissedAt },
  canWrite,
  onReturned,
  className = "py-3.5 first:pt-0 last:pb-0",
}: {
  removed: RemovedQuestion;
  canWrite: boolean;
  onReturned: (key: string) => void;
  /** Its room in a list of rows, or a card of its own. */
  className?: string;
}) {
  const session = useClientSession();
  const undo = useUndoDismissQuestion(session, onReturned);
  const feedback = useActionFeedback(undo, { errorDisplay: "inline" });
  const saidId = useId();
  const undoRef = useRef<HTMLButtonElement>(null);
  // The form that held the focus is gone. Undo takes it and is described by the line beside it,
  // so what happened is read out without a second announcement.
  useEffect(() => undoRef.current?.focus(), []);

  return (
    <li className={className}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <p id={saidId} className="min-w-0 flex-1 text-meta text-ink-muted [overflow-wrap:anywhere]">
          <span className="font-semibold text-ink">Removed from the list.</span> {question.question}
        </p>
        <ActionButton
          ref={undoRef}
          variant="secondary-sm"
          status={feedback.status}
          pendingLabel="Undoing…"
          successLabel="Undone"
          disabled={!canWrite}
          aria-describedby={saidId}
          onClick={() => feedback.run({ key: question.key, dismissedAt })}
        >
          Undo
        </ActionButton>
      </div>
      {undo.error ? (
        <div className="mt-2">
          <ProblemNotice error={undo.error} />
        </div>
      ) : null}
    </li>
  );
}

export function QuestionRow({
  question,
  canWrite,
  startOpen,
  enterClass,
  rowHeading: RowHeading,
  returned = false,
  onRemoved,
  onTyped,
}: {
  question: TeachQuestion;
  canWrite: boolean;
  startOpen: boolean;
  enterClass: string;
  rowHeading: "h3" | "h4";
  /** An Undo just brought it back: Answer takes the focus the Undo button had. */
  returned?: boolean;
  /** It was removed from the list, and this is what takes that back. */
  onRemoved: (settled: QuestionSettled) => void;
  /** Told while its form holds words not sent, so the list keeps the row (`useHeldRows`). */
  onTyped?: (on: boolean) => void;
}) {
  const session = useClientSession();
  const { href } = useClientRealm();
  const [open, setOpen] = useState(startOpen);
  const [opened, setOpened] = useState(false);
  if (canWrite && open && !opened) setOpened(true);
  const rowRef = useRef<HTMLLIElement>(null);
  const answerRef = useRef<HTMLButtonElement>(null);
  // Cancel unmounts the form that held focus; it goes back to the button that opened it.
  const [cancelled, setCancelled] = useState(false);
  const panelId = useId();

  useEffect(() => {
    if (cancelled && !open) answerRef.current?.focus();
  }, [cancelled, open]);

  const [cameBack] = useState(returned);
  useEffect(() => {
    // Only while the focus is lost: somebody who moved on meanwhile is left where they are.
    if (cameBack && document.activeElement === document.body) answerRef.current?.focus();
  }, [cameBack]);

  useEffect(() => {
    if (!startOpen) return;
    rowRef.current?.scrollIntoView?.({ block: "center" });
  }, [startOpen]);

  return (
    <li ref={rowRef} className={`py-3.5 first:pt-0 last:pb-0 ${enterClass}`}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <div className="min-w-0 flex-1">
          <RowHeading className="text-body font-semibold text-ink [overflow-wrap:anywhere]">
            <span lang={scriptLang(question.question)}>{question.question}</span>
          </RowHeading>
          {/* A flex row, not a " · " in running text: on a phone the link wraps to its own
              line and a trailing dot was left hanging after the reason. */}
          <p className="mt-1 flex flex-wrap items-center gap-x-3 text-meta text-ink-muted">
            <span className="inline-flex items-center gap-1.5">
              {question.why === "callers" ? <Phone aria-hidden className="h-3.5 w-3.5 text-ink-faint" /> : null}
              {whyLine(question)}
            </span>
            {question.latest_call_id ? (
              <Link
                href={href(`/c/${session.orgSlug}/calls/${question.latest_call_id}`)}
                // Its padding hangs out, so on a line of its own its words start with the rest.
                className={`${TEXT_ACTION_SM} -mx-2 -my-2 touch:-my-3`}
              >
                Open the call
              </Link>
            ) : null}
          </p>
        </div>
        {canWrite && !open ? (
          <button
            ref={answerRef}
            type="button"
            className={SECONDARY_BUTTON_SM}
            aria-expanded={false}
            aria-controls={panelId}
            aria-label={`${answerWord(question)}: ${question.question}`}
            onClick={() => {
              setCancelled(false);
              setOpen(true);
            }}
          >
            {answerWord(question)}
          </button>
        ) : null}
      </div>
      {/* Opened, it stays through a moment when the permission could not be re-read. */}
      {open && (canWrite || opened) ? (
        <div id={panelId} className="mt-3 rounded-card bg-surface-muted p-3.5 sm:p-4">
          {question.example && question.example !== question.question ? (
            <p className="mb-3 text-meta text-ink-muted [overflow-wrap:anywhere]">
              The caller said: “<span lang={scriptLang(question.example)}>{question.example}</span>”
            </p>
          ) : null}
          <AnswerForm
            question={question}
            canWrite={canWrite}
            focusOnOpen
            onRemoved={onRemoved}
            onTyped={onTyped}
            onClose={() => {
              setOpen(false);
              setCancelled(true);
            }}
          />
        </div>
      ) : null}
    </li>
  );
}

/** The answer to one question, or the reason nobody needs one. */
export function AnswerForm({
  question,
  canWrite,
  focusOnOpen,
  onRemoved,
  onTyped,
  onClose,
}: {
  question: TeachQuestion;
  canWrite: boolean;
  focusOnOpen: boolean;
  onRemoved: (settled: QuestionSettled) => void;
  onTyped?: (on: boolean) => void;
  /** Puts it away again; absent where it stands open. */
  onClose?: () => void;
}) {
  const session = useClientSession();
  const answer = useAnswerQuestion(session);
  const dismiss = useDismissQuestion(session, onRemoved);
  const answerFeedback = useActionFeedback(answer, {
    errorDisplay: "inline",
    successToast: "Answer saved",
    successDescription: "Your agents use it from their next call.",
  });
  // Said by the line that takes the row's place, which also holds the Undo.
  const dismissFeedback = useActionFeedback(dismiss, { errorDisplay: "inline" });
  const [text, setText] = useState(question.draft ?? "");
  const [dismissing, setDismissing] = useState(false);
  const [reason, setReason] = useState("");
  const boxRef = useRef<HTMLTextAreaElement>(null);
  const reasonRef = useRef<HTMLInputElement>(null);
  const inputId = useId();
  const reasonId = useId();
  const valid = useFormValidation();
  const field = valid.field("answer", "Write the answer, or say it.");

  useEffect(() => {
    if (focusOnOpen) boxRef.current?.focus();
  }, [focusOnOpen]);

  useEffect(() => {
    if (dismissing) reasonRef.current?.focus();
  }, [dismissing]);

  // A draft written while the form was open fills an empty box, never one being typed in.
  useEffect(() => {
    if (question.draft) setText((current) => current || (question.draft ?? ""));
  }, [question.draft]);

  const voice = useVoiceWords(
    session,
    useCallback((heard: string) => {
      setText((current) => [current.trim(), heard].filter(Boolean).join(" "));
      boxRef.current?.focus();
    }, []),
  );
  const typed = !answer.isSuccess && !dismiss.isSuccess && (text !== (question.draft ?? "") || reason.trim() !== "");
  useUnsavedGuard(typed);
  useDirtyReport(typed, onTyped);
  const onKeep = () => {
    setDismissing(false);
    // After the answer is drawn again; a hidden box takes no focus.
    requestAnimationFrame(() => boxRef.current?.focus());
  };
  const busy = answer.isPending || dismiss.isPending || voice.listening;
  const keepsDraft = question.draft !== null && text.trim() === question.draft;

  return (
    <div>
      {/* One form at a time: the reason takes the answer's place, and what was typed is kept. */}
      <form
        noValidate
        hidden={dismissing}
        className="space-y-2"
        onSubmit={valid.onSubmit(() => answerFeedback.run({ key: question.key, answer: text.trim() }))}
      >
        <label htmlFor={inputId} className="sr-only">
          Your answer to: {question.question}
        </label>
        {/* The label names the question, for whoever cannot see it above. */}
        <p aria-hidden className="flex items-center gap-2 text-body font-semibold text-ink">
          {keepsDraft ? <PipMark size={18} className="shrink-0" /> : null}
          {keepsDraft ? "Is this right?" : "What should your agents say?"}
        </p>
        <textarea
          {...field}
          required
          id={inputId}
          ref={(node) => {
            field.ref(node);
            boxRef.current = node;
          }}
          rows={3}
          maxLength={500}
          value={text}
          disabled={busy}
          onChange={(event) => setText(event.target.value)}
          placeholder={question.question_kept ? "The facts, in your own words" : "Like: We are open till nine on Sundays"}
          aria-describedby={`${inputId}-how`}
          // Grows with its words, so a drafted answer is read whole before it is kept.
          className={`${FIELD} field-sizing-content min-h-20 mt-0 bg-surface`}
        />
        {valid.error("answer")}
        <p id={`${inputId}-how`} className={FIELD_HINT}>
          {question.question_kept ? null : `${ANSWER_ALONE} `}
          {ANSWER_HOW}
        </p>
        {question.draft && question.draft_source_label ? (
          <p className={FIELD_HINT}>
            {ASSISTANT_NAME} wrote it from {question.draft_source_label}.
          </p>
        ) : question.drafting ? (
          <p role="status" className={FIELD_HINT}>
            <span className="text-shimmer">{ASSISTANT_NAME} is drafting an answer…</span>
          </p>
        ) : null}
        {voice.error ? <ProblemNotice error={voice.error} /> : null}
        {voice.failure ? (
          <p role="alert" className="text-body text-ink">
            {voice.failure}
          </p>
        ) : null}
        <div className="flex flex-wrap items-center gap-2">
          <ActionButton
            type="submit"
            variant="primary-sm"
            status={answerFeedback.status}
            pendingLabel="Saving…"
            successLabel="Saved"
            disabled={busy || !canWrite || text.trim() === ""}
          >
            {keepsDraft ? "Yes, use this" : "Save answer"}
          </ActionButton>
          <VoiceButton
            small
            disabled={busy}
            onRecorded={voice.record}
            onTypeInstead={() => boxRef.current?.focus()}
            why="Say the answer. Your browser will ask to use the microphone; choose Allow."
          />
          {voice.listening ? (
            <span role="status" className="text-meta text-ink-muted">
              <span className="text-shimmer">Listening…</span>
            </span>
          ) : null}
          <span className="flex flex-wrap items-center gap-x-5 sm:ml-auto">
            <ActionButton variant="text" onClick={() => setDismissing(true)} disabled={busy}>
              Not something we answer
            </ActionButton>
            {onClose ? (
              <ActionButton variant="text" onClick={onClose} disabled={busy}>
                Cancel
              </ActionButton>
            ) : null}
          </span>
        </div>
        {answer.error ? <ProblemNotice error={answer.error} /> : null}
      </form>

      {dismissing ? (
        <form
          noValidate
          className="space-y-2"
          onSubmit={(event) => {
            event.preventDefault();
            dismissFeedback.run({ key: question.key, reason: reason.trim() || null });
          }}
        >
          <label htmlFor={reasonId} className="block text-body font-semibold text-ink">
            Why not? You can leave this empty
          </label>
          <input
            id={reasonId}
            ref={reasonRef}
            value={reason}
            maxLength={300}
            onChange={(event) => setReason(event.target.value)}
            className={`${FIELD} mt-0`}
          />
          {dismiss.error ? <ProblemNotice error={dismiss.error} /> : null}
          <div className="flex flex-wrap gap-2">
            <ActionButton
              type="submit"
              variant="secondary-sm"
              status={dismissFeedback.status}
              pendingLabel="Removing…"
              successLabel="Removed"
              disabled={busy || !canWrite}
            >
              Remove from the list
            </ActionButton>
            <ActionButton variant="secondary-sm" onClick={onKeep} disabled={busy}>
              Keep it
            </ActionButton>
          </div>
        </form>
      ) : null}
    </div>
  );
}
