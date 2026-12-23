"use client";

import { useEffect, useId, useRef, useState } from "react";
import { useQueryClient } from "@tanstack/react-query";
import { ArrowRight } from "lucide-react";

import { useActionFeedback } from "@/components/arc/feedback";
import { CHOICE_OFF, CHOICE_ON } from "@/components/console/choiceCard";
import { ClientEngineVoices } from "@/components/engineCatalogueList";
import { Field } from "@/components/arc/field";
import { FIELD, ProblemNotice } from "@/components/ui";
import { agentNameProblem } from "@/lib/agentNameProblem";
import { useAgentLanguages } from "@/lib/api/agentLanguages";
import type { Agent } from "@/lib/api/agents";
import { workspaceKey } from "@/lib/api/campaignWorkspace";
import { useEngineCatalogue } from "@/lib/api/engineCatalogue";
import { inboundLineKeys } from "@/lib/api/inboundLines";
import { useSaveFirstAgent, useStartFirstWork, type FirstRun } from "@/lib/api/firstRun";
import { useClientSession } from "@/lib/api/session";
import {
  forgetCardPick,
  jobToPost,
  languageGlyph,
  languageShortLabel,
  readCardPick,
  type FirstWork,
  type FirstWorkJob,
} from "@/lib/firstAgent";

import { ChipChoice, StepScreen } from "./shell";
import { FIRST } from "../../_ui/copy";
import { AGENT_NAME_MAX_CHARS } from "@/lib/textLimits";

/**
 * STEP 2, NAME AND VOICE (Phase 3b, founder 16 Nov 2026): the agent is staff, a name, a
 * voice and its languages, and nothing it says is written here.
 *
 * The name starts as the default agent's (`run.default_agent`, set in the admin console).
 * Pressing the step's button makes the agent with the default voice for its language; the
 * voice picker then shows that voice chosen, with the others to play and pick. A name or
 * language changed later is saved by the same button before the next step; a new main
 * language has the work's script written again in it, unless the owner wrote it.
 *
 * The job picked on the first card is posted here, right after `PUT /v1/first-run/agent`
 * makes the agent (the first moment the server takes it), so Pip writes what it says while
 * the owner plays voices. With no job held (another device, cleared storage) the step goes
 * on to the "What first?" screen instead, once.
 */
export function AgentStep({
  run,
  agent,
  work,
  slug,
  defaultLanguage,
  onBack,
  onDone,
}: {
  run: FirstRun;
  agent: Agent | null;
  work: FirstWork | null;
  slug: string;
  defaultLanguage: string;
  onBack: () => void;
  /** Where to next: Hear it once a work exists, else the fallback "What first?". */
  onDone: (next: "hear" | "work") => void;
}) {
  const session = useClientSession();
  const queries = useQueryClient();
  const save = useSaveFirstAgent(session);
  // The server's list for this account (D-855): a staged language switched on for it is a
  // tile here like the three every account has. The parent renders this step once it is in.
  const languages = useAgentLanguages(session);
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const start = useStartFirstWork(session);
  const startFeedback = useActionFeedback(start, { errorDisplay: "inline" });
  // Continue pressed while the job posted on the agent's creation is still on its way: the voices
  // can be heard meanwhile, so the button only waits once it is pressed.
  const [quiet, setQuiet] = useState(false);
  const [leaving, setLeaving] = useState(false);
  useEffect(() => {
    if (!leaving) return;
    if (start.isSuccess) onDone("hear");
    else if (start.isError) setLeaving(false);
  }, [leaving, start.isSuccess, start.isError, onDone]);
  const nameId = useId();
  const [name, setName] = useState(agent?.name ?? run.default_agent.name);
  const [primary, setPrimary] = useState(agent?.language_primary ?? run.language_primary ?? defaultLanguage);
  const [extra, setExtra] = useState<string[]>(
    agent?.reply_languages.slice(1) ?? (run.language_primary ? run.languages_extra : languages.extraFor(defaultLanguage)),
  );
  const [nameless, setNameless] = useState(false);
  const trimmed = name.trim();
  // A refusal about the name stands at the name, until it is changed.
  const refusedName = save.variables?.name === trimmed ? agentNameProblem(save.error) : null;
  const nameError = nameless && trimmed === "" ? "Give it a name." : refusedName;
  const nameBox = useRef<HTMLInputElement>(null);
  useEffect(() => {
    if (refusedName !== null) nameBox.current?.focus();
  }, [refusedName]);

  const catalogue = useEngineCatalogue(session);
  const voiceListed =
    agent?.engine_voice_id != null &&
    catalogue.data?.voices.some((voice) => voice.voice_id === agent.engine_voice_id) === true;
  // The voices are drawn below the fields once the agent is made: the press leads to them.
  const voiceHeading = useRef<HTMLHeadingElement>(null);
  const made = agent !== null;
  const wasMade = useRef(made);
  useEffect(() => {
    if (made && !wasMade.current) {
      voiceHeading.current?.focus({ preventScroll: true });
      voiceHeading.current?.scrollIntoView?.({ block: "start" });
    }
    wasMade.current = made;
  }, [made]);
  const changed =
    agent === null ||
    trimmed !== agent.name ||
    primary !== agent.language_primary ||
    extra.join() !== agent.reply_languages.slice(1).join();

  const choosePrimary = (tag: string) => {
    setPrimary(tag);
    setExtra((current) => current.filter((other) => other !== tag));
  };
  const post = (job: FirstWorkJob, then?: () => void) =>
    start.mutate(
      { job },
      {
        onSuccess: () => {
          forgetCardPick(slug);
          then?.();
        },
      },
    );
  const finish = () => {
    setQuiet(false);
    if (start.isPending) {
      setLeaving(true);
      return;
    }
    const job = jobToPost(readCardPick(slug).job, run, work);
    if (job === null) onDone(work !== null ? "hear" : "work");
    else post(job, () => onDone("hear"));
  };
  const submit = () => {
    if (trimmed === "") {
      setNameless(true);
      nameBox.current?.focus();
      return;
    }
    if (!changed) {
      finish();
      return;
    }
    save.mutate(
      { name: trimmed, language_primary: primary, languages_extra: extra },
      {
        onSuccess: () => {
          if (agent !== null) {
            // A new main language has Pip write the work again (`first_run.work.save_agent`):
            // read it again, so Hear it follows the rewrite rather than the old words.
            if (work !== null && primary !== agent.language_primary) {
              void queries.invalidateQueries({
                queryKey:
                  work.kind === "line"
                    ? inboundLineKeys.one(session.orgSlug, work.id)
                    : workspaceKey(session.orgSlug, work.id),
              });
            }
            finish();
            return;
          }
          // A new agent stays on this step, so its voice can be heard and changed first;
          // its job goes to the server now, so the script is written meanwhile.
          const job = jobToPost(readCardPick(slug).job, run, work);
          if (job !== null) {
            setQuiet(true);
            post(job);
          }
        },
      },
    );
  };
  const starting = start.isPending && quiet ? "idle" : startFeedback.status;
  const status = start.isPending || start.isError ? starting : saveFeedback.status;

  return (
    <StepScreen
      // The voice picker is a form of its own, so the step is never one: changing from one to the
      // other when the agent is made would draw the whole step again, from the top.
      asForm={false}
      title="Name your agent and pick its voice"
      hint={FIRST.agentHint}
      onBack={onBack}
      primary={
        <>
          {agent === null ? "Choose its voice" : "Continue"}
          <ArrowRight aria-hidden className="h-4 w-4" />
        </>
      }
      status={status}
      pendingLabel={agent === null ? "Getting its voices…" : "Saving…"}
      onSubmit={submit}
    >
      <Field
        id={nameId}
        label={<span className="text-heading text-ink">Its name</span>}
        hint={<span className="text-ink-muted">{FIRST.nameHint}</span>}
        error={nameError}
      >
        {(control) => (
          <input
            {...control}
            ref={nameBox}
            value={name}
            maxLength={AGENT_NAME_MAX_CHARS}
            autoComplete="off"
            onChange={(event) => setName(event.target.value)}
            onKeyDown={(event) => {
              // Not while an Indian-language keyboard is still composing the letter.
              if (event.key !== "Enter" || event.nativeEvent.isComposing) return;
              event.preventDefault();
              if (status !== "pending") submit();
            }}
            className={`${FIELD} mt-2 w-full text-[1rem] sm:max-w-xs`}
          />
        )}
      </Field>

      <fieldset>
        <legend className="text-heading text-ink">Which language does it speak first?</legend>
        <p className="text-meta text-ink-muted">{FIRST.languageHint}</p>
        <div className="mt-2 grid grid-cols-3 gap-2">
          {languages.choices.map((language) => (
            <LanguageTile
              key={language.value}
              tag={language.value}
              checked={primary === language.value}
              onChange={() => choosePrimary(language.value)}
            />
          ))}
        </div>
      </fieldset>

      <fieldset className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <legend className="sr-only">It also speaks</legend>
        <span aria-hidden className="text-body font-semibold text-ink">
          It also speaks
        </span>
        <div className="flex flex-wrap gap-2">
          {languages.choices.filter((language) => language.value !== primary).map((language) => (
            <ChipChoice
              key={language.value}
              type="checkbox"
              name="also"
              value={language.value}
              size="sm"
              checked={extra.includes(language.value)}
              onChange={(on) =>
                setExtra((current) => (on ? [...current, language.value] : current.filter((tag) => tag !== language.value)))
              }
            >
              <span lang={language.value} aria-hidden className="font-semibold">
                {languageGlyph(language.value)}
              </span>
              {languageShortLabel(language.value)}
            </ChipChoice>
          ))}
        </div>
        <span className="text-meta text-ink-muted">{FIRST.switches}</span>
      </fieldset>

      {agent ? (
        <section aria-labelledby="first-agent-voice">
          <h3
            ref={voiceHeading}
            id="first-agent-voice"
            tabIndex={-1}
            className="scroll-mt-4 text-heading text-ink focus:outline-none"
          >
            Its voice
          </h3>
          <p className="mb-2 text-meta text-ink-muted">
            {voiceListed ? "Play a few. The one ticked is its voice now." : "Play a few, then pick one."}
          </p>
          <ClientEngineVoices session={session} agentId={agent.id} />
        </section>
      ) : null}

      {save.error && refusedName === null ? <ProblemNotice error={save.error} /> : null}
      {start.error ? <ProblemNotice error={start.error} /> : null}
    </StepScreen>
  );
}

/** A language as a tile: its own script's syllable, then its name. */
function LanguageTile({ tag, checked, onChange }: { tag: string; checked: boolean; onChange: () => void }) {
  return (
    <label
      className={`press flex min-h-12 min-w-0 cursor-pointer flex-col items-center gap-1 rounded-card border px-2 py-2 max-sm:text-center sm:flex-row sm:gap-2.5 sm:px-2.5 transition-[border-color,box-shadow] duration-(--duration-fast) has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong has-[:focus-visible]:ring-offset-2 ${
        checked ? CHOICE_ON : CHOICE_OFF
      }`}
    >
      <input type="radio" name="language" value={tag} checked={checked} onChange={onChange} className="sr-only" />
      <span
        aria-hidden
        lang={tag}
        className={`grid h-8 w-8 shrink-0 place-items-center rounded-lg text-body font-semibold transition-colors duration-(--duration-fast) ${
          checked ? "bg-brand-strong text-white" : "bg-brand-soft text-brand-strong"
        }`}
      >
        {languageGlyph(tag)}
      </span>
      <span className={`min-w-0 truncate text-body ${checked ? "font-semibold text-ink" : "text-ink"}`}>
        {languageShortLabel(tag)}
      </span>
    </label>
  );
}
