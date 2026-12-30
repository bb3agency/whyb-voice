"use client";

import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

import { PART } from "@/components/onboarding/stage";
import { TEXT_ACTION } from "@/components/console/section";
import { useActionFeedback } from "@/components/arc/feedback";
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
import { Why } from "@/components/why";

import { BriefComposer } from "./BriefComposer";
import { BriefKnowledge, NO_DRAFT, useBriefKnowledge, type HoldKnowledgeDraft, type KnowledgeDraft } from "./BriefKnowledge";
import { JOB_GROUP, JobChoices } from "./JobChoice";
import { GuideStep } from "./guide";
import { FIRST } from "../../_ui/copy";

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
 * the audio is deleted as soon as it is heard. Tell it more about your business (a website, files, a note) is one
 * optional part under the box (`BriefKnowledge`), and a file may be dropped anywhere on the card.
 * Continue never waits for that part: the server waits for what is still being read (D-1351).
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
  knowledgeDraft = NO_DRAFT,
  onKnowledgeDraft,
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
  /** The same, for an address or a note typed and not yet sent. */
  knowledgeDraft?: KnowledgeDraft;
  onKnowledgeDraft?: HoldKnowledgeDraft;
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
  const [hearing, setHearing] = useState(false);
  const knowledge = useBriefKnowledge(run, knowledgeDraft, onKnowledgeDraft);
  const { files } = knowledge;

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

  const waitingFor = briefWaitingFor({ hearing, noJob: job === null });
  const submit = () => {
    if (job === null) return;
    holdCardPick(slug, { job });
    knowledge.sendTyped();
    save.mutate({ brief: text.trim(), job }, { onSuccess: onDone });
  };

  return (
    <div className="flex min-w-0 grow flex-col" onDragOver={files.onDragOver} onDragLeave={files.onDragLeave} onDrop={files.onDrop}>
      <GuideStep
        title={BRIEF_TITLE}
        titleId={titleId}
        hint={
          <>
            {/* One line, so words of ours in the box are said to be ours without a line of their own. */}
            <span>{fromDetails ? "Written from your business profile. Change anything." : FIRST.briefHint}</span>{" "}
            <Why inline>Pip trains your agents from this and writes their first script.</Why>
          </>
        }
        primary="Continue"
        status={saveFeedback.status}
        pendingLabel="Saving…"
        waitingFor={waitingFor}
        onSubmit={submit}
        aside={
          pipOff === null ? (
            <button type="button" className={TEXT_ACTION} onClick={onPip}>
              Talk it through with {ASSISTANT_NAME}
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
          dragging={files.dragging}
          onFocus={adopt}
          onText={setBrief}
          onAppend={append}
          onHearing={setHearing}
        />

        <BriefKnowledge knowledge={knowledge} />

        {/* The language stands at the end of the jobs' own line. It is laid over that line, not put in
            it, because it is not one of the jobs. */}
        <div className="@container">
          <div className="grid grid-cols-1">
            <div className="relative col-start-1 row-start-1 -mt-2 self-start justify-self-end touch:-mt-2.5">
              <LanguagePick value={language} choices={languages.choices} onChange={pickLanguage} />
            </div>
            <div className="col-start-1 row-start-1 min-w-0">
              <JobPick job={job} suggested={suggested !== null} onPick={pickJob} />
            </div>
          </div>
        </div>

        {pipOff !== null ? <p className="text-meta text-ink-muted">{pipOff}</p> : null}
        {save.error ? <ProblemNotice error={save.error} /> : null}
      </GuideStep>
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
    <div className="flex items-center text-base text-ink-muted">
      <label htmlFor={id}>
        <span aria-hidden>Speaks</span>
        <span className="sr-only">Speaks first in</span>
      </label>
      <span className="relative inline-flex items-center">
        <select
          id={id}
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="field-sizing-content min-h-8 cursor-pointer appearance-none rounded-md bg-transparent pr-6 pl-1.5 text-base font-emphasis text-brand-strong transition-colors duration-(--duration-fast) hover:bg-brand/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:min-h-11"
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
      <legend className={`mb-3 ${PART}`}>What it does first</legend>
      <JobChoices name="first-job" chosen={job} onPick={onPick} />
      {suggested ? <p className="mt-2 text-meta text-ink-muted">{FIRST.workSuggested}</p> : null}
    </fieldset>
  );
}
