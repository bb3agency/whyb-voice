/**
 * THE FOLLOW-UP QUESTIONS' ANSWERS (D-863): our AI writes a few questions from the owner's
 * description, each with its own answer kind, and `POST /v1/first-run/answers` takes
 * `{answers: [{id, choices, text, services, hours}]}` where each kind fills exactly one field
 * (a mismatch is refused as `first_run_answer_mismatch`).
 *
 * The screen keeps one draft per question with every field, so moving back and forth keeps
 * what was typed; `answersBody` sends only the answered questions, each with only its kind's
 * field.
 */

import { typedPrice } from "@/lib/api/businessProfile";
import type { FirstRunAnswer, FirstRunAnswers, FirstRunHeldAnswer, FirstRunQuestion } from "@/lib/api/firstRun";
import { openTimes, secondOpeningProblem, typedOpenings } from "@/lib/clock";

export type QuestionKind = FirstRunQuestion["kind"];

export const DAYS = [
  { id: "mon", label: "Mon", name: "Monday" },
  { id: "tue", label: "Tue", name: "Tuesday" },
  { id: "wed", label: "Wed", name: "Wednesday" },
  { id: "thu", label: "Thu", name: "Thursday" },
  { id: "fri", label: "Fri", name: "Friday" },
  { id: "sat", label: "Sat", name: "Saturday" },
  { id: "sun", label: "Sun", name: "Sunday" },
] as const;
export type Day = (typeof DAYS)[number]["id"];

export interface ServiceRow {
  name: string;
  /** As typed: "₹1,500" or "1500"; `typedPrice` reads it. */
  price: string;
}

export interface HoursAnswer {
  opens: string;
  closes: string;
  closed: Day[];
  /** The second opening of a business that shuts in the afternoon, or null. */
  again: { opens: string; closes: string } | null;
}

/** One question's draft on the screen. */
export interface DraftAnswer {
  id: string;
  choices: string[];
  text: string;
  services: ServiceRow[];
  hours: HoursAnswer;
}

/** The server's caps on one answer (`first_run/schemas.AnswerIn`). */
export const MAX_SERVICES = 20;
export const MAX_TEXT_CHARS = 2000;
export const MAX_ADDRESS_CHARS = 400;

export function emptyAnswer(id: string): DraftAnswer {
  return {
    id,
    choices: [],
    text: "",
    services: [{ name: "", price: "" }],
    hours: { opens: "09:00", closes: "18:00", closed: ["sun"], again: null },
  };
}

/** An answer the server holds, as the draft its question's screen edits. */
export function draftOf(answer: FirstRunHeldAnswer): DraftAnswer {
  const empty = emptyAnswer(answer.id);
  const hours = answer.hours;
  return {
    id: answer.id,
    choices: answer.choices ?? [],
    text: answer.words ?? "",
    services: answer.services?.length
      ? answer.services.map((row) => ({ name: row.name, price: row.price_inr ?? "" }))
      : empty.services,
    hours: hours
      ? { ...typedOpenings(hours), closed: hours.closed ?? [] }
      : empty.hours,
  };
}

function filledServices(answer: DraftAnswer) {
  return answer.services
    .map((row) => ({ name: row.name.trim(), price_inr: typedPrice(row.price) }))
    .filter((row) => row.name !== "");
}

const READ_PRICE = /^\d+(\.\d+)?$/;

/**
 * What must be put right before an answer can be kept, or null. Without it a price with no
 * name was dropped, and "500-800" was sent as 500800, which the agent would have said.
 */
export function answerProblem(question: FirstRunQuestion, answer: DraftAnswer): string | null {
  if (question.kind === "services") {
    const priced = answer.services.map((row) => ({ name: row.name.trim(), price: typedPrice(row.price) }));
    if (priced.some((row) => row.price !== null && !READ_PRICE.test(row.price))) {
      return "Give one price as a number, like 1500, or leave it empty.";
    }
    if (priced.some((row) => row.price !== null && row.name === "")) return "Say what each price is for.";
  }
  if (question.kind === "hours") {
    if (answer.hours.closed.length === DAYS.length) return "Pick a day you are open, or skip this question.";
    if (answer.hours.opens === "" || answer.hours.closes === "") return "Give both times.";
    return secondOpeningProblem(answer.hours);
  }
  return null;
}

/** Whether a draft says anything: an empty answer is left out, like a skipped one. */
export function isAnswered(question: FirstRunQuestion, answer: DraftAnswer | undefined): boolean {
  if (!answer) return false;
  switch (question.kind) {
    case "choices":
      return answer.choices.length > 0;
    case "single_choice":
      return answer.choices.length === 1;
    case "services":
      return filledServices(answer).length > 0;
    case "hours":
      return answer.hours.closed.length < DAYS.length;
    default:
      return answer.text.trim() !== "";
  }
}

/** One answer on the wire: its id and the one field its kind uses. */
export function answerOf(question: FirstRunQuestion, answer: DraftAnswer): FirstRunAnswer {
  switch (question.kind) {
    case "choices":
    case "single_choice":
      return { id: question.id, choices: answer.choices };
    case "services":
      return { id: question.id, services: filledServices(answer) };
    case "hours":
      return { id: question.id, hours: { ...openTimes(answer.hours), closed: answer.hours.closed } };
    default:
      return { id: question.id, text: answer.text.trim() };
  }
}

/** The body for `POST /v1/first-run/answers`: the kept questions that were answered. */
export function answersBody(
  questions: readonly FirstRunQuestion[],
  answers: Readonly<Record<string, DraftAnswer>>,
): FirstRunAnswers {
  return {
    answers: questions.flatMap((question) => {
      const answer = answers[question.id];
      return answer && isAnswered(question, answer) ? [answerOf(question, answer)] : [];
    }),
  };
}
