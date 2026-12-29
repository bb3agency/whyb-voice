"use client";

/**
 * CHOOSING A VOICE, in a drawer over the agent's page (founder, 29 Dec 2026, D-1330): Clear or
 * Studio with its price on the choice, one row of filters, and each voice one row to hear and to
 * pick. Nothing changes until the button at the foot is pressed, and it names the voice.
 *
 * The rules are the shelf's (`lib/voiceShelf`) and the save is `saveControl`; only the drawing is
 * here. Closing without pressing the button keeps the voice in use, so a pick is not guarded as
 * unsaved typing is.
 */

import { useId, useState, type ReactNode } from "react";
import { Check } from "lucide-react";

import { ActionButton, retryCanCure, useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { PickChip } from "@/components/callSentence";
import { InfoTip } from "@/components/console/infoTip";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { RUNGS, loadedState, saveControl, savedWords, shortReason, useVoiceSurcharge } from "@/components/engineCatalogueList";
import { FootedDrawer, FormFoot } from "@/components/formFoot";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice } from "@/components/ui";
import { SilentDisc, VoiceDisc, VoiceWave, voiceLight } from "@/components/voiceDisc";
import { useVoiceClip } from "@/components/voicePreviewButton";
import { useUpdateAgent, type Agent } from "@/lib/api/agents";
import type { Session } from "@/lib/api/client";
import { useEngineCatalogue, type EngineCatalogueVoice } from "@/lib/api/engineCatalogue";
import { CLIENT_PREVIEW_PATH, type PreviewLanguage } from "@/lib/api/voicePreview";
import { languageName } from "@/lib/languageNames";
import { formatINRExact } from "@/lib/numberDisplay";
import { FREE_ON_TRIAL, priceWords, useVoiceMinutePrices, type VoiceMinutePrice } from "@/lib/voiceMinutePrice";
import {
  ANY,
  TONE_LABELS,
  heardLanguage,
  matchesShelf,
  openingLanguage,
  shelfChoices,
  shelfGroups,
  unspokenNote,
  voiceFacts,
  type ShelfFilters,
} from "@/lib/voiceShelf";

type Rung = (typeof RUNGS)[number];

export function VoicePicker({
  open,
  onClose,
  ...rest
}: {
  open: boolean;
  onClose: () => void;
  session: Session;
  agent: Agent;
  /** The agent's own voice when the list does not offer it. */
  held: EngineCatalogueVoice | null;
  /** Why this reader may not choose, or null when they may. */
  lockReason: string | null;
}) {
  return (
    <FootedDrawer open={open} onClose={onClose} title="Choose a voice" width="md" initialFocus="container" dirty={false} fit>
      <AgentVoices {...rest} onSaved={onClose} />
    </FootedDrawer>
  );
}

function AgentVoices({
  session,
  agent,
  held,
  lockReason,
  onSaved,
}: {
  session: Session;
  agent: Agent;
  held: EngineCatalogueVoice | null;
  lockReason: string | null;
  onSaved: () => void;
}) {
  const catalogue = useEngineCatalogue(session);
  const save = useUpdateAgent(session, agent.id);
  const feedback = useActionFeedback(save, { errorDisplay: "inline", successToast: savedWords(catalogue) });
  const control = saveControl(save, feedback.status, lockReason, "engine_voice_id", onSaved);
  const price = useVoiceMinutePrices(session);
  const surcharge = useVoiceSurcharge(session, agent);
  return (
    <Voices
      session={session}
      inUse={agent.engine_voice_id ?? null}
      speaks={agent.language_primary}
      held={held}
      lockReason={lockReason}
      price={price}
      surcharge={surcharge}
      status={control.status}
      error={control.error}
      onTouch={control.clear}
      onUse={(voiceId) => control.onSave(voiceId, () => undefined)}
    />
  );
}

/**
 * The same voices for something other than an agent, such as a campaign's message (D-1335). The
 * choice is handed back rather than saved, and no price stands on it: a message costs the same in
 * every voice.
 */
export function VoiceChooser({
  open,
  onClose,
  onUse,
  ...rest
}: {
  open: boolean;
  onClose: () => void;
  session: Session;
  /** The voice it has now. */
  inUse: string | null;
  /** The language it is said in, which the list opens on. */
  speaks: string;
  onUse: (voiceId: string) => void;
}) {
  return (
    <FootedDrawer open={open} onClose={onClose} title="Choose a voice" width="md" initialFocus="container" dirty={false} fit>
      <Voices
        {...rest}
        held={null}
        lockReason={null}
        price={null}
        surcharge={null}
        status="idle"
        error={null}
        onTouch={() => undefined}
        onUse={(voiceId) => {
          onUse(voiceId);
          onClose();
        }}
      />
    </FootedDrawer>
  );
}

function Voices({
  session,
  inUse,
  speaks,
  held,
  lockReason,
  price,
  surcharge,
  status,
  error,
  onTouch,
  onUse,
}: {
  session: Session;
  inUse: string | null;
  speaks: string;
  held: EngineCatalogueVoice | null;
  lockReason: string | null;
  /** Null where a minute's price is not what this voice costs. */
  price: ((rung: Rung["value"]) => VoiceMinutePrice) | null;
  surcharge: string | null;
  status: FeedbackStatus;
  error: unknown;
  /** Another voice was picked, so what the last save came to is over. */
  onTouch: () => void;
  onUse: (voiceId: string) => void;
}) {
  const formId = useId();
  const catalogue = useEngineCatalogue(session);
  const [picked, setPicked] = useState<string | null>(null);
  const [rungPick, setRungPick] = useState<Rung["value"] | null>(null);
  // Null until the reader moves a filter: the list then opens on the agent's language.
  const [filterPick, setFilterPick] = useState<ShelfFilters | null>(null);

  const loaded = loadedState(catalogue, "voices");
  if (!loaded.data) return loaded.node;
  const data = loaded.data;
  const selected = picked ?? inUse;
  const listed = held && !data.voices.some((voice) => voice.voice_id === held.voice_id) ? [...data.voices, held] : data.voices;
  const onOffer = listed.filter((voice) => voice.standing === "offered");
  // A voice off the picker is listed only while it is the one this agent holds (D-880).
  const own = listed.find((voice) => voice.standing !== "offered" && voice.voice_id === inUse) ?? null;
  const rungs = RUNGS.filter(
    (rung) => rung.value !== "studio" || data.studio_available || listed.some((voice) => voice.rung === "studio"),
  );
  const rungNow =
    rungPick ??
    listed.find((voice) => voice.voice_id === inUse)?.rung ??
    rungs.find((rung) => onOffer.some((voice) => voice.rung === rung.value))?.value ??
    "clear";
  const rung = RUNGS.find((entry) => entry.value === rungNow)!;
  const closed = rungNow === "studio" && !data.studio_available;
  const offered = closed ? [] : onOffer.filter((voice) => voice.rung === rungNow);

  const chosen = filterPick ?? { ...ANY, language: openingLanguage(onOffer, speaks) };
  const choices = shelfChoices(offered);
  // A filter this kind has no choice of is not on the screen, so it narrows nothing here.
  const filters: ShelfFilters = {
    language: chosen.language,
    gender: choices.genders.length > 1 ? chosen.gender : "",
    tone: choices.tones.length > 0 ? chosen.tone : "",
  };
  const kept = (voice: EngineCatalogueVoice) => voice.voice_id === inUse || voice.voice_id === selected;
  const shown = offered.filter((voice) => kept(voice) || matchesShelf(voice, filters));
  const matching = offered.filter((voice) => matchesShelf(voice, filters)).length;
  // Those whose own language it is come first.
  const rows = [...(own?.rung === rungNow ? [own] : []), ...shelfGroups(shown, filters.language).flatMap((group) => group.voices)];

  const pick = listed.find((voice) => voice.voice_id === selected) ?? null;
  const changed = selected !== null && selected !== inUse;
  const pending = status === "pending";
  const locked = lockReason !== null || pending;

  return (
    <form
      id={formId}
      noValidate
      className="space-y-3"
      onSubmit={(event) => {
        event.preventDefault();
        if (!changed || locked) return;
        onUse(selected);
      }}
    >
      <ReadAgainFailed what="The voices did not load again." read={catalogue} />
      {rungs.length > 1 ? <RungTabs rungs={rungs} value={rungNow} price={price} onChange={setRungPick} /> : null}
      {price ? <Extras price={price(rungNow)} figure={rungs.length < 2} surcharge={surcharge} /> : null}
      <Filters
        rung={rung}
        choices={choices}
        languages={shelfChoices(onOffer).languages}
        filters={filters}
        onChange={(patch) => setFilterPick({ ...chosen, ...patch })}
      />
      <div role="group" aria-label={`${rung.label} voices`}>
        {closed ? (
          <p className="py-2 text-body text-ink-muted">
            {data.studio_note ?? "Studio voices are not available on this account yet."}
          </p>
        ) : offered.length === 0 && rows.length === 0 ? (
          <p className="py-2 text-body text-ink-muted">No {rung.label} voice is offered yet.</p>
        ) : null}
        <ul className="-mx-2.5">
          {rows.map((voice) => (
            <VoiceRow
              key={voice.voice_id}
              session={session}
              voice={voice}
              light={voiceLight(voice, listed)}
              language={heardLanguage(filters.language, speaks)}
              withLanguages={filters.language === ""}
              checked={selected === voice.voice_id}
              current={inUse === voice.voice_id}
              disabled={locked || !voice.offerable}
              unspoken={kept(voice) ? unspokenNote(voice, speaks) : null}
              onPick={() => {
                onTouch();
                setPicked(voice.voice_id);
              }}
            />
          ))}
        </ul>
        {offered.length > 0 && matching === 0 ? (
          <p className="flex flex-wrap items-baseline gap-x-2 pt-2 text-body text-ink-muted">
            No {rows.length > 0 ? "other " : ""}
            {rung.label} voice matches.
            <button type="button" className={TEXT_ACTION} onClick={() => setFilterPick(ANY)}>
              Show every voice
            </button>
          </p>
        ) : null}
      </div>
      <FormFoot problem={error ? <ProblemNotice error={error} /> : null} busy={pending}>
        {lockReason ? (
          <p className="text-left! text-meta text-ink-muted">{lockReason}</p>
        ) : (
          <>
            <span className="text-meta text-ink-muted max-sm:order-last max-sm:basis-full max-sm:text-center sm:mr-auto">
              {changed && pick && price ? nextCallWords(price(pick.rung)) : null}
            </span>
            <ActionButton
              type="submit"
              form={formId}
              variant="primary"
              className="max-sm:basis-full"
              status={status}
              retryable={retryCanCure(error)}
              pendingLabel="Saving…"
              successLabel="Saved"
              disabled={!changed && !pending}
            >
              {pick === null ? "Pick a voice" : changed || pending ? `Use ${pick.label}` : `${pick.label} is in use`}
            </ActionButton>
          </>
        )}
      </FormFoot>
    </form>
  );
}

/** When the voice picked starts, and what its minutes cost then. */
function nextCallWords(price: VoiceMinutePrice): string {
  if (price.kind === "card" && price.trial) return `From the next call. ${FREE_ON_TRIAL}.`;
  if (price.kind === "card" || price.kind === "lot") return `From the next call, at ${priceWords(price)}`;
  return "From the next call";
}

/** Clear or Studio, each with what a minute on it costs. */
function RungTabs({
  rungs,
  value,
  price,
  onChange,
}: {
  rungs: readonly Rung[];
  value: Rung["value"];
  price: ((rung: Rung["value"]) => VoiceMinutePrice) | null;
  onChange: (rung: Rung["value"]) => void;
}) {
  const name = useId();
  return (
    <div role="radiogroup" aria-label="Clear or Studio" className="grid auto-cols-fr grid-flow-col gap-1 rounded-[0.8125rem] bg-app p-1">
      {rungs.map((rung) => {
        const cost = price?.(rung.value);
        const on = rung.value === value;
        return (
          <label
            key={rung.value}
            className={`press cursor-pointer rounded-[0.625rem] px-2 py-2 text-center has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong ${
              on ? "bg-surface shadow-card" : ""
            }`}
          >
            <input type="radio" name={name} value={rung.value} checked={on} onChange={() => onChange(rung.value)} className="sr-only" />
            <span className={`block text-heading ${on ? "text-brand-strong" : "text-ink"}`}>{rung.label}</span>{" "}
            {cost?.kind === "lot" || cost?.kind === "card" ? (
              <span className="block text-meta text-ink-muted tabular-nums">{priceWords(cost)}</span>
            ) : null}
          </label>
        );
      })}
    </div>
  );
}

/** What goes with the price: a trial, the AI model's own charge, or when a price will show. */
function Extras({ price, figure, surcharge }: { price: VoiceMinutePrice; figure: boolean; surcharge: string | null }) {
  const said = [
    price.kind === "unknown" || figure ? priceWords(price) : null,
    price.kind === "card" && price.trial ? FREE_ON_TRIAL : null,
  ].filter(Boolean);
  const more = surcharge !== null && price.kind !== "unknown" && price.kind !== "loading";
  if (said.length === 0 && !more) return null;
  return (
    <div className="text-meta text-ink-muted">
      {said.length > 0 ? <p>{said.join(". ")}</p> : null}
      {more ? <p>+ {formatINRExact(surcharge)} a minute for the AI model</p> : null}
    </div>
  );
}

const GENDER_CHIPS = [
  { value: "", label: "All" },
  { value: "female", label: "Women" },
  { value: "male", label: "Men" },
] as const;

/** One row of filters, each there only when this kind of voice gives a choice of it. */
function Filters({
  rung,
  choices,
  languages,
  filters,
  onChange,
}: {
  rung: Rung;
  choices: ReturnType<typeof shelfChoices>;
  languages: readonly string[];
  filters: ShelfFilters;
  onChange: (patch: Partial<ShelfFilters>) => void;
}) {
  const name = useId();
  const chips: ReactNode[] = [];
  if (languages.length > 1) {
    chips.push(
      <PickChip
        key="language"
        label="Language"
        value={filters.language}
        onChange={(language) => onChange({ language })}
        options={[
          { value: "", label: "Any language" },
          ...languages.map((tag) => ({ value: tag, label: languageName(tag) ?? tag })),
        ]}
      />,
    );
  }
  if (choices.genders.length > 1) {
    chips.push(
      <div key="gender" role="radiogroup" aria-label="Women or men" className="flex gap-1.5">
        {GENDER_CHIPS.map((chip) => (
          <label
            key={chip.value}
            className={`press relative cursor-pointer rounded-[0.5625rem] px-2.5 py-1 text-body leading-snug touch:after:absolute touch:after:-inset-y-2 touch:after:inset-x-0 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong ${
              filters.gender === chip.value ? "bg-brand-soft font-semibold text-brand-strong" : "bg-app text-ink"
            }`}
          >
            <input
              type="radio"
              name={name}
              value={chip.value}
              checked={filters.gender === chip.value}
              onChange={() => onChange({ gender: chip.value })}
              className="sr-only"
            />
            {chip.label}
          </label>
        ))}
      </div>,
    );
  }
  if (choices.tones.length > 0) {
    chips.push(
      <PickChip
        key="tone"
        label="Tone"
        value={filters.tone}
        onChange={(tone) => onChange({ tone: tone as ShelfFilters["tone"] })}
        options={[{ value: "", label: "Any tone" }, ...choices.tones.map((tone) => ({ value: tone, label: TONE_LABELS[tone] }))]}
      />,
    );
  }
  return (
    <div className="-mx-0.5 flex flex-wrap items-center gap-1.5">
      {chips}
      {chips.length < 2 ? <p className="ml-1 text-body text-ink-muted">{rung.blurb}</p> : null}
    </div>
  );
}

/** One voice: hear it at the left, pick it with the rest of the row. */
function VoiceRow({
  session,
  voice,
  light,
  language,
  withLanguages,
  checked,
  current,
  disabled,
  unspoken,
  onPick,
}: {
  session: Session;
  voice: EngineCatalogueVoice;
  light: ReturnType<typeof voiceLight>;
  language: PreviewLanguage | null;
  /** The list is not narrowed to one language, so each row says what it speaks. */
  withLanguages: boolean;
  checked: boolean;
  /** The voice callers hear now. */
  current: boolean;
  disabled: boolean;
  unspoken: string | null;
  onPick: () => void;
}) {
  const clip = useVoiceClip(session, CLIENT_PREVIEW_PATH, voice.voice_id, language);
  const offPicker = voice.standing !== "offered";
  const reason = offPicker || voice.offerable ? null : voice.reason;
  const short = reason ? shortReason(reason) : null;
  const cut = reason !== null && short !== null && short.length < reason.replace(/[.;:]\s*$/, "").length;
  const standing = offPicker ? voice.reason : null;
  const facts = voiceFacts(voice);
  const under = withLanguages || !facts ? [facts, voice.language_note].filter(Boolean).join(". ") : facts;
  return (
    <li
      className={`flex flex-wrap items-center gap-x-3 rounded-[0.875rem] px-2.5 transition-colors duration-(--duration-fast) ${
        checked ? "bg-brand-soft" : disabled ? "" : "hover:bg-ink/[0.03]"
      }`}
    >
      {voice.preview_available ? <VoiceDisc clip={clip} light={light} label={voice.label} /> : <SilentDisc light={light} />}
      {clip.sound}
      <label
        className={`flex min-w-0 flex-1 items-center gap-3 rounded-md py-2.5 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong ${
          disabled ? "cursor-not-allowed" : "cursor-pointer"
        }`}
      >
        <input
          type="radio"
          name="engine-voice"
          value={voice.voice_id}
          className="sr-only"
          checked={checked}
          disabled={disabled}
          onChange={onPick}
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className={`text-heading [overflow-wrap:anywhere] ${reason ? "text-ink-muted" : "text-ink"}`}>{voice.label}</span>
            {current ? (
              <StatusPill tone="ok" className={checked ? "bg-surface!" : ""}>
                In use
              </StatusPill>
            ) : null}
          </span>
          {clip.isPlaying ? <VoiceWave /> : under ? <span className="block text-body text-ink-muted">{under}</span> : null}
          {voice.preview_available ? null : <span className="block text-meta text-ink-muted">No sample to play yet.</span>}
          {short ? <span className="block text-meta text-ink-muted">{short}</span> : null}
          {standing || unspoken ? (
            <span className={`mt-1 block text-meta ${unspoken || voice.standing === "unavailable" ? "text-danger" : "text-ink-muted"}`}>
              {[standing, unspoken].filter(Boolean).join(" ")}
            </span>
          ) : null}
        </span>
        <span
          aria-hidden
          className={`grid size-5.5 shrink-0 place-items-center rounded-full border ${
            checked ? "border-action bg-action text-on-action" : disabled ? "border-line" : "border-ink-faint"
          }`}
        >
          {checked ? <Check className="size-3.5" strokeWidth={3} /> : null}
        </span>
      </label>
      {reason && cut ? (
        <InfoTip label={`why ${voice.label} cannot be chosen`} align="end">
          <p>{reason}</p>
        </InfoTip>
      ) : null}
      {clip.failure ? (
        <p role="status" className="basis-full pb-2 pl-14.5 text-meta text-warn">
          {clip.failure}
        </p>
      ) : null}
    </li>
  );
}
