"use client";

import { useQueryClient, type UseQueryResult } from "@tanstack/react-query";
import { CheckCircle2 } from "lucide-react";
import { useEffect, useRef, useState, type ReactNode } from "react";

import { useActionFeedback, type FeedbackStatus } from "@/components/arc/feedback";
import { CHOICE_OFF, CHOICE_ON } from "@/components/console/choiceCard";
import { InfoTip } from "@/components/console/infoTip";
import { SaveBar } from "@/components/console/saveBar";
import { SegmentedControl } from "@/components/interior/segmented-control";
import { TEXT_ACTION } from "@/components/console/section";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { useWriteAccess } from "@/lib/api/hooks";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { languageName } from "@/lib/languageNames";
import { laterOnLines } from "@/lib/laterOnLines";
import {
  ANY,
  GENDER_LABELS,
  TONE_LABELS,
  heardLanguage,
  matchesShelf,
  openingLanguage,
  unspokenNote,
  shelfChoices,
  shelfFacts,
  shelfGroups,
  type ShelfFilters,
} from "@/lib/voiceShelf";
import { formatINRExact } from "@/lib/numberDisplay";
import { VoicePreviewButton } from "@/components/voicePreviewButton";
import { viewAsSession } from "@/lib/api/admin";
import { useAgent, useUpdateAgent, type Agent, type AgentUpdated } from "@/lib/api/agents";
import { agentInForceSurcharge, agentLlmView, useOrganizationLlmDefaults } from "@/lib/api/llmModels";
import { compareRates } from "@/lib/llmRates";
import { FREE_ON_TRIAL, priceWords, useVoiceMinutePrices, type VoiceMinutePrice } from "@/lib/voiceMinutePrice";
import type { Session } from "@/lib/api/client";
import {
  clientCatalogueAudience,
  useEngineCatalogue,
  useHeldVoiceRead,
  useTenantEngineCatalogue,
  type EngineCatalogue,
  type EngineCatalogueVoice,
} from "@/lib/api/engineCatalogue";
import { CLIENT_PREVIEW_PATH } from "@/lib/api/voicePreview";
import { StatusPill } from "@/components/console/statusPill";

/**
 * THE VOICES AN AGENT MAY SPEAK, as an operator curated them (D-687).
 *
 * A client chooses a voice here and a model TIER on the agent's Model section (D-679).
 *
 * The voices are the ones an operator added and enabled, grouped by rung, Clear then Studio,
 * as cards, with a quiet treatment for a voice that cannot be chosen and a save bar that
 * appears only once the choice differs from the saved one.
 *
 * THE SHELF (W10.1, D-1053). The voices filter by language, gender and tone (the operator's
 * tags, `lib/voiceShelf`), and with a language picked each rung splits into the voices that
 * speak it natively and those that speak it too. It opens on the agent's own language. The
 * agent's saved voice is never filtered away, so what is in use is always on screen. Every
 * voice plays the sample we keep of it, in the language the shelf shows (D-1330). The agent's
 * own page chooses from the same voices in a drawer (`agents/panels/VoicePicker`).
 *
 * An agent with no voice is told to pick one, and no option stands for "none": the server
 * publishes no agent without a voice (`engine_voice_required`), so there is no choice of ours
 * to fall back on.
 */

/** The two rungs, in the order a client reads them. Names only, never a vendor (D-679). */
export const RUNGS = [
  { value: "clear", label: "Clear", blurb: "Natural voices for everyday calls." },
  { value: "studio", label: "Studio", blurb: "Our most lifelike voices." },
] as const;

/** One sentence, shared with the client voice picker, because it is one promise. */
export const NEXT_CALL_NOTE = "Applies from the next call. A call in progress finishes as it started.";

/** What a picker needs to save one field. Absent, the list is read-only. */
export interface SaveControl {
  /** Why this reader may not change it, or null when they may. */
  disabledReason: string | null;
  /** The mount's `useActionFeedback` status, drawn on the save bar. */
  status: FeedbackStatus;
  error: Error | null;
  /** Forgets the last refusal: another voice is picked, or the pick is put back. */
  clear: () => void;
  onSave: (value: string, done: () => void) => void;
}

/** The first clause of a server reason, for the plain line; the whole sentence goes in an ⓘ. */
export function shortReason(reason: string): string {
  const cut = reason.search(/[.;:]\s/);
  return cut > 0 ? reason.slice(0, cut) : reason.replace(/[.;:]$/, "");
}

/** The catalogue read as a picker states it: a skeleton, a refusal, or the data. */
export function loadedState(catalogue: UseQueryResult<EngineCatalogue>, what: string) {
  if (catalogue.isLoading) return { node: <Skeleton rows={2} /> };
  if (!catalogue.data) {
    return {
      node: (
        <ProblemNotice
          what={`The ${what} did not load.`}
          error={catalogue.error ?? new Error(`The voice platform's own ${what} did not load.`)}
          onRetry={() => void catalogue.refetch()}
        />
      ),
    };
  }
  return { data: catalogue.data };
}

/* ═══════════════════════════════════════════════════════════════════════════════════
 * VOICES
 * ═══════════════════════════════════════════════════════════════════════════════════ */

export function EngineVoiceList({
  catalogue,
  voiceId,
  control,
  previewSession,
  held = null,
  unnamed = false,
  price,
  surcharge = null,
  agentLanguage = null,
  staff = false,
}: {
  catalogue: UseQueryResult<EngineCatalogue>;
  /** Read by our own staff, to whom the client is not "you". */
  staff?: boolean;
  /** The agent's main language, which the shelf opens on when a voice speaks it. */
  agentLanguage?: string | null;
  /** The agent's own voice when the list does not offer it (`useHeldVoice`), shown selected. */
  held?: EngineCatalogueVoice | null;
  /** The agent has a voice that neither the list nor the server names any more. */
  unnamed?: boolean;
  /** The saved voice, or null while none is chosen. */
  voiceId: string | null;
  control?: SaveControl;
  /** The session the preview clips are read through: the reader's own, or view-as. */
  previewSession?: Session;
  /** What a minute on each rung costs this account (`voiceMinutePrice`); absent, no price. */
  price?: (rung: "clear" | "studio") => VoiceMinutePrice;
  /** The agent's AI model surcharge a minute, when it has one: said apart, never summed. */
  surcharge?: string | null;
}) {
  const [picked, setPicked] = useState<string | null>(null);
  // Null until the reader moves a filter: the shelf then opens on the agent's language.
  const [filterPick, setFilterPick] = useState<ShelfFilters | null>(null);
  const loaded = loadedState(catalogue, "voices");
  const selected = picked ?? voiceId;
  const changed = selected !== voiceId;
  useUnsavedGuard(changed);
  // The save bar, and the button that had focus, go once a voice is saved: focus goes to it.
  const form = useRef<HTMLFormElement>(null);
  const [savedPick, setSavedPick] = useState<string | null>(null);
  useEffect(() => {
    if (savedPick === null) return;
    const radio = Array.from(form.current?.querySelectorAll<HTMLInputElement>("input[type=radio]") ?? []).find(
      (input) => input.value === savedPick,
    );
    if (!radio || radio.disabled) return;
    if (document.activeElement === null || document.activeElement === document.body) radio.focus({ preventScroll: true });
    setSavedPick(null);
  }, [savedPick, control?.status]);
  const pick = (value: string) => {
    control?.clear();
    setPicked(value);
  };
  if (!loaded.data) return loaded.node;
  const data = loaded.data;
  if (!data.available) return null;
  const listed = held && !data.voices.some((entry) => entry.voice_id === held.voice_id) ? [...data.voices, held] : data.voices;
  const onOffer = listed.filter((entry) => entry.standing === "offered");
  const filters = filterPick ?? { ...ANY, language: openingLanguage(onOffer, agentLanguage) };
  const setFilter = (patch: Partial<ShelfFilters>) => setFilterPick({ ...filters, ...patch });
  // The saved voice, and the one "Use this voice" would save, stay whatever the filters say.
  const onShelf = (entry: EngineCatalogueVoice) =>
    entry.voice_id === voiceId || entry.voice_id === selected || matchesShelf(entry, filters);

  const lockReason = control?.disabledReason ?? null;
  const locked = !control || lockReason !== null || control.status === "pending";

  const card = (entry: EngineCatalogueVoice) => {
    // The agent's own voice off the picker: shown selected, with the server's whole sentence
    // (kept, or choose another now).
    const ownOffPicker = entry.standing !== "offered";
    // Said of the voice in use and of the one just picked, before it is saved.
    const unspoken =
      entry.voice_id === voiceId || entry.voice_id === selected ? unspokenNote(entry, agentLanguage) : null;
    const standing = ownOffPicker ? entry.reason : null;
    return (
      <VoiceCard
        key={entry.voice_id}
        name="engine-voice"
        value={control ? entry.voice_id : null}
        label={entry.label}
        suffix={
          staff
            ? [entry.vendor_label, entry.is_custom ? "made for this platform" : null].filter(Boolean).join(", ") || undefined
            : undefined
        }
        facts={shelfFacts(entry) || undefined}
        detail={entry.language_note}
        reason={ownOffPicker || entry.offerable ? null : entry.reason}
        note={
          standing || unspoken
            ? {
                text: [standing, unspoken].filter(Boolean).join(" "),
                stop: unspoken !== null || entry.standing === "unavailable",
              }
            : null
        }
        checked={selected === entry.voice_id}
        current={voiceId === entry.voice_id}
        disabled={locked || !entry.offerable}
        onChange={pick}
        extra={
          entry.preview_available && previewSession ? (
            <VoicePreviewButton
              session={previewSession}
              path={CLIENT_PREVIEW_PATH}
              voiceId={entry.voice_id}
              label={entry.label}
              language={heardLanguage(filters.language, agentLanguage)}
              compact
              noteBelow
            />
          ) : undefined
        }
      />
    );
  };
  // A voice off the picker is listed only while it is the one this agent holds (D-880): once
  // switched away from, a cached copy must not offer it back. It stands before the voices on
  // offer, because it is what callers hear now.
  const own = listed.find((entry) => entry.standing !== "offered" && entry.voice_id === voiceId) ?? null;
  const ownRung = RUNGS.find((rung) => rung.value === own?.rung);
  const cards = (
    <div className="space-y-6">
      <ReadAgainFailed what="The voices did not load again." read={catalogue} />
      {/* The count matters only while some cannot be chosen. */}
      {onOffer.some((entry) => !entry.offerable) && <p className="text-meta text-ink-muted">{data.note}</p>}
      {/* A client's own page says it once, above the agent's name. */}
      {staff && lockReason && <p className="text-meta text-ink-muted">{lockReason}</p>}
      {own ? (
        <div role="group" aria-labelledby="engine-voice-own">
          <h3 id="engine-voice-own" className="text-heading text-ink">
            In use now
          </h3>
          <p className="text-meta text-ink-muted">A {ownRung?.label} voice.</p>
          {price && ownRung && <RungPrice price={price(ownRung.value)} surcharge={surcharge} />}
          <VoiceGrid>{[card(own)]}</VoiceGrid>
        </div>
      ) : unnamed ? (
        <p className="text-body text-ink">
          This agent&apos;s voice is no longer on the list. {control && !lockReason ? "Pick one below to change it." : null}
        </p>
      ) : control && voiceId === null ? (
        <p className="text-body text-ink">
          No voice yet. {lockReason ? "It needs" : "Pick one: it needs"} one before it can take or make calls.
        </p>
      ) : null}
      <ShelfFilterBar voices={onOffer} filters={filters} onChange={setFilter} />
      {listed.length === 0 ? (
        <p className="text-body text-ink-muted">No voice is offered yet.</p>
      ) : (
        RUNGS.map((rung) => {
          const voices = onOffer.filter((entry) => entry.rung === rung.value);
          if (rung.value === "studio" && !data.studio_available && voices.length === 0) return null;
          const studioClosed = rung.value === "studio" && !data.studio_available;
          const rungVoices = studioClosed ? [] : voices;
          const cardVoices = rungVoices.filter(onShelf);
          const filteredOut = rungVoices.length - cardVoices.length;
          const groups = shelfGroups(cardVoices, filters.language);
          const headingId = `engine-voice-${rung.value}`;
          return (
            <div key={rung.value} role="group" aria-labelledby={headingId}>
              <h3 id={headingId} className="text-heading text-ink">
                {rung.label} voices
              </h3>
              <p className="text-meta text-ink-muted">{rung.blurb}</p>
              {price && <RungPrice price={price(rung.value)} surcharge={surcharge} />}
              {studioClosed && (
                <p className="mt-2 text-body text-ink-muted">
                  {data.studio_note ?? "Studio voices are not available on this account yet."}
                </p>
              )}
              {!studioClosed && rungVoices.length === 0 ? (
                <p className="mt-2 text-body text-ink-muted">No {rung.label} voice is offered yet.</p>
              ) : cardVoices.length === 0 && filteredOut > 0 ? (
                <p className="mt-2 flex flex-wrap items-baseline gap-x-2 text-body text-ink-muted">
                  No {rung.label} voice matches.
                  <button type="button" className={TEXT_ACTION} onClick={() => setFilterPick(ANY)}>
                    Show every voice
                  </button>
                </p>
              ) : cardVoices.length === 0 ? null : (
                groups.map((group) => (
                  <div key={group.key} className="mt-2">
                    {group.title && (
                      <h4 className="text-meta font-semibold text-ink">{group.title}</h4>
                    )}
                    <VoiceGrid>{group.voices.map(card)}</VoiceGrid>
                  </div>
                ))
              )}
            </div>
          );
        })
      )}
    </div>
  );

  if (!control) return cards;
  return (
    <form
      ref={form}
      className="space-y-4"
      noValidate
      onSubmit={(event) => {
        event.preventDefault();
        if (!changed || selected === null) return;
        control.onSave(selected, () => {
          setPicked(null);
          setSavedPick(selected);
        });
      }}
    >
      {cards}
      {(changed || control.status === "pending") && (
        <SaveBar
          label="Use this voice"
          status={control.status}
          disabled={locked && control.status !== "pending"}
          error={control.error}
          onCancel={() => {
            control.clear();
            setPicked(null);
          }}
          note={NEXT_CALL_NOTE}
        />
      )}
    </form>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════════════
 * ONE OPTION
 * ═══════════════════════════════════════════════════════════════════════════════════ */

/** Two cards a row where the list has room for them; one alone takes the whole row. */
function VoiceGrid({ children }: { children: ReactNode[] }) {
  return (
    <div className="@container mt-2">
      <div className={`grid grid-cols-1 gap-2 ${children.length > 1 ? "@xl:grid-cols-2" : ""}`}>{children}</div>
    </div>
  );
}

/**
 * One option as the kit's choice card: a radio when the list is a picker (`value` set), plain
 * text when it is not. `extra` (a preview button, a band control) sits OUTSIDE the label, so
 * pressing it never changes the selection. `current` marks what is saved now, which a moved
 * radio no longer shows. A reason is a plain muted line with the whole sentence behind an ⓘ.
 * A `note` is a whole sentence said in full and the card is not dimmed: it is about the
 * option the agent holds now, which the reader must read rather than skip.
 */
function VoiceCard({
  name,
  value,
  label,
  suffix,
  facts,
  detail,
  reason,
  note,
  checked,
  current = false,
  disabled,
  onChange,
  extra,
}: {
  name: string;
  value: string | null;
  label: string;
  suffix?: string;
  /** What the voice sounds like, as tagged: "Woman · Calm, warm". */
  facts?: string;
  detail?: string;
  reason?: string | null;
  note?: { text: string; stop: boolean } | null;
  checked: boolean;
  current?: boolean;
  disabled: boolean;
  onChange: (value: string) => void;
  extra?: ReactNode;
}) {
  const reasonText = reason ? shortReason(reason) : null;
  // The whole sentence goes behind an ⓘ only when the plain line had to leave some out.
  const reasonCut =
    reason != null && reasonText !== null && reasonText.length < reason.replace(/[.;:]\s*$/, "").length;
  const text = (
    <span className={`min-w-0 flex-1 ${reason ? "opacity-60" : ""}`}>
      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
        <span className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere]">{label}</span>
        {suffix && <span className="text-meta text-ink-muted">{suffix}</span>}
        {current && (
          <StatusPill tone="ok">In use</StatusPill>
        )}
      </span>
      {facts && <span className="mt-0.5 block text-meta text-ink">{facts}</span>}
      {detail && <span className="mt-0.5 block text-meta text-ink-muted">{detail}</span>}
      {reasonText && <span className="mt-0.5 block text-meta text-ink-muted">{reasonText}</span>}
      {note && (
        <span className={`mt-1 block text-meta ${note.stop ? "text-danger" : "text-ink-muted"}`}>{note.text}</span>
      )}
    </span>
  );
  return (
    <div
      className={`relative flex flex-wrap items-start gap-x-3 gap-y-2 rounded-card border p-3 transition-colors ${
        checked ? CHOICE_ON : CHOICE_OFF
      }`}
    >
      {value === null ? (
        text
      ) : (
        <label
          // Too narrow for a name, it leaves the button a line of its own under it.
          className={`flex min-w-0 flex-1 basis-32 items-start gap-3 rounded-md touch:min-h-11 has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong has-[:focus-visible]:ring-offset-2 has-[:focus-visible]:ring-offset-app ${
            disabled ? "cursor-not-allowed" : "cursor-pointer"
          }`}
        >
          <input
            type="radio"
            name={name}
            value={value}
            className="sr-only"
            checked={checked}
            disabled={disabled}
            onChange={() => onChange(value)}
          />
          {checked ? (
            <CheckCircle2 aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-brand-strong" />
          ) : (
            <span aria-hidden className="mt-0.5 h-4 w-4 shrink-0 rounded-full border border-ink/25" />
          )}
          {text}
        </label>
      )}
      {reason && reasonCut && (
        <InfoTip label={`Why ${label} cannot be chosen`} align="end" className="-mr-1 -mt-1">
          <p>{reason}</p>
        </InfoTip>
      )}
      {extra}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════════════
 * MOUNTS
 * ═══════════════════════════════════════════════════════════════════════════════════ */

/**
 * Each mount passes its write through `useActionFeedback` with `errorDisplay: "inline"`: the
 * list draws the save bar's faces and the refusal itself (`SaveControl`). The bar closes on
 * success, so the success is a toast.
 */
export function saveControl(
  save: ReturnType<typeof useUpdateAgent>,
  status: FeedbackStatus,
  disabledReason: string | null,
  field: "engine_voice_id",
  onSaved?: () => void,
): SaveControl {
  return {
    disabledReason,
    status,
    error: save.error,
    clear: () => {
      if (save.isError) save.reset();
    },
    onSave: (value, done) =>
      save.mutate({ [field]: value }, {
        onSuccess: () => {
          done();
          onSaved?.();
        },
      }),
  };
}

/** The toast names the voice: the list it was picked from may be off the screen by then. */
export const savedWords =
  (catalogue: UseQueryResult<EngineCatalogue>) =>
  (agent: AgentUpdated): string => {
    const voice = catalogue.data?.voices.find((entry) => entry.voice_id === agent.engine_voice_id);
    return laterOnLines(voice ? `Voice saved: ${voice.label}` : "Voice saved", agent);
  };

/** The voices, through the console's view-as session for one tenant. */
export function TenantEngineVoices({
  slug,
  agent,
  disabledReason = null,
}: {
  slug: string;
  agent?: Agent;
  disabledReason?: string | null;
}) {
  const client = useQueryClient();
  const catalogue = useTenantEngineCatalogue(slug);
  const save = useUpdateAgent(viewAsSession(slug), agent?.id ?? "");
  const feedback = useActionFeedback(save, { errorDisplay: "inline", successToast: savedWords(catalogue) });
  // The console reads this agent from its own roster query, which the client hook's refresh
  // does not know about.
  const refreshRoster = () => void client.invalidateQueries({ queryKey: ["admin", "agents", slug] });
  const voiceId = agent?.engine_voice_id ?? null;
  const held = useHeldVoiceRead(viewAsSession(slug), `operator:${slug}`, agent?.id, voiceId, catalogue.data);
  return (
    <EngineVoiceList
      staff
      catalogue={catalogue}
      held={held.voice}
      unnamed={held.unnamed}
      voiceId={voiceId}
      control={agent ? saveControl(save, feedback.status, disabledReason, "engine_voice_id", refreshRoster) : undefined}
      previewSession={viewAsSession(slug)}
    />
  );
}

/**
 * The AI model's own charge a minute, when this agent pays one. It is asked for only when the
 * server says so (`llm_surcharged`); the amount is the plan's, from the tier read.
 */
export function useVoiceSurcharge(session: Session, agent: Agent | undefined): string | null {
  const surcharged = agent?.llm_surcharged === true;
  const llm = useOrganizationLlmDefaults(session, surcharged);
  const inForce = agent && surcharged && llm.data ? agentInForceSurcharge(agentLlmView(agent), llm.data) : null;
  return inForce !== null && compareRates(inForce, "0") === "dearer" ? inForce : null;
}

/** The voices, through a client's own session. A client never sees the models (D-679). */
export function ClientEngineVoices({
  session,
  agentId,
  onSaved,
}: {
  session: Session;
  agentId: string;
  /** Runs after a voice is saved: the new-agent flow moves on to its next step. */
  onSaved?: () => void;
}) {
  const agent = useAgent(session, agentId);
  const catalogue = useEngineCatalogue(session);
  const save = useUpdateAgent(session, agentId);
  const feedback = useActionFeedback(save, { errorDisplay: "inline", successToast: savedWords(catalogue) });
  // `org:manage` is what the route asks for. Not known yet is not a refusal.
  const write = useWriteAccess(session, "org:manage", "choose this agent's voice");
  const lockReason = write.unknown ? null : write.reason;
  const voiceId = agent.data?.engine_voice_id ?? null;
  const held = useHeldVoiceRead(session, clientCatalogueAudience(session), agentId, voiceId, catalogue.data);
  const price = useVoiceMinutePrices(session);
  const surcharge = useVoiceSurcharge(session, agent.data);
  return (
    <EngineVoiceList
      catalogue={catalogue}
      held={held.voice}
      unnamed={held.unnamed}
      voiceId={voiceId}
      control={agent.data ? saveControl(save, feedback.status, lockReason, "engine_voice_id", onSaved) : undefined}
      previewSession={session}
      agentLanguage={agent.data?.language_primary ?? null}
      price={price}
      surcharge={surcharge}
    />
  );
}

/**
 * The line under a rung's heading: its price a minute, said once for the rung, then the AI
 * model's own charge on a line of its own when the agent pays one. Nothing while loading.
 */
function RungPrice({ price, surcharge }: { price: VoiceMinutePrice; surcharge: string | null }) {
  const words = priceWords(price);
  if (words === null) return null;
  const trial = price.kind === "card" && price.trial;
  return (
    <div className="mt-1 text-meta">
      <p className="font-semibold text-ink">{trial ? `${words}. ${FREE_ON_TRIAL}.` : words}</p>
      {surcharge !== null && price.kind !== "unknown" && (
        <p className="text-ink-muted">+ {formatINRExact(surcharge)} a minute for the AI model</p>
      )}
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════════════════════════
 * THE SHELF'S FILTERS (W10.1)
 * ═══════════════════════════════════════════════════════════════════════════════════ */

/**
 * Language, gender and tone, each a segmented control offering only what some voice on the
 * shelf has. Nothing renders for a shelf with one voice, or a filter with one choice.
 */
function ShelfFilterBar({
  voices,
  filters,
  onChange,
}: {
  voices: readonly EngineCatalogueVoice[];
  filters: ShelfFilters;
  onChange: (patch: Partial<ShelfFilters>) => void;
}) {
  if (voices.length < 2) return null;
  const choices = shelfChoices(voices);
  const rows: ReactNode[] = [];
  if (choices.languages.length > 1) {
    rows.push(
      <SegmentedControl
        key="language"
        label="Language"
        value={filters.language}
        onValueChange={(language) => onChange({ language })}
        options={[
          { value: "", label: "Any language" },
          ...choices.languages.map((tag) => ({ value: tag, label: languageName(tag) ?? tag })),
        ]}
      />,
    );
  }
  if (choices.genders.length > 0) {
    rows.push(
      <SegmentedControl
        key="gender"
        label="Man or woman"
        value={filters.gender}
        onValueChange={(gender) => onChange({ gender: gender as ShelfFilters["gender"] })}
        options={[
          { value: "", label: "Either" },
          ...choices.genders.map((g) => ({ value: g, label: GENDER_LABELS[g] })),
        ]}
      />,
    );
  }
  if (choices.tones.length > 0) {
    rows.push(
      <SegmentedControl
        key="tone"
        label="Tone"
        value={filters.tone}
        onValueChange={(tone) => onChange({ tone: tone as ShelfFilters["tone"] })}
        options={[
          { value: "", label: "Any tone" },
          ...choices.tones.map((t) => ({ value: t, label: TONE_LABELS[t] })),
        ]}
      />,
    );
  }
  if (rows.length === 0) return null;
  return <div className="flex min-w-0 flex-wrap gap-2">{rows}</div>;
}
