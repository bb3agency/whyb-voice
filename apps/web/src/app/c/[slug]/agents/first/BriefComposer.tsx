"use client";

import { useEffect, useId, useRef, useState, type RefObject } from "react";
import { Check, Lightbulb, Plus } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { ProblemNotice } from "@/components/ui";
import { VoiceButton } from "@/components/voiceButton";
import { isRecordingBusy, useRecordBrief, useRecording, type FirstRun } from "@/lib/api/firstRun";
import { useClientSession } from "@/lib/api/session";
import { languageLabel } from "@/lib/firstAgent";
import { lookup } from "@/lib/lookup";
import { BRIEF_MAX_CHARS } from "@/lib/textLimits";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { useBriefExamples, type BriefExample } from "@/lib/useVerticalExamples";

import {
  AddFileButton,
  BriefDocumentList,
  BriefFileDrop,
  FILES_FULL,
  type BriefDocumentsState,
} from "./BriefDocuments";
import { VoiceBars } from "./VoiceBars";
import { FIRST } from "../../_ui/copy";

export const HEARD_FAILURES: Record<string, string> = {
  voice_unreadable: "Could not make that out. Try somewhere quieter.",
  nothing_heard: "No words heard. Hold the phone closer.",
};

/** The count is drawn only from here on; before it, a number under the box is one more thing to
 *  read that asks nothing of the owner. A screen reader has it all along. */
const COUNT_FROM = BRIEF_MAX_CHARS * 0.9;

/**
 * THE COMPOSER: one surface to say what the agent should do, by writing, speaking or adding a
 * file. The files stand in it and its tools sit on its bottom edge, so there is one box on the card
 * and one focus ring, round the whole of it. What a tool opens (the file picker, the examples)
 * comes under it.
 */
export function BriefComposer({
  run,
  box,
  titleId,
  text,
  placeholder,
  language,
  files,
  onFocus,
  onText,
  onAppend,
  onHearing,
}: {
  run: FirstRun;
  box: RefObject<HTMLTextAreaElement | null>;
  /** The step's heading, which names the box. */
  titleId: string;
  text: string;
  placeholder: string;
  language: string;
  files: BriefDocumentsState;
  onFocus: () => void;
  onText: (text: string) => void;
  /** Words heard or an example tapped, added after what the box shows. */
  onAppend: (words: string) => void;
  onHearing: (busy: boolean) => void;
}) {
  const examples = useBriefExamples();
  const [open, setOpen] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const panelId = useId();
  const countId = useId();
  const canSpeak = run.recordings_left > 0;
  const spent = [canSpeak ? null : FIRST.briefDone, files.full ? FILES_FULL : null].filter((line) => line !== null);
  const length = Array.from(text).length;
  return (
    <div className="space-y-3">
      <div
        className={`@container rounded-card border bg-surface transition-[border-color,background-color] duration-(--duration-fast) ease-out has-[textarea:focus]:border-brand has-[textarea:focus-visible]:ring-3 has-[textarea:focus-visible]:ring-brand/20 ${
          files.dragging ? "border-brand bg-brand-soft" : "border-(--button-line)"
        }`}
      >
        <textarea
          ref={box}
          aria-labelledby={titleId}
          aria-describedby={countId}
          value={text}
          maxLength={BRIEF_MAX_CHARS}
          placeholder={placeholder}
          onFocus={onFocus}
          onChange={(event) => onText(event.target.value)}
          rows={4}
          // It grows with its words where the browser can (`field-sizing`) and scrolls past its
          // tallest; elsewhere the owner drags it.
          className="block max-h-[min(17rem,40dvh)] min-h-26 w-full resize-y rounded-t-card bg-transparent px-3.5 pt-3 pb-2 text-[1rem] leading-relaxed text-ink field-sizing-content placeholder:text-ink-faint focus:outline-none supports-[field-sizing:content]:resize-none"
        />

        <BriefDocumentList files={files} />

        <div className="relative flex min-h-12 flex-wrap items-center gap-0.5 border-t border-line px-1.5 py-1.5">
          {/* Laid over the tools, not in place of them: hiding the microphone button ends a recording. */}
          {files.dragging ? (
            <p className="absolute inset-0 z-raised flex items-center rounded-b-card bg-brand-soft px-3.5 text-sm font-emphasis text-brand-strong">
              Drop your file here
            </p>
          ) : null}
          <SpokenBrief
            language={language}
            piecesLeft={run.recordings_left}
            onHeard={onAppend}
            onTypeInstead={() => box.current?.focus()}
            onBusy={onHearing}
            onSpeaking={() => setSpeaking(true)}
          />
          {files.full ? null : <AddFileButton files={files} className={TOOL} />}
          {examples.length > 0 ? (
            <button
              type="button"
              className={TOOL}
              aria-expanded={open}
              aria-controls={panelId}
              onClick={() => setOpen((was) => !was)}
            >
              <Lightbulb aria-hidden className={TOOL_ICON} />
              Examples
            </button>
          ) : null}
          <p
            id={countId}
            className={
              length < COUNT_FROM
                ? "sr-only"
                : `ml-auto px-2 text-meta whitespace-nowrap tabular-nums ${length > BRIEF_MAX_CHARS ? "font-semibold text-danger" : "text-ink-muted"}`
            }
          >
            {length} of {BRIEF_MAX_CHARS}
            <span className="sr-only"> characters</span>
          </p>
        </div>
        {/* About speaking, so it comes when speaking is chosen. */}
        {speaking && canSpeak ? (
          <p className={NOTE}>
            {FIRST.sayIt(languageLabel(language), run.recordings_left)} {FIRST.audioNotKept}
          </p>
        ) : null}
        {spent.length > 0 ? (
          <p className={NOTE}>
            {spent.map((line, index) => (
              <span key={line}>
                {index > 0 ? " " : null}
                {line}
              </span>
            ))}
          </p>
        ) : null}
      </div>
      <BriefFileDrop files={files} />
      {open && examples.length > 0 ? (
        <ExampleList id={panelId} examples={examples} text={text} onPick={onAppend} />
      ) : null}
    </div>
  );
}

const NOTE = "px-3.5 pb-2.5 text-meta text-ink-muted";

/** A tool on the composer's edge: its words, with no box of its own. */
const TOOL =
  "press button-words inline-flex min-h-9 items-center gap-1.5 rounded-md px-1.5 text-sm font-(--button-weight) text-ink transition-colors duration-(--duration-fast) hover:bg-ink/[0.05] aria-expanded:bg-ink/[0.06] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11 @min-[16rem]:px-2 @sm:px-2.5";
/** On a phone the three tools share one line as words alone. */
const TOOL_ICON = "hidden size-4 shrink-0 @min-[21rem]:block";

/**
 * The shared microphone button, laid among the tools as if it stood there itself (`contents`). It
 * is the tinted one, because speaking is the easiest of the three; while it records it is the red
 * of a recording. What it says while it works goes after the tools, so they never move.
 */
const VOICE =
  "group/voice contents [&>button]:min-h-9 [&>button]:gap-1.5 [&>button]:border-transparent [&>button]:px-1.5 [&>button]:shadow-none touch:[&>button]:min-h-11 @min-[16rem]:[&>button]:px-2 @sm:[&>button]:px-2.5 [&>button:not(:disabled)]:bg-brand-soft [&>button:not(:disabled)]:text-brand-strong [&>button:has(>.text-danger)]:bg-danger-soft! [&>button:has(>.text-danger)]:text-ink! [&>:not(button)]:order-1 [&>:not(button)]:pl-2 @max-[21rem]:[&>button>.lucide-mic]:hidden";

/** The account's own example sentences, one plain line each; one tapped is added to the box, once. */
function ExampleList({
  id,
  examples,
  text,
  onPick,
}: {
  id: string;
  examples: readonly BriefExample[];
  text: string;
  onPick: (words: string) => void;
}) {
  return (
    <ul id={id} aria-label="Examples for your business" className="stage-in divide-y divide-line">
      {examples.map((example) => {
        const inBox = text.includes(example.text);
        return (
          <li key={example.id}>
            <button
              type="button"
              disabled={inBox}
              onClick={() => onPick(example.text)}
              className="press flex w-full items-start gap-2.5 rounded-md px-1.5 py-2 text-left transition-colors duration-(--duration-fast) not-disabled:hover:bg-ink/[0.04] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand disabled:cursor-default touch:min-h-11"
            >
              {inBox ? (
                <Check aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-strong" strokeWidth={2.5} />
              ) : (
                <Plus aria-hidden className="mt-0.5 size-4 shrink-0 text-brand-strong" />
              )}
              <span className="min-w-0">
                <span className="block text-meta text-ink-muted">
                  {example.label}
                  {inBox ? <span className="font-emphasis text-brand-strong"> · in the box</span> : null}
                </span>
                {/* Already read above, so one line of it is enough to know it by. */}
                <span className={`text-body ${inBox ? "line-clamp-1 text-ink-muted" : "block text-ink"}`}>{example.text}</span>
              </span>
            </button>
          </li>
        );
      })}
    </ul>
  );
}

/**
 * The microphone: up to three pieces, each heard in turn. The words go into the box; the
 * owner reads and corrects them there.
 */
function SpokenBrief({
  language,
  piecesLeft,
  onHeard,
  onTypeInstead,
  onBusy,
  onSpeaking,
}: {
  language: string;
  piecesLeft: number;
  onHeard: (words: string) => void;
  onTypeInstead: () => void;
  /** Whether a piece is still being turned into words, for the step's Continue. */
  onBusy: (busy: boolean) => void;
  /** Speaking was chosen, so what is kept of it is said. */
  onSpeaking: () => void;
}) {
  const session = useClientSession();
  const record = useRecordBrief(session);
  // The working line and "Added to the box" below are this action's pending and success.
  useActionFeedback(record, { errorDisplay: "inline" });
  const [current, setCurrent] = useState<string | null>(null);
  const heard = useRecording(session, current);
  const added = useRef(new Set<string>());
  const status = heard.data?.status;

  useEffect(() => {
    const data = heard.data;
    if (!data || data.status !== "heard" || !data.words || added.current.has(data.id)) return;
    added.current.add(data.id);
    onHeard(data.words);
  }, [heard.data, onHeard]);

  const busy = record.isPending || isRecordingBusy(status);
  // The Stop button leaves with the recording, so focus goes to the line that says what happens to it.
  const { ref: heardLine, arrive } = useArrivalFocus<HTMLSpanElement>();
  useEffect(() => onBusy(busy), [busy, onBusy]);
  return (
    <>
      {piecesLeft > 0 ? (
        <span
          className={VOICE}
          onClickCapture={() => {
            onSpeaking();
            // The last piece's failure is not this one's.
            if (record.error) record.reset();
          }}
        >
          <VoiceButton
            label={current === null ? "Say it" : "Say more"}
            why="Tell your agent about your business. Your browser will ask to use the microphone; choose Allow."
            disabled={busy}
            onRecorded={(audio) => {
              arrive();
              record.mutate({ audio, language }, { onSuccess: (started) => setCurrent(started.id) });
            }}
            onTypeInstead={onTypeInstead}
          />
          {/* The voice line, only while the microphone is on: the button's own live line is drawn
              then and at no other time. */}
          <span className="hidden group-has-[>[aria-live]]/voice:flex">
            <VoiceBars live bars={12} className="h-5" />
          </span>
        </span>
      ) : null}
      <span
        ref={heardLine}
        role="status"
        tabIndex={-1}
        className="order-1 inline-flex items-center gap-1 px-2 text-meta text-ink-muted empty:hidden focus:outline-none"
      >
        {busy ? (
          <span className="text-shimmer">Turning your words into text…</span>
        ) : status === "heard" ? (
          <>
            <Check aria-hidden className="h-3.5 w-3.5 text-brand-strong" />
            Added to the box
          </>
        ) : null}
      </span>
      {status === "failed" ? (
        <p role="alert" className="order-1 basis-full px-2 text-meta text-ink">
          {lookup(HEARD_FAILURES, heard.data?.error_code ?? "") ?? "Could not hear that. Type it instead."}
        </p>
      ) : null}
      {record.error ? (
        <div className="order-1 basis-full px-2">
          <ProblemNotice error={record.error} />
        </div>
      ) : null}
    </>
  );
}
