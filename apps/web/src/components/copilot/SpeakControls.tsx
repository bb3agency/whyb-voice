"use client";

import { Mic, Square } from "lucide-react";

import { TEXT_ACTION_SM } from "@/components/console/section";
import { QUIET_ICON_BUTTON } from "@/components/ui";
import { MicrophoneDialog } from "@/components/useMicrophone";

import type { Speech } from "./useSpeech";

/**
 * What a person sees of speaking to Pip (D-1319): the microphone in the ask box, what it is doing
 * beside it, and under the words what went wrong and what to do about it. How it works is
 * `useSpeech`.
 */

/** Three bars that follow the voice, the middle one furthest. */
const BARS = [0.6, 1, 0.75] as const;

/** The same button while the microphone is on, in the red a recording has elsewhere. */
const RECORDING_BUTTON =
  "press inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-md bg-danger-soft text-danger focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-danger touch:h-11 touch:w-11";

function clock(seconds: number): string {
  return `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
}

/** What the microphone is doing, in the row with the buttons, so the box never changes height. */
export function SpeakStatus({ speech }: { speech: Speech }) {
  if (speech.state === "listening") {
    return (
      <span ref={speech.meter} className="flex min-w-0 items-center gap-2 text-meta text-ink-muted">
        {/* The words beside it say the same, so it is hidden from a screen reader, and from
            anybody who asked their device for less movement. */}
        <span aria-hidden className="flex h-4 shrink-0 items-center gap-[3px] motion-reduce:hidden">
          {BARS.map((reach) => (
            <span
              key={reach}
              className="block h-full w-[3px] origin-center rounded-full bg-danger transition-transform duration-100 ease-linear"
              style={{ transform: `scaleY(calc(0.2 + var(--level, 0) * ${0.8 * reach}))` }}
            />
          ))}
        </span>
        <span className="min-w-0 truncate">
          {speech.silent ? "No sound yet" : "Listening"}{" "}
          <span className="tabular-nums text-ink">{clock(speech.seconds)}</span>
        </span>
      </span>
    );
  }
  if (speech.state === "writing") {
    return (
      <span className="flex min-w-0 items-center text-meta text-ink-muted">
        <span className="text-shimmer truncate">Writing it down…</span>
        <button type="button" onClick={speech.drop} aria-label="Leave out what I said" className={TEXT_ACTION_SM}>
          Cancel
        </button>
      </span>
    );
  }
  return null;
}

/**
 * The microphone. One button that starts and stops, so the keyboard focus on it survives both.
 * Pressing it leaves the focus where it was: on a phone, moving it would open or close the
 * keyboard and the whole panel would jump.
 */
export function SpeakButton({ speech, onTypeInstead }: { speech: Speech; onTypeInstead: () => void }) {
  const on = speech.state === "listening";
  const away = speech.state === "writing" || speech.microphone.starting;
  return (
    <>
      <button
        type="button"
        onMouseDown={(event) => event.preventDefault()}
        onClick={() => {
          if (!away) speech.press();
        }}
        aria-disabled={away || undefined}
        aria-label={on ? "Stop listening" : "Speak"}
        title={on ? undefined : "Speak in Telugu, Hindi, English or a mix"}
        className={
          on
            ? RECORDING_BUTTON
            : `${QUIET_ICON_BUTTON} press aria-disabled:cursor-default aria-disabled:text-ink-faint aria-disabled:hover:bg-transparent`
        }
      >
        {on ? <Square aria-hidden className="h-3.5 w-3.5 fill-current" /> : <Mic aria-hidden className="h-4 w-4" />}
      </button>
      <MicrophoneDialog
        microphone={speech.microphone}
        why="Speak in Telugu, Hindi, English or a mix. Your words appear in the box for you to check before you send them. Your browser will ask to use the microphone; choose Allow."
        onTypeInstead={onTypeInstead}
      />
    </>
  );
}

/** Under the words: what went wrong, with a button for what can be done about it. */
export function SpeakProblem({ speech }: { speech: Speech }) {
  const { problem, note, microphone, state } = speech;
  const words = microphone.error ?? problem?.say ?? null;
  return (
    <>
      {words !== null ? (
        <div role="alert" className="flex flex-wrap items-center gap-x-1 px-1 pt-1 text-meta text-danger">
          <p className="min-w-0">{words}</p>
          {microphone.error === null && problem?.again === true ? (
            <span className="-ml-2 flex">
              <button type="button" onClick={speech.again} className={TEXT_ACTION_SM}>
                Try again
              </button>
              <button type="button" onClick={speech.drop} className={TEXT_ACTION_SM}>
                Leave it out
              </button>
            </span>
          ) : null}
        </div>
      ) : note !== null ? (
        <p className="px-1 pt-1 text-meta text-ink-muted">{note}</p>
      ) : null}
      {/* Always in the page and filled when there is something to say: a live region that arrives
          with its words is not reliably read out. */}
      <p role="status" className="sr-only">
        {state === "listening"
          ? "Listening. Press Stop listening when you are done."
          : state === "writing"
            ? "Writing down what you said."
            : speech.added !== ""
              ? `Added to the box: ${speech.added}`
              : (note ?? "")}
      </p>
    </>
  );
}
