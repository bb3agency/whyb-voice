"use client";

import { useEffect, useState } from "react";
import { RotateCw } from "lucide-react";

import { ActionButton, hasFailed, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { TEXT_ACTION_SM } from "@/components/console/section";
import { ProblemNotice } from "@/components/ui";
import {
  useSaveAnswers,
  useSaveBrief,
  type FirstRun,
  type FirstRunQuestion,
} from "@/lib/api/firstRun";
import { useClientSession } from "@/lib/api/session";
import { answerProblem, answersBody, draftOf, emptyAnswer, type DraftAnswer } from "@/lib/firstRunQuestions";

import { ReadingStage } from "./LiveStage";
import { QuestionAnswer } from "./QuestionAnswers";
import type { Heard } from "./AgentTakingShape";
import { GuideStep } from "./guide";
import { hoursSaid, hoursSummary } from "./HoursWeek";
import { FIRST } from "../../_ui/copy";

export type GivenAnswers = {
  /** The questions these answer: a new brief asks new ones under the same ids. */
  asked: string;
  answers: Record<string, DraftAnswer>;
  kept: ReadonlySet<string>;
  /** Changed on the screen since the server last had it. */
  unsaved: boolean;
};

const askedOf = (questions: readonly FirstRunQuestion[]) =>
  JSON.stringify(questions.map((question) => [question.id, question.kind, question.prompt]));

function heldAnswers(run: FirstRun, asked: string): GivenAnswers {
  const held = run.questions.answers ?? [];
  return {
    asked,
    answers: Object.fromEntries(held.map((answer) => [answer.id, draftOf(answer)])),
    kept: new Set(held.map((answer) => answer.id)),
    unsaved: false,
  };
}

/**
 * THE FOLLOW-UP QUESTIONS (D-855; founder, 23 Oct 2026): a few, one at a time, each one
 * skippable, each answered the way its kind wants to be answered (`QuestionAnswers`).
 *
 * While a worker reads the description, the stage shows the owner's own words being read;
 * the owner can skip ahead at any point. The answers go into the business profile, which
 * every agent reads and Pip writes the company training and the first work's script from.
 */
export function QuestionsStep({
  run,
  given = null,
  onGiven,
  onHeard,
  onBack,
  onDone,
}: {
  run: FirstRun;
  /** What was answered the last time this step was open. Without it, coming back would show the
   *  usual hours in place of the ones given, and Next would save those over them. */
  given?: GivenAnswers | null;
  onGiven?: (given: GivenAnswers) => void;
  /** The answer on the screen as a caller would hear it, where it makes a whole sentence. */
  onHeard?: (heard: Heard | null) => void;
  onBack: () => void;
  onDone: () => void;
}) {
  const session = useClientSession();
  const answer = useSaveAnswers(session);
  // Saving the answers is the press; its refusal is the notice under the step (`Errors`).
  const answerFeedback = useActionFeedback(answer, { errorDisplay: "inline" });
  const questions = run.questions.items;
  const asked = askedOf(questions);
  // On a reload, another device or another day, what the server holds.
  const [before, setBefore] = useState<GivenAnswers>(() => (given?.asked === asked ? given : heldAnswers(run, asked)));
  const [at, setAt] = useState(0);
  const [answers, setAnswers] = useState(before.answers);
  const [kept, setKept] = useState(before.kept);
  // New questions landed on the open step, under the ids of the old ones: an answer stays with the
  // question it was given to, which only the server knows.
  if (before.asked !== asked) {
    const held = heldAnswers(run, asked);
    setBefore(held);
    setAnswers(held.answers);
    setKept(held.kept);
    setAt(0);
  }
  const unsaved = before.unsaved || answers !== before.answers;
  useEffect(() => onGiven?.({ asked, answers, kept, unsaved }), [onGiven, asked, answers, kept, unsaved]);
  const retry = useSaveBrief(session);
  const retryFeedback = useActionFeedback(retry, { errorDisplay: "inline" });
  const writing = run.questions.status === "writing";
  const failed = run.questions.status === "failed";
  const question = questions[at] ?? null;
  const hours = question?.kind === "hours" ? hoursSummary((answers[question.id] ?? emptyAnswer(question.id)).hours) : null;
  useEffect(() => {
    onHeard?.(hours === null ? null : { asked: "Are you open on Sunday?", says: hoursSaid(hours) });
    return () => onHeard?.(null);
  }, [onHeard, hours]);
  const pending = answer.isPending || retry.isPending;
  const status: FeedbackStatus = pending ? "pending" : hasFailed(answerFeedback.status) ? answerFeedback.status : "idle";
  // Which press on the last question started the save, so only that button spins.
  const [pressed, setPressed] = useState<"next" | "skip" | "rest">("next");
  const faceFor = (button: "next" | "skip" | "rest"): FeedbackStatus =>
    pressed === button ? status : "idle";

  const finish = async (keep: ReadonlySet<string>, drafts: Readonly<Record<string, DraftAnswer>> = answers) => {
    const sent = answersBody(
      questions.filter((entry) => keep.has(entry.id)),
      drafts,
    );
    // The question goes with its answer: new questions take the ids of the old ones, and a tab left
    // open may still show the old.
    const said = (sent.answers ?? []).map((one) => ({ ...one, prompt: questions.find((entry) => entry.id === one.id)?.prompt }));
    // Given before and skipped or emptied now: without its name the server would keep it, and the
    // agent would go on saying it.
    const takenBack = (run.questions.answers ?? [])
      .map((held) => held.id)
      .filter((id) => questions.some((entry) => entry.id === id) && !said.some((one) => one.id === id));
    if (said.length > 0 || takenBack.length > 0) await answer.mutateAsync({ answers: said, taken_back: takenBack });
    onDone();
  };
  const go = (keep: ReadonlySet<string>, drafts?: Readonly<Record<string, DraftAnswer>>) =>
    void finish(keep, drafts).catch(() => undefined);

  if (failed && question === null) {
    // Saving the same brief again asks for the questions again (`save_brief` re-queues a
    // brief whose questions are not `writing` or `ready`).
    return (
      <GuideStep
        title={FIRST.questionsFailed}
        hint={FIRST.questionsFailedHint}
        onBack={onBack}
        primary="Continue"
        status={status}
        pendingLabel="Saving…"
        onSubmit={() => go(kept)}
        aside={
          <ActionButton
            variant="text"
            status={retryFeedback.status}
            pendingLabel="Trying…"
            successLabel="Asked again"
            disabled={pending && !retry.isPending}
            onClick={() => retryFeedback.run({ brief: run.brief ?? "" })}
          >
            <RotateCw aria-hidden className="h-4 w-4" />
            Try again
          </ActionButton>
        }
      >
        <Errors errors={[retry.error, answer.error]} />
      </GuideStep>
    );
  }

  if (writing || question === null) {
    return (
      <GuideStep
        title={writing ? "A few details next" : "Your description covers it"}
        eyebrow={run.understood ? <Understood of={run.understood} onChange={onBack} /> : undefined}
        hint={writing ? undefined : "Nothing else is needed. Next, name your agent."}
        onBack={onBack}
        primary={writing ? undefined : "Continue"}
        status={status}
        pendingLabel="Saving…"
        onSubmit={() => go(kept)}
        aside={
          writing ? (
            <ActionButton variant="text" status={status} pendingLabel="Starting…" onClick={() => go(kept)}>
              Skip the questions
            </ActionButton>
          ) : null
        }
      >
        {writing ? <ReadingStage brief={run.brief ?? ""} lang={run.language_primary ?? null} /> : null}
        <Errors errors={[answer.error]} />
      </GuideStep>
    );
  }

  const last = at === questions.length - 1;
  const current = answers[question.id] ?? emptyAnswer(question.id);
  /** `answered`: the answer a tap just gave, which this render's `current` does not hold yet. */
  const next = (keep: boolean, answered: DraftAnswer = current) => {
    const nextKept = new Set(kept);
    if (keep) nextKept.add(question.id);
    else nextKept.delete(question.id);
    setKept(nextKept);
    // What is on screen is the answer, including the defaults shown and never touched (the
    // usual open hours), so a kept question keeps its draft even if nothing was typed.
    const drafts = keep ? { ...answers, [question.id]: answered } : answers;
    setAnswers(drafts);
    if (last) go(nextKept, drafts);
    else setAt(at + 1);
  };

  return (
    // The question arrives, then its answers: a conversation moving on. The step itself is not what
    // moves, because its bar is pinned to the window and would travel with it.
    <div key={question.id} className="flex min-w-0 grow flex-col [&_h2]:stage-in">
      <GuideStep
        title={question.prompt}
        eyebrow={
          <>
            <Understood of={run.understood} onChange={onBack} />
            {questions.length > 1 ? <QuestionProgress at={at} total={questions.length} /> : null}
          </>
        }
        hint={question.hint}
        onBack={at === 0 ? onBack : () => setAt(at - 1)}
        primary={last ? "Continue" : "Next"}
        status={faceFor("next")}
        pendingLabel="Saving…"
        waitingFor={answerProblem(question, current)}
        onSubmit={() => {
          setPressed("next");
          next(true);
        }}
        aside={
          <>
            <ActionButton
              variant="text"
              status={faceFor("skip")}
              pendingLabel="Skipping…"
              disabled={pending && pressed !== "skip"}
              onClick={() => {
                setPressed("skip");
                next(false);
              }}
            >
              Skip this question
            </ActionButton>
            {last ? null : (
              <ActionButton
                variant="text"
                status={faceFor("rest")}
                pendingLabel="Skipping…"
                disabled={pending && pressed !== "rest"}
                onClick={() => {
                  setPressed("rest");
                  go(kept);
                }}
              >
                Skip the rest
              </ActionButton>
            )}
          </>
        }
      >
        <div className="stage-in [animation-delay:70ms]">
          <QuestionAnswer
            question={question}
            answer={current}
            onChange={(changed) => setAnswers((all) => ({ ...all, [question.id]: changed }))}
            onPicked={(changed) => {
              setPressed("next");
              next(true, changed);
            }}
          />
        </div>
        {run.questions.disclosure ? <p className="text-meta text-ink-faint">{run.questions.disclosure}</p> : null}
        <Errors errors={[answer.error]} />
      </GuideStep>
    </div>
  );
}

function Errors({ errors }: { errors: readonly (Error | null)[] }) {
  const first = errors.find((error) => error !== null) ?? null;
  return first ? <ProblemNotice error={first} /> : null;
}

/** What we took these calls to be for, so a wrong reading is caught before its questions are answered. */
function Understood({ of, onChange }: { of: FirstRun["understood"]; onChange: () => void }) {
  const people = of?.people.trim() ?? "";
  const task = of?.task.trim() ?? "";
  if (people === "" && task === "") return null;
  return (
    <p className="mb-3 text-meta text-pretty text-ink-muted [overflow-wrap:anywhere]">
      We understood: {people === "" ? null : `calls with ${people.replace(/\.$/, "")}. `}
      {task}{" "}
      <button type="button" className={`${TEXT_ACTION_SM} -my-2 touch:-my-3.5`} onClick={onChange}>
        Change
      </button>
    </p>
  );
}

/** "Question 2 of 3". */
function QuestionProgress({ at, total }: { at: number; total: number }) {
  return (
    <p className="text-base leading-6 text-ink-muted tabular-nums">
      Question {at + 1} of {total}
    </p>
  );
}
