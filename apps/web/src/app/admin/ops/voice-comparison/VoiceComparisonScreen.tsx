"use client";

import Link from "next/link";
import { useEffect, useId, useMemo, useRef, useState, type Ref } from "react";
import clsx from "clsx";
import { Check, ChevronRight, Download, KeyRound, Pause, Play } from "lucide-react";

import { configHref } from "@/app/admin/ops/config/configSections";
import { FoldGroup, FoldSection, NOT_LOADED } from "@/app/c/[slug]/campaigns/FoldSection";
import { ActionButton, useActionFeedback, useAsyncAction } from "@/components/arc/feedback";
import { RadioGroup } from "@/components/arc/radio-group";
import { DataTable, type DataColumn } from "@/components/console/dataTable";
import { EmptyState } from "@/components/console/emptyState";
import { InfoTip } from "@/components/console/infoTip";
import { ListCard } from "@/components/console/listTools";
import { Panel } from "@/components/console/panel";
import { EVEN_ROWS, RowValue } from "@/components/console/rowValue";
import { Section, TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import {
  FIELD,
  FIELD_HINT,
  FIELD_LABEL,
  ProblemNotice,
  SECONDARY_BUTTON,
  Skeleton,
  formatCount,
  formatCountOf,
  formatIST,
} from "@/components/ui";
import { AGENT_LANGUAGES, LANGUAGE_NAMES, baseOf, languageLabel } from "@/lib/languageNames";
import { lookup } from "@/lib/lookup";
import { formatMs } from "@/lib/api/replyTimes";
import {
  MAX_PAIRS,
  MAX_SENTENCES,
  MAX_SENTENCE_CHARS,
  MAX_VOICES_PER_PROVIDER,
  downloadRoundCsv,
  pairCount,
  sentenceLines,
  useComparisonClip,
  useComparisonRound,
  useComparisonRounds,
  useComparisonSentences,
  useComparisonSetup,
  useComparisonSummary,
  useComparisonVoices,
  useFinishRound,
  useRateTrial,
  useStartRound,
  type ComparisonCandidate,
  type ComparisonVoices,
  type ComparisonRound,
  type ComparisonSummary,
  type ComparisonTrial,
} from "@/lib/api/opsVoiceComparison";
import { useArrivalFocus } from "@/lib/useArrivalFocus";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";

import { LeaveDraftDialog } from "@/components/admin/leaveDraft";
import { ReadFailure } from "@/components/admin/readFailure";

const PROVIDER_NAME: Record<string, string> = {
  cartesia: "Cartesia",
  sarvam: "Sarvam",
  gnani: "Gnani",
};
const providerName = (provider: string) =>
  lookup(PROVIDER_NAME, provider) ?? provider;
const SCORES = [1, 2, 3, 4, 5] as const;

/** The console's own green box: a browser's default one is small and blue. */
const TICK =
  "mt-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand focus-visible:ring-offset-2 touch:-mt-0.5";

export function VoiceComparisonScreen({
  enabled,
  roundId,
  onOpen,
  starting,
  onCancel,
}: {
  enabled: boolean;
  /** The round being listened to, or null for the list. */
  roundId: string | null;
  onOpen: (id: string) => void;
  /** The new round's form is open. */
  starting: boolean;
  /** Closes the form; absent while there is no round to go back to. */
  onCancel?: () => void;
}) {
  return (
    <>
      {roundId ? (
        <RoundPanel key={roundId} roundId={roundId} />
      ) : (
        <>
          {starting && <NewRoundCard enabled={enabled} onStarted={onOpen} onCancel={onCancel} />}
          <RoundsCard enabled={enabled} onOpen={onOpen} />
        </>
      )}
      <FoldGroup rows className={EVEN_ROWS}>
        <SetupRow enabled={enabled} />
      </FoldGroup>
    </>
  );
}

/** Titles take focus when their panel opens in place of what was pressed. */
const HELD_TITLE = "scroll-mt-20 rounded-sm outline-none";

/** What went wrong, under the button that was pressed, so the button stays where it was. */
function Refusal({ error, what }: { error: unknown; what: string }) {
  const said = useRef<HTMLDivElement>(null);
  const failed = error != null;
  useEffect(() => {
    if (failed) said.current?.scrollIntoView?.({ block: "nearest" });
  }, [failed]);
  return failed ? (
    <div ref={said} className="mt-3 scroll-mb-4">
      <ProblemNotice error={error} what={what} />
    </div>
  ) : null;
}

/** What a round is, and that nothing on this page reaches a client. */
const ABOUT = "Hear Cartesia, Sarvam and Gnani on the same lines, blind. No client is affected.";

// --- set-up ---------------------------------------------------------------------------

/** Which companies' voices can be compared now; open by itself while there are too few to compare. */
function SetupRow({ enabled }: { enabled: boolean }) {
  const setup = useComparisonSetup(enabled);
  const data = setup.data;
  const companies = data
    ? [
        { name: "Sarvam", ready: data.sarvam_ready, credential: "sarvam_voice_api_key" },
        { name: "Cartesia", ready: data.cartesia_ready, credential: "cartesia_api_key" },
        { name: "Gnani", ready: data.gnani_ready, credential: "gnani_api_key" },
      ]
    : [];
  const ready = companies.filter((each) => each.ready).map((each) => each.name);
  const missing = companies.filter((each) => !each.ready).map((each) => each.name);
  return (
    <FoldSection
      // Keyed on the first answer, so what it says decides whether the row stands open.
      key={setup.error ? "failed" : data ? "read" : "reading"}
      id="set-up"
      title="Set-up"
      tone="settings"
      icon={KeyRound}
      value={
        setup.error ? (
          <RowValue chip={NOT_LOADED()} tone="stop" />
        ) : data ? (
          <RowValue chip={missing.length > 0 ? `${missing.join(", ")} not ready` : null}>
            {ready.length > 0 ? `${ready.join(", ")} ready` : "None ready"}
          </RowValue>
        ) : null
      }
      done={data !== undefined && !setup.error && missing.length === 0}
      defaultOpen={Boolean(setup.error) || (data !== undefined && ready.length < 2)}
    >
      {setup.error ? (
        <ReadFailure
          error={setup.error}
          what="The set-up did not load."
          onRetry={() => void setup.refetch()}
        />
      ) : !data ? (
        <Skeleton rows={2} label="Checking the set-up" />
      ) : (
        <>
          <ul className="-my-2 divide-y divide-line">
            {companies.map((each) => (
              <ProviderReady key={each.name} {...each} />
            ))}
          </ul>
          {data.steps.length > 0 && (
            <ol className="mt-4 list-decimal space-y-1 border-t border-line pl-5 pt-3 text-body text-ink-muted">
              {data.steps.map((step) => (
                <li key={step}>{step}</li>
              ))}
            </ol>
          )}
        </>
      )}
    </FoldSection>
  );
}

function ProviderReady({ name, ready, credential }: { name: string; ready: boolean; credential: string }) {
  return (
    <li className="flex min-h-10 flex-wrap items-center justify-between gap-x-3 gap-y-1 py-2 text-body">
      <span className="font-emphasis text-ink">{name} voices</span>
      <span className="flex items-center gap-3">
        {!ready && (
          <Link
            href={configHref("credentials", { credential })}
            aria-label={`Open the ${name} key`}
            className={TEXT_ACTION}
          >
            Open the key
          </Link>
        )}
        <StatusPill tone={ready ? "ok" : "warn"}>{ready ? "Ready" : "Not ready"}</StatusPill>
      </span>
    </li>
  );
}

// --- a new round ----------------------------------------------------------------------

const sentenceCase = (word: string) => word.charAt(0).toUpperCase() + word.slice(1);

/**
 * The voices whose own language is the round's come first: a company lists a few hundred, mostly
 * in other languages, and several are one name in two of them.
 */
function nativeFirst(voices: ComparisonCandidate[], language: string): ComparisonCandidate[] {
  const own = (voice: ComparisonCandidate) => voice.language !== null && baseOf(voice.language) === baseOf(language);
  return [...voices.filter(own), ...voices.filter((voice) => !own(voice))];
}

const described = (voice: ComparisonCandidate) =>
  [voice.label, voice.language && languageLabel(voice.language), voice.gender && sentenceCase(voice.gender)].filter(Boolean).join(" · ");

function VoicePicks({
  legend,
  ready,
  language,
  voices,
  picked,
  onChange,
}: {
  legend: string;
  /** Its key is saved, so its voices can be heard. True while nobody has said. */
  ready: boolean;
  /** The round's. */
  language: string;
  voices: ComparisonCandidate[];
  picked: string[];
  onChange: (next: string[]) => void;
}) {
  const listed = nativeFirst(voices, language);
  const names = listed.map(described);
  return (
    <fieldset className="min-w-0">
      <legend className={FIELD_LABEL}>{legend}</legend>
      <span className={FIELD_HINT}>Up to {MAX_VOICES_PER_PROVIDER}.</span>
      {!ready ? (
        <p className="mt-2 text-body text-ink-muted">Its key is not saved yet: see Set-up below.</p>
      ) : voices.length === 0 ? (
        <p className="mt-2 text-body text-ink-muted">None listed yet.</p>
      ) : (
        <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto">
          {listed.map((voice) => {
            const checked = picked.includes(voice.vendor_id);
            const full = !checked && picked.length >= MAX_VOICES_PER_PROVIDER;
            return (
              <li key={voice.vendor_id}>
                <label className="flex items-start gap-2 py-0.5 text-body touch:min-h-11 touch:py-2.5">
                  <input
                    type="checkbox"
                    className={TICK}
                    checked={checked}
                    disabled={full}
                    onChange={() =>
                      onChange(
                        checked
                          ? picked.filter((id) => id !== voice.vendor_id)
                          : [...picked, voice.vendor_id],
                      )
                    }
                  />
                  <span className="min-w-0 break-words">
                    {voice.label}
                    <span className="text-ink-muted">{described(voice).slice(voice.label.length)}</span>
                    {names.filter((name) => name === described(voice)).length > 1 ? (
                      <span className="block text-meta text-ink-muted">{voice.vendor_id}</span>
                    ) : null}
                  </span>
                </label>
              </li>
            );
          })}
        </ul>
      )}
    </fieldset>
  );
}

function NewRoundCard({
  enabled,
  onStarted,
  onCancel,
}: {
  enabled: boolean;
  onStarted: (id: string) => void;
  onCancel?: () => void;
}) {
  const title = useRef<HTMLSpanElement>(null);
  // Opened by the header's button, which leaves with the press.
  const opened = onCancel !== undefined;
  useEffect(() => {
    if (opened) title.current?.focus();
  }, [opened]);
  const voices = useComparisonVoices(enabled);
  // Any language an agent can be stored in, staged ones included: an operator compares
  // voices for a language before any client is offered it. No admin route lists them, so
  // they are the generated union's, named from the one table.
  const [language, setLanguage] = useState<string>(AGENT_LANGUAGES[0] ?? "te-IN");
  const defaults = useComparisonSentences(enabled, language);
  // Held here: the form leaves the screen while another language's sentences load.
  const [draft, setDraft] = useState<RoundDraft>(NEW_ROUND);

  return (
    <Section
      panel
      title={
        <span ref={title} tabIndex={-1} className={HELD_TITLE}>
          New round
        </span>
      }
    >
      <label className="mb-5 block max-w-xs">
        <span className={FIELD_LABEL}>Language</span>
        <select className={FIELD} value={language} onChange={(event) => setLanguage(event.target.value)}>
          {AGENT_LANGUAGES.map((tag) => (
            <option key={tag} value={tag}>
              {LANGUAGE_NAMES[tag]}
            </option>
          ))}
        </select>
      </label>
      {voices.isError ? (
        <ReadFailure
          error={voices.error}
          what="The voices did not load."
          onRetry={() => void voices.refetch()}
        />
      ) : defaults.isError ? (
        <ReadFailure
          error={defaults.error}
          what="The sentences did not load."
          onRetry={() => void defaults.refetch()}
        />
      ) : voices.isPending || defaults.isPending ? (
        <Skeleton rows={4} label="Loading the voices" />
      ) : (
        <NewRoundForm
          draft={draft}
          onDraft={(patch) => setDraft((held) => ({ ...held, ...patch }))}
          language={language}
          voices={voices.data}
          defaultSentences={defaults.data.sentences}
          onStarted={onStarted}
          onCancel={onCancel}
        />
      )}
    </Section>
  );
}

interface RoundDraft {
  title: string;
  cartesia: string[];
  sarvam: string[];
  gnani: string[];
  /** The sentence box of each language whose own lines were changed. */
  sentences: Record<string, string>;
}

const NEW_ROUND: RoundDraft = { title: "", cartesia: [], sarvam: [], gnani: [], sentences: {} };

function NewRoundForm({
  draft,
  onDraft,
  language,
  voices,
  defaultSentences,
  onStarted,
  onCancel,
}: {
  draft: RoundDraft;
  onDraft: (patch: Partial<RoundDraft>) => void;
  language: string;
  voices: ComparisonVoices;
  defaultSentences: string[];
  onStarted: (id: string) => void;
  onCancel?: () => void;
}) {
  const start = useStartRound();
  // The same read the Set-up row makes, so it costs no request of its own.
  const setup = useComparisonSetup(true).data;
  const startFeedback = useActionFeedback(start, { errorDisplay: "inline" });
  const { title, cartesia, sarvam, gnani } = draft;
  const sentences = draft.sentences[language] ?? defaultSentences.join("\n");
  const [leaving, setLeaving] = useState(false);
  const dirty = JSON.stringify(draft) !== JSON.stringify(NEW_ROUND);
  useUnsavedGuard(dirty && !start.isSuccess);

  const lines = sentenceLines(sentences);
  const pairs = pairCount([cartesia.length, sarvam.length, gnani.length], lines.length);
  const tooMany = pairs > MAX_PAIRS;
  // Code points, which is what the server counts.
  const tooLong = lines.filter((line) => [...line].length > MAX_SENTENCE_CHARS).length;
  const sentenceProblem =
    lines.length > MAX_SENTENCES
      ? `Keep to ${MAX_SENTENCES} sentences: there are ${lines.length}.`
      : tooLong > 0
        ? `${tooLong} ${tooLong === 1 ? "sentence is" : "sentences are"} over ${MAX_SENTENCE_CHARS} characters.`
        : null;
  const canStart = sentenceProblem === null && pairs > 0 && !tooMany;
  const reason =
    canStart || tooMany ? null : (sentenceProblem ?? "Choose voices of two providers and at least one sentence.");
  const reasonId = useId();

  return (
        <form
          noValidate
          className="space-y-5"
          onSubmit={(event) => {
            event.preventDefault();
            if (!canStart) return;
            start.mutate(
              {
                title,
                language,
                cartesia_voice_ids: cartesia,
                sarvam_voice_ids: sarvam,
                gnani_voice_ids: gnani,
                sentences: lines,
              },
              { onSuccess: (round) => onStarted(round.id) },
            );
          }}
        >
          <label className="block">
            <span className={FIELD_LABEL}>Name (optional)</span>
            <input
              className={FIELD}
              value={title}
              maxLength={80}
              onChange={(event) => onDraft({ title: event.target.value })}
            />
          </label>
          <div className="grid grid-cols-1 gap-5 sm:grid-cols-3">
            <VoicePicks
              legend="Cartesia voices"
              ready={setup?.cartesia_ready ?? true}
              language={language}
              voices={voices.cartesia}
              picked={cartesia}
              onChange={(next) => onDraft({ cartesia: next })}
            />
            <VoicePicks
              legend="Sarvam voices"
              ready={setup?.sarvam_ready ?? true}
              language={language}
              voices={voices.sarvam}
              picked={sarvam}
              onChange={(next) => onDraft({ sarvam: next })}
            />
            <VoicePicks
              legend="Gnani voices"
              ready={setup?.gnani_ready ?? true}
              language={language}
              voices={voices.gnani}
              picked={gnani}
              onChange={(next) => onDraft({ gnani: next })}
            />
          </div>
          <label className="block">
            <span className={FIELD_LABEL}>Sentences, one per line</span>
            <span className={FIELD_HINT}>
              From our spoken style for {languageLabel(language)}. Up to {MAX_SENTENCES}, each at
              most {MAX_SENTENCE_CHARS} characters.
            </span>
            <textarea
              className={`${FIELD} min-h-48 resize-y`}
              value={sentences}
              onChange={(event) => onDraft({ sentences: { ...draft.sentences, [language]: event.target.value } })}
            />
          </label>
          <div>
            <div className="flex flex-wrap items-center justify-end gap-2 max-sm:[&>button]:flex-1">
              <div className="min-w-0 flex-1 text-meta text-ink-muted max-sm:basis-full">
                <p aria-live="polite">
                  {formatCountOf(pairs, "pair")} to rate.
                  {tooMany ? ` At most ${MAX_PAIRS}: choose fewer voices or sentences.` : ""}
                </p>
                {reason ? <p id={reasonId}>{reason}</p> : null}
              </div>
              {onCancel && (
                <button type="button" className={SECONDARY_BUTTON} onClick={() => (dirty ? setLeaving(true) : onCancel())}>
                  Cancel
                </button>
              )}
              {leaving && onCancel ? <LeaveDraftDialog onStay={() => setLeaving(false)} onLeave={onCancel} /> : null}
              <ActionButton
                type="submit"
                status={startFeedback.status}
                pendingLabel="Starting…"
                successLabel="Started"
                aria-describedby={reason ? reasonId : undefined}
                disabled={!canStart}
              >
                Start the round
              </ActionButton>
            </div>
            <Refusal error={start.error} what="The round was not started" />
          </div>
        </form>
  );
}

function RoundsCard({ enabled, onOpen }: { enabled: boolean; onOpen: (id: string) => void }) {
  const rounds = useComparisonRounds(enabled);
  const all = rounds.data?.rounds;
  if (rounds.error || !all || all.length === 0) {
    return (
      <Panel>
        {rounds.error ? (
          <ReadFailure error={rounds.error} what="The rounds did not load." onRetry={() => void rounds.refetch()} />
        ) : !all ? (
          <Skeleton rows={2} label="Loading the rounds" />
        ) : (
          <EmptyState align="start" message="No rounds yet." hint={ABOUT} />
        )}
      </Panel>
    );
  }
  const finished = all.filter((round) => round.finished_at).length;
  return (
    <div className="flex min-w-0 flex-col gap-3">
      <ListCard>
        <ul aria-label="Rounds" className="divide-y divide-line">
          {all.map((round) => (
            <li
              key={round.id}
              className="relative flex min-h-14 flex-wrap items-center gap-x-4 gap-y-1 px-(--panel-x) py-2.5 transition-colors duration-(--duration-fast) hover:bg-ink/[0.03] sm:flex-nowrap"
            >
              {/* The whole row opens the round. */}
              <button
                type="button"
                aria-label={`Open ${round.title}`}
                onClick={() => onOpen(round.id)}
                className="min-w-0 text-left text-body font-semibold text-ink [overflow-wrap:anywhere] after:absolute after:inset-0 focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-brand max-sm:flex-1 max-sm:basis-[calc(100%-8rem)] sm:w-1/3"
              >
                {round.title}
              </button>
              <span className="min-w-0 flex-1 text-body text-ink-muted max-sm:order-last max-sm:basis-full max-sm:text-meta">
                {formatIST(round.created_at)}
              </span>
              {round.finished_at ? (
                <StatusPill tone="ok">Finished</StatusPill>
              ) : (
                <StatusPill tone="warn">
                  {round.rated} of {round.pairs} rated
                </StatusPill>
              )}
              <ChevronRight aria-hidden className="h-4 w-4 shrink-0 text-ink-faint max-sm:hidden" />
            </li>
          ))}
        </ul>
      </ListCard>
      <p className="text-meta text-ink-muted">
        {formatCountOf(all.length, "round")}, {finished} finished.
        <InfoTip label="Rounds">{ABOUT}</InfoTip>
      </p>
    </div>
  );
}

// --- listening --------------------------------------------------------------------------

/** The one clip playing: pressing play on the other side pauses the first. */
let playing: HTMLAudioElement | null = null;

function ClipButton({
  trialId,
  side,
  buttonRef,
}: {
  trialId: string;
  side: "a" | "b";
  buttonRef?: Ref<HTMLButtonElement>;
}) {
  const name = side === "a" ? "Voice A" : "Voice B";
  const [requested, setRequested] = useState(false);
  const [isPlaying, setIsPlaying] = useState(false);
  const [src, setSrc] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const clip = useComparisonClip(trialId, side, requested);

  useEffect(() => {
    if (!clip.data) return;
    const url = URL.createObjectURL(clip.data);
    setSrc(url);
    return () => {
      URL.revokeObjectURL(url);
      setSrc(null);
    };
  }, [clip.data]);

  useEffect(() => {
    const element = audio.current;
    if (src && element && requested) {
      if (playing && playing !== element) playing.pause();
      playing = element;
      void Promise.resolve(element.play()).catch(() => setIsPlaying(false));
    }
  }, [src, requested]);

  function toggle() {
    const element = audio.current;
    if (!requested) {
      setRequested(true);
      return;
    }
    // A failed load leaves the element with no source, so play() would reject silently.
    if (clip.error) {
      void clip.refetch();
      return;
    }
    if (!element) return;
    if (element.paused) {
      if (playing && playing !== element) playing.pause();
      playing = element;
      void Promise.resolve(element.play()).catch(() => setIsPlaying(false));
    } else {
      element.pause();
    }
  }

  return (
    <div className="flex items-center gap-2">
      <ActionButton
        ref={buttonRef}
        variant="secondary"
        // Room for the sentence above it, when focus brings it into view.
        className="scroll-mt-56"
        aria-label={`${isPlaying ? "Pause" : "Play"} ${name}`}
        onClick={toggle}
        status={clip.isFetching ? "pending" : "idle"}
        pendingLabel={name}
      >
        {isPlaying ? <Pause aria-hidden className="h-4 w-4" /> : <Play aria-hidden className="h-4 w-4" />}
        {name}
      </ActionButton>
      {clip.error && (
        <span className="text-meta text-danger" role="alert">
          {name} did not load. Press it to try again.
        </span>
      )}
      {/* eslint-disable-next-line jsx-a11y/media-has-caption -- The clip exists to be HEARD:
          how the voice sounds is a sensory experience no caption carries (WCAG 1.2.1's
          sensory exception); the words spoken are printed above it. */}
      <audio
        ref={audio}
        src={src ?? undefined}
        onPlay={() => setIsPlaying(true)}
        onPause={() => setIsPlaying(false)}
        onEnded={() => setIsPlaying(false)}
      />
    </div>
  );
}

function ScoreChoice({
  name,
  legend,
  value,
  onChange,
}: {
  name: string;
  legend: string;
  value: number | null;
  onChange: (score: number) => void;
}) {
  return (
    <fieldset className="min-w-0">
      <legend className={FIELD_LABEL}>{legend}</legend>
      {/* Radios drawn as five buttons: the chosen one green, and still one radio group. */}
      <div className="mt-1 flex flex-wrap gap-2">
        {SCORES.map((score) => (
          <label key={score} className="relative">
            <input
              type="radio"
              name={name}
              checked={value === score}
              onChange={() => onChange(score)}
              className="peer absolute inset-0 cursor-pointer opacity-0"
            />
            <span
              className="flex h-9 min-w-10 items-center justify-center rounded-md border border-line bg-surface px-3 text-body font-semibold tabular-nums text-ink peer-hover:bg-ink/[0.04] peer-checked:border-brand-strong peer-checked:bg-brand-soft peer-checked:text-brand-strong peer-focus-visible:ring-2 peer-focus-visible:ring-brand touch:h-11 touch:min-w-11"
            >
              {score}
            </span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}

interface PairScores {
  a: number | null;
  b: number | null;
  preference: "a" | "b" | "none" | null;
}

function PairCard({
  roundId,
  language,
  trial,
  total,
  last,
  takesFocus,
  scores: { a, b, preference },
  onScore,
  onSave,
  onSaved,
}: {
  roundId: string;
  /** The round's language (BCP-47), for the sentence's `lang` and so its script's font. */
  language: string;
  trial: ComparisonTrial;
  total: number;
  /** Every pair is rated: finishing the round is the main button now. */
  last: boolean;
  /** This pair took the place of one just saved, and the button that was pressed went with it. */
  takesFocus: boolean;
  scores: PairScores;
  onScore: (patch: Partial<PairScores>) => void;
  /** Before the save is sent. */
  onSave: () => void;
  onSaved: () => void;
}) {
  const voiceA = useRef<HTMLButtonElement>(null);
  const arrived = useRef(takesFocus);
  useEffect(() => {
    if (arrived.current) voiceA.current?.focus();
  }, []);
  const rate = useRateTrial(roundId);
  const rateFeedback = useActionFeedback(rate, { errorDisplay: "inline" });
  const complete = a !== null && b !== null && preference !== null;

  return (
    <section aria-labelledby={`pair-${trial.id}`} className="space-y-4">
      <h3 id={`pair-${trial.id}`} className="text-body font-semibold text-ink">
        Pair {trial.position} of {total}
      </h3>
      <p
        lang={baseOf(language) || undefined}
        className="break-words rounded-md bg-ink/[0.03] p-3 text-transcript"
      >
        {trial.sentence}
      </p>
      <p className={FIELD_HINT}>1 is robotic, 5 sounds like a person.</p>
      <div className="flex flex-col gap-4 sm:flex-row sm:gap-8">
        <div className="space-y-2">
          <ClipButton trialId={trial.id} side="a" buttonRef={voiceA} />
          <ScoreChoice
            name={`a-${trial.id}`}
            legend="Voice A: how natural?"
            value={a}
            onChange={(score) => onScore({ a: score })}
          />
        </div>
        <div className="space-y-2">
          <ClipButton trialId={trial.id} side="b" />
          <ScoreChoice
            name={`b-${trial.id}`}
            legend="Voice B: how natural?"
            value={b}
            onChange={(score) => onScore({ b: score })}
          />
        </div>
      </div>
      <RadioGroup
        inline
        label="Which would you rather a caller heard?"
        value={preference}
        onChange={(value) => onScore({ preference: value as PairScores["preference"] })}
        options={[
          { value: "a", label: "Voice A" },
          { value: "b", label: "Voice B" },
          { value: "none", label: "No preference" },
        ]}
      />
      <div className="space-y-1.5">
        <ActionButton
          variant={last ? "secondary" : "primary"}
          status={rateFeedback.status}
          pendingLabel="Saving…"
          successLabel="Saved"
          waitingFor={complete ? null : "Score both voices and choose one first."}
          onClick={() => {
            if (a === null || b === null || preference === null) return;
            onSave();
            rate.mutate(
              {
                trialId: trial.id,
                body: { rating_a: a, rating_b: b, preference },
              },
              { onSuccess: onSaved },
            );
          }}
        >
          {last ? "Save this pair" : "Save and next"}
        </ActionButton>
        <Refusal error={rate.error} what="This pair was not saved" />
      </div>
    </section>
  );
}

/** How many voices of each provider a round holds: "2 Cartesia, 1 Sarvam and 1 Gnani voices". */
function inRound(round: ComparisonRound): string {
  const held = [
    [round.cartesia_voices, "Cartesia"],
    [round.sarvam_voices, "Sarvam"],
    [round.gnani_voices, "Gnani"],
  ]
    .filter(([count]) => Number(count) > 0)
    .map(([count, name]) => `${count} ${name}`);
  return `${[held.slice(0, -1).join(", "), held.at(-1)].filter(Boolean).join(" and ")} voices`;
}

function RoundPanel({ roundId }: { roundId: string }) {
  const { ref: title, arrive } = useArrivalFocus<HTMLSpanElement>();
  // The panel takes the place of the button that opened it, or of a form far down the page.
  useEffect(() => title.current?.focus(), [title]);
  const round = useComparisonRound(roundId);
  const finish = useFinishRound(roundId);
  const finishFeedback = useActionFeedback(finish, { errorDisplay: "inline" });
  useEffect(() => {
    if (finishFeedback.status === "success") arrive();
  }, [finishFeedback.status, arrive]);
  const [index, setIndex] = useState<number | null>(null);
  const [moved, setMoved] = useState(false);
  const [listed, setListed] = useState(false);
  const pairsId = useId();
  const data = round.data;
  // Kept for the whole round, so a look at another pair does not lose the scores of this one.
  const [unsaved, setUnsaved] = useState<Record<string, PairScores>>({});
  useUnsavedGuard(Object.keys(unsaved).length > 0);
  const scoresOf = (trial: ComparisonTrial): PairScores =>
    unsaved[trial.id] ?? { a: trial.rating_a, b: trial.rating_b, preference: trial.preference };

  // Open on the first pair not yet rated.
  const firstOpen = useMemo(
    () =>
      data
        ? Math.max(
            0,
            data.trials.findIndex((t) => !t.rated),
          )
        : 0,
    [data],
  );
  const at = index ?? firstOpen;
  const current = data?.trials[at];
  const allRated = data !== undefined && data.rated >= data.pairs;
  const unsavedAt = data?.trials.find((trial) => unsaved[trial.id] !== undefined);

  /** On to the next pair not rated yet, after this one or from the start. */
  const next = () => {
    if (!data) return;
    const open = data.trials.map((trial, i) => i).filter((i) => i !== at && !data.trials[i]?.rated);
    const to = open.find((i) => i > at) ?? open[0];
    if (to === undefined) return;
    setMoved(true);
    setIndex(to);
  };

  return (
    <Section
      panel
      title={
        <span ref={title} tabIndex={-1} className={HELD_TITLE}>
          {data?.title ?? "Round"}
        </span>
      }
    >
      {round.error ? (
        <ReadFailure
          error={round.error}
          what="The round did not load."
          onRetry={() => void round.refetch()}
        />
      ) : !data ? (
        <Skeleton rows={4} label="Loading the round" />
      ) : data.finished_at ? (
        <Reveal round={data} />
      ) : (
        <div className="space-y-6">
          <p className="text-body text-ink-muted" aria-live="polite">
            {data.rated} of {data.pairs} rated. {inRound(data)}; which is which stays hidden until
            you finish.
          </p>
          {current && (
            <PairCard
              key={current.id}
              roundId={roundId}
              language={data.language}
              trial={current}
              total={data.pairs}
              last={allRated}
              takesFocus={moved}
              // Until one is chosen the pair is the first not rated, which this save changes as the
              // round is read again: held here, the card is still there to hand on to the next.
              onSave={() => setIndex(at)}
              scores={scoresOf(current)}
              onScore={(patch) =>
                setUnsaved((held) => ({ ...held, [current.id]: { ...scoresOf(current), ...held[current.id], ...patch } }))
              }
              onSaved={() => {
                setUnsaved((held) => Object.fromEntries(Object.entries(held).filter(([id]) => id !== current.id)));
                next();
              }}
            />
          )}
          <div>
            {/* Thirty-six buttons fill half a phone's screen between Save and Finish. */}
            <button
              type="button"
              aria-expanded={listed}
              aria-controls={pairsId}
              className={`${TEXT_ACTION} sm:hidden`}
              onClick={() => setListed((was) => !was)}
            >
              {listed ? "Hide the pairs" : "All pairs"}
            </button>
            <nav id={pairsId} aria-label="Pairs" className={`flex flex-wrap gap-2 max-sm:mt-2 ${listed ? "" : "max-sm:hidden"}`}>
              {data.trials.map((trial, i) => (
                <button
                  key={trial.id}
                  type="button"
                  aria-current={trial.id === current?.id ? "true" : undefined}
                  aria-label={`Pair ${trial.position}${trial.rated ? ", rated" : ""}`}
                  className={clsx(
                    "inline-flex h-9 min-w-9 items-center justify-center gap-1 rounded-md border px-2 text-meta tabular-nums focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:h-11 touch:min-w-11",
                    trial.rated ? "bg-brand-soft text-brand-strong" : "bg-surface text-ink hover:bg-ink/[0.04]",
                    trial.id === current?.id ? "border-brand-strong font-semibold" : "border-line",
                  )}
                  onClick={() => {
                    setMoved(false);
                    setIndex(i);
                  }}
                >
                  {trial.rated ? <Check aria-hidden className="h-3 w-3" /> : null}
                  {trial.position}
                </button>
              ))}
            </nav>
          </div>
          <div className="space-y-1.5">
            <ActionButton
              variant={allRated ? "primary" : "secondary"}
              status={finishFeedback.status}
              pendingLabel="Finishing…"
              successLabel="Finished"
              // Finishing shows which voice was which, so a score still unsaved could never be saved.
              waitingFor={!allRated ? "Rate every pair first." : unsavedAt ? `Save pair ${unsavedAt.position} first.` : null}
              onClick={() => finishFeedback.run()}
            >
              Finish and show providers
            </ActionButton>
            <Refusal error={finish.error} what="The round was not finished" />
          </div>
        </div>
      )}
    </Section>
  );
}

// --- the reveal -----------------------------------------------------------------------

function score(value: number | null | undefined): string {
  return value === null || value === undefined ? "–" : value.toFixed(2);
}

type ProviderResult = ComparisonSummary["providers"][number];
type VoiceResult = ComparisonSummary["voices"][number];

const FIGURE = "tabular-nums whitespace-nowrap";

function providerColumns(pairs: number): DataColumn<ProviderResult>[] {
  return [
    {
      id: "provider",
      header: "Provider",
      className: "font-emphasis",
      cell: (p) => providerName(p.provider),
    },
    { id: "natural", header: "Naturalness, of 5", align: "right", className: FIGURE, cell: (p) => score(p.mean_naturalness) },
    { id: "preferred", header: "Preferred", align: "right", className: FIGURE, cell: (p) => `${p.preferred} of ${pairs}` },
    {
      id: "characters",
      header: "Characters spoken",
      align: "right",
      className: FIGURE,
      cell: (p) => formatCount(p.characters),
    },
  ];
}

const VOICE_COLUMNS: DataColumn<VoiceResult>[] = [
  {
    id: "voice",
    header: "Voice",
    width: "grow",
    className: "font-emphasis",
    cell: (v) => v.label,
  },
  { id: "provider", header: "Provider", cell: (v) => providerName(v.provider) },
  { id: "natural", header: "Naturalness, of 5", align: "right", className: FIGURE, cell: (v) => score(v.mean_naturalness) },
  { id: "preferred", header: "Preferred", align: "right", className: FIGURE, cell: (v) => `${v.preferred} of ${v.heard}` },
  { id: "made", header: "Made in", align: "right", className: FIGURE, cell: (v) => formatMs(v.made_ms) },
];

function Reveal({ round }: { round: ComparisonRound }) {
  const summary = useComparisonSummary(round.id, true);
  const download = useAsyncAction(() => downloadRoundCsv(round.id), { errorDisplay: "inline" });
  const data = summary.data;
  if (summary.error) {
    return (
      <ReadFailure error={summary.error} what="The results did not load." onRetry={() => void summary.refetch()} />
    );
  }
  if (!data) return <Skeleton rows={4} label="Loading the results" />;
  return (
    <div className="space-y-6 text-body">
      <div className="space-y-2">
        <DataTable
          label="Each provider, revealed"
          rows={data.providers}
          columns={providerColumns(data.pairs)}
          getRowId={(p) => p.provider}
        />
        <p className="text-meta text-ink-muted">
          No preference in {data.no_preference} of {formatCountOf(data.pairs, "pair")}.
        </p>
      </div>
      <DataTable
        label="Each voice, revealed"
        rows={data.voices}
        columns={VOICE_COLUMNS}
        getRowId={(v) => `${v.provider}-${v.vendor_id}`}
      />
      <div className="space-y-2 text-meta text-ink-muted">
        <p>
          Made in: the whole clip, from this server. How soon a caller hears a voice is measured where the call loop
          runs.
        </p>
        <p>{data.cost_note}</p>
      </div>
      <div>
        <ActionButton
          variant="secondary"
          status={download.status}
          pendingLabel="Downloading…"
          successLabel="Downloaded"
          onClick={() => download.run()}
        >
          <Download aria-hidden className="h-4 w-4" />
          Export CSV
        </ActionButton>
        <Refusal error={download.error} what="The file was not downloaded" />
      </div>
    </div>
  );
}
