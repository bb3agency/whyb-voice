"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ArrowRight, ChevronDown } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { PipMark } from "@/components/illustration/pip";
import { ProblemNotice } from "@/components/ui";
import { startLanguageOf, useAgentLanguages } from "@/lib/api/agentLanguages";
import { useBusinessCopy } from "@/lib/api/businessCopy";
import { useSaveBrief, type FirstRun } from "@/lib/api/firstRun";
import { useClientSession } from "@/lib/api/session";
import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";
import {
  briefWaitingFor,
  holdCardPick,
  isFirstWorkJob,
  jobFromBrief,
  languageShortLabel,
  readCardPick,
  type FirstWorkJob,
} from "@/lib/firstAgent";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { useVerticalExamples } from "@/lib/useVerticalExamples";

import { BriefComposer } from "./BriefComposer";
import { useBriefDocuments } from "./BriefDocuments";
import { JOB_GROUP, JobChoices } from "./JobChoice";
import { StepScreen } from "./shell";
import { FIRST } from "../../_ui/copy";
import { Why } from "@/components/why";

/** The other way to do this step: there to be found, quieter than the one filled button. */
const QUIET_ACTION =
  "press button-words inline-flex min-h-8 items-center gap-1.5 rounded-md px-2 text-meta font-emphasis text-ink-muted transition-colors duration-(--duration-fast) hover:bg-ink/[0.04] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11";

/** The card's question, which also names the box. */
export const BRIEF_TITLE = "What should your agent do?";

/**
 * STEP 1, THE FIRST CARD (D-855; one card since the redesign of 28 Nov 2026, PLAN §5): the
 * owner's own words about the business, the language it speaks first, and what it does
 * first, on one card, so the owner says what they want once instead of over two screens.
 *
 * The box starts filled with the account's own AI-written brief once that exists, so the
 * owner edits rather than faces a blank box. Before it lands the box starts empty with the
 * neutral example only as a placeholder: an example kept as the box's value was saved on
 * Continue as if the owner had written it. The microphone takes up to three pieces of 30
 * seconds; each one's words are added to the box once heard, for the owner to correct, and
 * the audio is deleted as soon as it is heard. Files (a price list, a menu) are added beside
 * the words or instead of them, by the button or by dropping one on the card.
 *
 * The brief and the job are saved on Continue, so the questions after it fit the job. The job
 * and a changed language are also held in the browser (`holdCardPick`) until the agent is made;
 * see `CardPick` for why.
 */
export function BriefStep({
  run,
  slug,
  startLanguage,
  draft,
  onDraft,
  onDone,
  onPip,
  pipOff,
}: {
  run: FirstRun;
  slug: string;
  /** The profile's first offered language, or null before the profile has been read. */
  startLanguage: string | null;
  /** What was in the box when the step was last left unsaved (Pip), or null. The screen
   *  holds it, because this step unmounts on every move away; the spoken pieces in it used
   *  up recordings that cannot be taken again. */
  draft: string | null;
  onDraft: (draft: string | null) => void;
  onDone: () => void;
  onPip: () => void;
  /** Why Pip cannot be used here, or null when it can. */
  pipOff: string | null;
}) {
  const session = useClientSession();
  const examples = useVerticalExamples();
  const copy = useBusinessCopy(session).data;
  const languages = useAgentLanguages(session);
  const ownBrief = copy?.placeholders?.script_brief?.trim() || null;
  const save = useSaveBrief(session);
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const titleId = useId();
  const box = useRef<HTMLTextAreaElement>(null);
  const [brief, setBrief] = useState<string | null>(draft ?? run.brief);
  // What the box showed when the owner first put the cursor in it (`adopt`): until they
  // change it, it is the account's own brief, not unsaved typing.
  const [seed, setSeed] = useState<string | null>(null);
  const unsaved = brief !== null && brief !== seed && brief.trim() !== (run.brief ?? "").trim();
  // The screen is told what was typed only when this step goes away, not on every key: a
  // keystroke that re-rendered the whole screen (the card, the meter, the rail) made fast
  // typing on a slow phone the most expensive thing on the page.
  const leaving = useRef<string | null>(null);
  leaving.current = unsaved ? brief : null;
  useEffect(() => () => onDraft(leaving.current), [onDraft]);
  // A reload or a closed tab would lose it too.
  useUnsavedGuard(unsaved);
  const [sending, setSending] = useState(false);
  const [hearing, setHearing] = useState(false);
  const files = useBriefDocuments(run, setSending);

  // The account's own brief fills the box only while the owner has not touched it. It is
  // written by a job after sign-up and can land seconds into the step; once the box has
  // focus, what it shows is fixed as the owner's (`adopt`), so a late brief never lands
  // in front of what they are typing.
  const text = brief ?? ownBrief ?? "";
  const adopt = () => {
    if (brief !== null) return;
    setBrief(text);
    setSeed(text);
  };
  const fromDetails = ownBrief !== null && text === ownBrief && (brief === null || brief === seed);
  /** Added to what the box SHOWS: before the owner types, that is the account's own written
   *  brief, which `brief` (still null) does not hold. */
  const append = (words: string) =>
    setBrief((current) => [(current ?? ownBrief ?? "").trim(), words.trim()].filter(Boolean).join("\n"));

  const [held, setHeld] = useState(() => readCardPick(slug));
  const serverJob = isFirstWorkJob(run.jobs[0]) ? run.jobs[0] : null;
  const picked = held.job ?? serverJob;
  // Until the owner picks, the job the brief plainly asks for is ticked, and follows the box.
  const suggested = picked === null ? jobFromBrief(text) : null;
  const job = picked ?? suggested;
  const pickJob = (next: FirstWorkJob) => setHeld(holdCardPick(slug, { job: next }));

  // `choices` is never empty (the three every account has while the server's list loads).
  const language =
    held.language ?? run.language_primary ?? startLanguage ?? startLanguageOf(languages) ?? "";
  const pickLanguage = (next: string) => setHeld(holdCardPick(slug, { language: next }));

  const waitingFor = briefWaitingFor({ documents: run.documents, sending, hearing, noJob: job === null });
  const submit = () => {
    if (job === null) return;
    holdCardPick(slug, { job });
    save.mutate({ brief: text.trim(), job }, { onSuccess: onDone });
  };

  return (
    <div onDragOver={files.onDragOver} onDragLeave={files.onDragLeave} onDrop={files.onDrop}>
      <StepScreen
        title={BRIEF_TITLE}
        titleId={titleId}
        hint={
          <>
            {/* One line, so words of ours in the box are said to be ours without a line of their own. */}
            <span>{fromDetails ? "Written from your business profile. Change anything." : FIRST.briefHint}</span>{" "}
            <Why inline>Pip trains your agents from this and writes their first script.</Why>
          </>
        }
        primary={
          <>
            Continue
            <ArrowRight aria-hidden className="h-4 w-4" />
          </>
        }
        status={saveFeedback.status}
        pendingLabel="Saving…"
        waitingFor={waitingFor}
        onSubmit={submit}
        aside={
          pipOff === null ? (
            <button type="button" className={QUIET_ACTION} onClick={onPip}>
              <PipMark size={16} className="shrink-0" />
              Talk it through with {ASSISTANT_NAME} instead
            </button>
          ) : null
        }
      >
        <BriefComposer
          run={run}
          box={box}
          titleId={titleId}
          text={text}
          placeholder={examples.scriptBrief}
          language={language}
          files={files}
          onFocus={adopt}
          onText={setBrief}
          onAppend={append}
          onHearing={setHearing}
        />

        {/* The language stands at the end of the jobs' own line where there is room, and above it on a
            phone. It is laid over that line, not put in it, because it is not one of the jobs. */}
        <div className="@container">
          <div className="grid grid-cols-1">
            <div className="@md:relative @md:col-start-1 @md:row-start-1 @md:-mt-1.5 @md:self-start @md:justify-self-end">
              <LanguagePick value={language} choices={languages.choices} onChange={pickLanguage} />
            </div>
            <div className="min-w-0 @md:col-start-1 @md:row-start-1">
              <JobPick job={job} suggested={suggested !== null} onPick={pickJob} />
            </div>
          </div>
        </div>

        {pipOff !== null ? <p className="text-meta text-ink-muted">{pipOff}</p> : null}
        {save.error ? <ProblemNotice error={save.error} /> : null}
      </StepScreen>
    </div>
  );
}

/**
 * The language it speaks first, said as a short sentence: the words, then the language itself as
 * the thing to press. The agent's step starts from it.
 */
function LanguagePick({
  value,
  choices,
  onChange,
}: {
  value: string;
  choices: readonly { value: string }[];
  onChange: (tag: string) => void;
}) {
  const id = useId();
  // A held or saved language the server no longer offers stays shown rather than jumping.
  const options = choices.some((choice) => choice.value === value) || value === "" ? choices : [{ value }, ...choices];
  return (
    <div className="flex items-center text-body text-ink-muted">
      <label htmlFor={id}>Speaks first in</label>
      <span className="relative inline-flex items-center">
        <select
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="field-sizing-content min-h-8 cursor-pointer appearance-none rounded-md bg-transparent pr-6 pl-1.5 text-[1rem] font-semibold text-brand-strong transition-colors duration-(--duration-fast) hover:bg-brand/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:text-body touch:min-h-11"
        >
          {options.map((choice) => (
            <option key={choice.value} value={choice.value} lang={choice.value}>
              {languageShortLabel(choice.value)}
            </option>
          ))}
        </select>
        <ChevronDown aria-hidden className="pointer-events-none absolute right-1 size-4 text-brand-strong" />
      </span>
    </div>
  );
}

/** What it does first: the two jobs side by side. */
function JobPick({
  job,
  suggested,
  onPick,
}: {
  job: FirstWorkJob | null;
  suggested: boolean;
  onPick: (job: FirstWorkJob) => void;
}) {
  return (
    <fieldset className={JOB_GROUP}>
      <legend className="mb-2 text-body font-semibold text-ink">What it does first</legend>
      <JobChoices name="first-job" chosen={job} onPick={onPick} />
      {suggested ? <p className="mt-2 text-meta text-ink-muted">{FIRST.workSuggested}</p> : null}
    </fieldset>
  );
}
