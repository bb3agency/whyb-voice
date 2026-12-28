import type { components } from "@/lib/api/schema";
import { ApiProblem, apiUpload, type Session } from "@/lib/api/client";

/**
 * Speaking to Pip (D-1319): when a recording is cut into pieces, sending one, and putting its
 * words where the cursor stood. The rules are here, apart from the recorder
 * (`components/copilot/useSpeech.ts`), so each can be tested without a microphone.
 */

/**
 * The provider hears at most 30 seconds in one go (`apps/workers/speech_to_text.py`), so someone
 * who talks for longer is recorded in pieces. A piece ends at the first pause after
 * `PAUSE_WANTED_FROM_S`, so no word is cut in two, and at `PIECE_MAX_S` for a person who never
 * pauses, or where the browser cannot say how loud it is.
 */
export const PAUSE_WANTED_FROM_S = 15;
export const PIECE_MAX_S = 28;
/** How long it has to be quiet to be a pause: longer than the gap inside a word. */
export const PAUSE_MS = 350;
/** The microphone turns itself off here: two minutes is far past a question. */
export const SPEECH_MAX_S = 120;
/** Loudness (0 to 1) under which nothing at all reached the microphone, such as one switched off
 *  on the headset. Far under a whisper across a room. */
export const SILENCE = 0.002;

/** How loud one look at the microphone was, from 0 to 1 (root mean square). */
export function loudness(samples: Float32Array): number {
  let sum = 0;
  for (const sample of samples) sum += sample * sample;
  return samples.length === 0 ? 0 : Math.sqrt(sum / samples.length);
}

/** Is it a pause, beside how loud this piece has been? A noisy shop is never silent, so quiet is
 *  counted against the voice in it and not against nothing. */
export function isQuiet(now: number, loudest: number): boolean {
  return now < Math.max(0.008, loudest * 0.2);
}

export function endsPiece({ pieceS, quietMs, heardAnything }: {
  pieceS: number;
  quietMs: number;
  /** The loudness meter works and has heard a voice; without one every moment looks like a pause. */
  heardAnything: boolean;
}): boolean {
  return pieceS >= PIECE_MAX_S || (heardAnything && pieceS >= PAUSE_WANTED_FROM_S && quietMs >= PAUSE_MS);
}

/** `text` with `words` put in at `at`, a space on whichever side needs one, and where they end. */
export function withWords(text: string, at: number, words: string): { text: string; at: number } {
  const before = text.slice(0, at);
  const after = text.slice(at);
  const left = before === "" || /\s$/.test(before) ? "" : " ";
  const right = after === "" || /^[\s.,?!;:)]/.test(after) ? "" : " ";
  const put = before + left + words;
  return { text: put + right + after, at: put.length };
}

/** Where the next words go after the person changed the text themselves while speaking: the same
 *  place among the same words, however much was typed or deleted before it, and after anything
 *  typed at the place itself. */
export function placeAfterEdit(was: string, now: string, at: number): number {
  let same = 0;
  while (same < was.length && same < now.length && was[same] === now[same]) same += 1;
  if (same > at) return at;
  let tail = 0;
  while (tail < was.length - same && tail < now.length - same && was[was.length - 1 - tail] === now[now.length - 1 - tail]) {
    tail += 1;
  }
  // The change ended at the place or before it: the place moves with what follows it.
  if (was.length - tail <= at) return now.length - (was.length - at);
  // It began at the place or after it, or it swallowed the place: then its own end is the nearest.
  return same === at ? at : now.length - tail;
}

const CLIENT_SPEECH = "/v1/copilot/speech";
const ADMIN_SPEECH = "/v1/admin/copilot/speech";
/** The server gives up after 20 seconds (`copilot/speech.HEAR_TIMEOUT_S`) and says so itself. */
const ANSWER_WITHIN_MS = 40_000;

type SpeechOut = components["schemas"]["CopilotSpeechOut"];

/** The words in one piece; empty when nothing was said in it. */
export async function wordsIn(
  session: Session,
  realm: "client" | "admin",
  piece: Blob,
  signal: AbortSignal,
): Promise<string> {
  const heard = await apiUpload<SpeechOut>(session, realm === "admin" ? ADMIN_SPEECH : CLIENT_SPEECH, piece, {
    signal,
    timeoutMs: ANSWER_WITHIN_MS,
  });
  return heard.words;
}

/** What went wrong, for the person: what to say, whether the same recording is worth sending
 *  again, and whether speaking on is. */
export interface SpeechProblem {
  say: string;
  again: boolean;
  goOn: boolean;
}

export function speechProblem(error: unknown): SpeechProblem {
  if (error instanceof ApiProblem && error.status !== 0) {
    return {
      // What to do about one worth sending again stands beside it as a button.
      say: [error.message, error.retryable ? null : error.remediation].filter(Boolean).join(" "),
      again: error.retryable,
      // Every other refusal is about the account or the day, and the next piece would meet it too.
      goOn: error.retryable || error.code === "copilot_speech_unreadable",
    };
  }
  return { say: "What you said has not reached us. Check your internet, then try again.", again: true, goOn: true };
}
