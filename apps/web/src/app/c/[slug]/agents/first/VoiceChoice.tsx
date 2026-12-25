"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Check, VolumeOff } from "lucide-react";

import { ActionButton, retryCanCure, useActionFeedback } from "@/components/arc/feedback";
import { InfoTip } from "@/components/console/infoTip";
import { TEXT_ACTION } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import {
  CLEAR_SAMPLE_NOTE,
  NEXT_CALL_NOTE,
  RUNGS,
  VoiceAudition,
  loadedState,
  saveControl,
  savedWords,
  shortReason,
  type SaveControl,
} from "@/components/engineCatalogueList";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { ProblemNotice, Skeleton } from "@/components/ui";
import { VoicePreviewButton } from "@/components/voicePreviewButton";
import { useAgent, useUpdateAgent } from "@/lib/api/agents";
import type { Session } from "@/lib/api/client";
import {
  clientCatalogueAudience,
  useEngineCatalogue,
  useHeldVoiceRead,
  type EngineCatalogueVoice,
} from "@/lib/api/engineCatalogue";
import { useWriteAccess } from "@/lib/api/hooks";
import { agentInForceSurcharge, agentLlmView, useOrganizationLlmDefaults } from "@/lib/api/llmModels";
import { CLIENT_PREVIEW_PATH } from "@/lib/api/voicePreview";
import { languageName } from "@/lib/languageNames";
import { compareRates } from "@/lib/llmRates";
import { formatINRExact } from "@/lib/numberDisplay";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { FREE_ON_TRIAL, priceWords, useVoiceMinutePrices, type VoiceMinutePrice } from "@/lib/voiceMinutePrice";
import { ANY, matchesShelf, openingLanguage, shelfFacts, unspokenNote } from "@/lib/voiceShelf";

/** Rows of one kind on screen at first; the rest open in place. */
const SHOWN_FIRST = 4;

/**
 * THE FIRST AGENT'S VOICE: each voice is something to press and hear. The play button leads, the
 * voice's own line lies flat until that voice is really heard, and choosing is the rest of the row.
 *
 * The rules are `EngineVoiceList`'s and its pieces are used here (what can be chosen, the held
 * voice, the save and its refusal, the audition). Only the drawing differs: that list is a settings
 * screen of cards with filters, and this is the one moment a voice is met for the first time, so it
 * shows the voices of the agent's own language and links to the full list.
 */
export function VoiceChoice({
  session,
  agentId,
  allHref,
  onPicking,
  onSounding,
  note,
}: {
  session: Session;
  agentId: string;
  /** The agent's own voice page, with every voice on it. */
  allHref: string;
  /** The voice picked and not yet saved, by name; null once saved or put back. */
  onPicking: (label: string | null) => void;
  /** The voice being heard, by name; null once it stops. */
  onSounding: (label: string | null) => void;
  /** Why the build chose the voice it did (`voicePickNote`), and which voice that was: once the
   *  owner picks another, the note no longer describes the voice in use and is not said. */
  note: { about: string | null; words: string | null };
}) {
  const agent = useAgent(session, agentId);
  const catalogue = useEngineCatalogue(session);
  const save = useUpdateAgent(session, agentId);
  const feedback = useActionFeedback(save, { errorDisplay: "inline", successToast: savedWords(catalogue) });
  // `org:manage` is what the route asks for. Not known yet is not a refusal.
  const write = useWriteAccess(session, "org:manage", "choose this agent's voice");
  const lockReason = write.unknown ? null : write.reason;
  const voiceId = agent.data?.engine_voice_id ?? null;
  const language = agent.data?.language_primary ?? null;
  const held = useHeldVoiceRead(session, clientCatalogueAudience(session), agentId, voiceId, catalogue.data);
  const price = useVoiceMinutePrices(session);
  const surcharged = agent.data?.llm_surcharged === true;
  const llm = useOrganizationLlmDefaults(session, surcharged);
  const inForce = agent.data && surcharged && llm.data ? agentInForceSurcharge(agentLlmView(agent.data), llm.data) : null;
  const surcharge = inForce !== null && compareRates(inForce, "0") === "dearer" ? inForce : null;

  const [picked, setPicked] = useState<string | null>(null);
  const [opened, setOpened] = useState<ReadonlySet<string>>(() => new Set());
  const selected = picked ?? voiceId;
  const changed = agent.data !== undefined && selected !== voiceId;
  useUnsavedGuard(changed);
  const pickedLabel = changed ? (catalogue.data?.voices.find((voice) => voice.voice_id === picked)?.label ?? null) : null;
  useEffect(() => onPicking(pickedLabel), [onPicking, pickedLabel]);

  // The confirm row, and the button that had focus, go once a voice is saved: focus goes to it.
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
  }, [savedPick, feedback.status]);

  const loaded = loadedState(catalogue, "voices");
  if (!loaded.data) return loaded.node;
  // Which voice is in use comes with the agent: without it every row reads as not chosen.
  if (agent.isPending) return <Skeleton rows={3} label="Getting its voices…" />;
  const data = loaded.data;
  if (!data.available) return null;

  const control: SaveControl | null = agent.data ? saveControl(save, feedback.status, lockReason, "engine_voice_id") : null;
  const locked = control === null || lockReason !== null || control.status === "pending";
  const onOffer = data.voices.filter((voice) => voice.standing === "offered");
  // A voice off the picker is listed only while it is the one this agent holds (D-880).
  const own = [...data.voices, ...(held.voice ? [held.voice] : [])].find(
    (voice) => voice.standing !== "offered" && voice.voice_id === voiceId,
  );
  const spoken = openingLanguage(onOffer, language);
  const kept = (voice: EngineCatalogueVoice) => voice.voice_id === voiceId || voice.voice_id === selected;
  const shown = onOffer.filter((voice) => kept(voice) || matchesShelf(voice, { ...ANY, language: spoken }));

  const row = (voice: EngineCatalogueVoice) => (
    <VoiceRow
      key={voice.voice_id}
      voice={voice}
      session={session}
      auditionAgent={lockReason === null ? agentId : null}
      checked={selected === voice.voice_id}
      current={voiceId === voice.voice_id}
      disabled={locked || !voice.offerable}
      unspoken={kept(voice) ? unspokenNote(voice, language) : null}
      onSounding={onSounding}
      note={note.words && voiceId === voice.voice_id && (note.about === null || note.about === voice.label) ? note.words : null}
      onPick={() => {
        control?.clear();
        setPicked(voice.voice_id);
      }}
    >
      {control && picked === voice.voice_id && (changed || control.status === "pending") ? (
        <ConfirmVoice
          control={control}
          locked={lockReason !== null}
          onCancel={() => {
            control.clear();
            setPicked(null);
          }}
        />
      ) : null}
    </VoiceRow>
  );

  return (
    <form
      ref={form}
      noValidate
      className="space-y-6"
      onSubmit={(event) => {
        event.preventDefault();
        if (!control || !changed || selected === null || locked) return;
        control.onSave(selected, () => {
          setPicked(null);
          setSavedPick(selected);
        });
      }}
    >
      <ReadAgainFailed what="The voices did not load again." read={catalogue} />
      {onOffer.some((voice) => !voice.offerable) ? <p className="text-meta text-ink-muted">{data.note}</p> : null}
      {lockReason ? <p className="text-meta text-ink-muted">{lockReason}</p> : null}
      {own ? (
        <div role="group" aria-labelledby="first-voice-own">
          <h4 id="first-voice-own" className="text-base leading-6 font-emphasis text-ink">
            In use now
          </h4>
          <p className="text-meta text-ink-muted">A {RUNGS.find((rung) => rung.value === own.rung)?.label} voice.</p>
          <div className={ROWS}>{row(own)}</div>
        </div>
      ) : held.unnamed ? (
        <p className="text-body text-ink">
          This agent&apos;s voice is no longer on the list. {lockReason ? null : "Pick one below to change it."}
        </p>
      ) : agent.data && voiceId === null ? (
        <p className="text-body text-ink">
          No voice yet. {lockReason ? "It needs" : "Pick one: it needs"} one before it can take or make calls.
        </p>
      ) : null}

      {onOffer.length === 0 && !own ? (
        <p className="text-body text-ink-muted">No voice is offered yet.</p>
      ) : (
        RUNGS.map((rung) => {
          const offered = onOffer.filter((voice) => voice.rung === rung.value);
          const closed = rung.value === "studio" && !data.studio_available;
          if (closed && offered.length === 0) return null;
          const voices = closed ? [] : shown.filter((voice) => voice.rung === rung.value);
          const all = opened.has(rung.value) || voices.length <= SHOWN_FIRST + 1;
          const listed = all ? voices : voices.filter((voice, index) => index < SHOWN_FIRST || kept(voice));
          const headingId = `first-voice-${rung.value}`;
          return (
            <div key={rung.value} role="group" aria-labelledby={headingId}>
              <KindHeading id={headingId} rung={rung} price={price(rung.value)} surcharge={surcharge} />
              {closed ? (
                <p className="mt-2 text-body text-ink-muted">
                  {data.studio_note ?? "Studio voices are not available on this account yet."}
                </p>
              ) : voices.length === 0 ? (
                <p className="mt-2 text-body text-ink-muted">
                  {offered.length === 0
                    ? `No ${rung.label} voice is offered yet.`
                    : `No ${rung.label} voice speaks ${languageName(spoken) ?? "its language"} yet.`}
                </p>
              ) : (
                <div className={ROWS}>{listed.map(row)}</div>
              )}
              {listed.length < voices.length ? (
                <button
                  type="button"
                  className={`${TEXT_ACTION} mt-1`}
                  onClick={() => setOpened((before) => new Set([...before, rung.value]))}
                >
                  Show {voices.length - listed.length} more
                </button>
              ) : null}
              {rung.value === "clear" && lockReason === null && listed.some((voice) => voice.preview_available) ? (
                <p className="mt-2 text-meta text-ink-muted">{CLEAR_SAMPLE_NOTE}</p>
              ) : null}
            </div>
          );
        })
      )}
      {onOffer.length > shown.length ? (
        <Link href={allHref} className={TEXT_ACTION}>
          See every voice
        </Link>
      ) : null}
    </form>
  );
}

/** The rows' ground reaches past the words on both sides, so the play buttons stand on the
 *  heading's edge and a chosen row still has room round it. */
const ROWS = "-mx-2.5 mt-2 space-y-1";

/** A kind of voice and what a minute on it costs, each said once for the whole kind. */
function KindHeading({
  id,
  rung,
  price,
  surcharge,
}: {
  id: string;
  rung: (typeof RUNGS)[number];
  price: VoiceMinutePrice;
  surcharge: string | null;
}) {
  const words = priceWords(price);
  return (
    <div>
      <div className="flex flex-wrap items-baseline justify-between gap-x-4 text-base leading-6 font-emphasis text-ink">
        <h4 id={id} className="text-base! leading-6! font-emphasis!">
          {rung.label} voices
        </h4>
        {words ? <p className="tabular-nums">{words}</p> : null}
      </div>
      <div className="flex justify-between gap-x-4 text-sm leading-5 text-ink-muted">
        <p>{rung.blurb}</p>
        {price.kind === "card" && price.trial ? <p className="ml-auto shrink-0 text-brand-strong">{FREE_ON_TRIAL}</p> : null}
      </div>
      {surcharge !== null && price.kind !== "unknown" && words ? (
        <p className="text-meta text-ink-muted sm:text-right">+ {formatINRExact(surcharge)} a minute for the AI model</p>
      ) : null}
    </div>
  );
}

/**
 * The play control at the size a voice deserves. `VoiceAudition` and `VoicePreviewButton` own the
 * sound, its refusals and the day's limit, and take no look of their own, so theirs is set here: a
 * round button without its word (its name says it), and what went wrong on a line under the row.
 */
const LEAD_PLAY =
  "contents [&_button]:size-11! [&_button]:min-h-0! [&_button]:shrink-0 [&_button]:rounded-full! [&_button]:border-transparent! [&_button]:p-0! [&_button]:shadow-none! [&_button_svg]:size-5! " +
  "[&_button_span[aria-hidden]:not(:has(svg))]:hidden " +
  "[&_[role=status]:not(.sr-only)]:order-last [&_[role=status]:not(.sr-only)]:basis-full [&_[role=status]:not(.sr-only)]:pb-1 [&_[role=status]:not(.sr-only)]:pl-14";
const PLAY_STILL = "[&_button]:bg-app! [&_button]:text-brand-strong! [&_button:hover]:bg-brand/25!";
const PLAY_ON_CHOSEN = "[&_button]:bg-surface! [&_button]:text-brand-strong! [&_button:hover]:bg-brand/25!";
const PLAY_SOUNDING = "[&_button]:bg-brand-strong! [&_button]:text-white! [&_button:hover]:bg-brand-deep!";

/** One voice: play it at the left, choose it with the rest of the row. */
function VoiceRow({
  voice,
  session,
  auditionAgent,
  checked,
  current,
  disabled,
  unspoken,
  onPick,
  onSounding,
  note,
  children,
}: {
  voice: EngineCatalogueVoice;
  session: Session;
  /** The agent whose opening a Studio voice says; null for someone who may not spend a sample. */
  auditionAgent: string | null;
  checked: boolean;
  /** The voice callers hear now. */
  current: boolean;
  disabled: boolean;
  unspoken: string | null;
  onPick: () => void;
  onSounding: (label: string | null) => void;
  note: string | null;
  /** What saves the pick, under the row it is about. */
  children: ReactNode;
}) {
  const [sounding, setHeard] = useState(false);
  const setSounding = (on: boolean) => {
    setHeard(on);
    onSounding(on ? voice.label : null);
  };
  const offPicker = voice.standing !== "offered";
  const opening = auditionAgent !== null && voice.rung === "studio" && voice.offerable;
  const heard = opening || voice.preview_available;
  const facts = shelfFacts(voice);
  const reason = offPicker || voice.offerable ? null : voice.reason;
  const short = reason ? shortReason(reason) : null;
  const cut = reason !== null && short !== null && short.length < reason.replace(/[.;:]\s*$/, "").length;
  const standing = offPicker ? voice.reason : null;
  return (
    <div
      // The sound's own events, caught on their way down, so the line moves for this voice and for
      // nothing else: a media element's events do not bubble.
      onPlayCapture={() => setSounding(true)}
      onPauseCapture={() => setSounding(false)}
      onEndedCapture={() => setSounding(false)}
      className={`group/voice flex flex-wrap items-center gap-x-3 rounded-2xl p-2.5 transition-colors duration-(--duration-fast) ${
        checked ? "bg-brand-soft" : disabled ? "" : "hover:bg-ink/[0.03]"
      }`}
    >
      {heard ? (
        <div data-lead="" className={`${LEAD_PLAY} ${sounding ? PLAY_SOUNDING : checked ? PLAY_ON_CHOSEN : PLAY_STILL}`}>
          {opening ? (
            <VoiceAudition control={{ session, agentId: auditionAgent }} voice={voice} />
          ) : (
            <VoicePreviewButton
              session={session}
              path={CLIENT_PREVIEW_PATH}
              voiceId={voice.voice_id}
              label={voice.label}
              compact
              noteBelow
            />
          )}
        </div>
      ) : (
        <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full border border-dashed border-ink/25 text-ink-faint">
          <VolumeOff className="size-4" />
        </span>
      )}
      <label
        className={`@container flex min-h-12 min-w-0 flex-1 items-center gap-2.5 rounded-md has-[:focus-visible]:ring-2 has-[:focus-visible]:ring-brand-strong has-[:focus-visible]:ring-offset-2 ${
          disabled ? "cursor-not-allowed" : "cursor-pointer"
        }`}
      >
        <input
          type="radio"
          name="first-voice"
          value={voice.voice_id}
          className="sr-only"
          checked={checked}
          disabled={disabled}
          onChange={onPick}
        />
        <span className="min-w-0 flex-1">
          <span className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
            <span className={`text-base leading-6 font-emphasis [overflow-wrap:anywhere] ${reason ? "text-ink-muted" : "text-ink"}`}>{voice.label}</span>
            {current ? <StatusPill tone="ok" className={checked ? "bg-surface!" : ""}>In use</StatusPill> : null}
          </span>
          <span className="block text-sm leading-5 text-ink-muted">
            {facts && voice.language_note ? `${facts}. ${voice.language_note}` : (facts ?? voice.language_note)}
          </span>
          {note ? <span className="block text-sm leading-5 text-pretty text-ink-muted">{note}</span> : null}
          {heard ? null : <span className="block text-meta text-ink-muted">No sample to play yet.</span>}
          {short ? <span className="block text-meta text-ink-muted">{short}</span> : null}
          {standing || unspoken ? (
            <span
              className={`mt-1 block text-meta ${unspoken || voice.standing === "unavailable" ? "text-danger" : "text-ink-muted"}`}
            >
              {[standing, unspoken].filter(Boolean).join(" ")}
            </span>
          ) : null}
        </span>
        {heard ? (
          <>
            <VoiceBars sounding={sounding} />
            <span aria-hidden className="hidden shrink-0 text-meta text-ink-muted @sm:group-has-[[data-lead]_[aria-busy=true]]/voice:inline">
              Getting it ready…
            </span>
          </>
        ) : null}
        <span
          aria-hidden
          className={`grid size-6 shrink-0 place-items-center rounded-full border ${
            checked ? "border-action bg-action text-on-action" : disabled ? "border-line" : "border-ink-faint"
          }`}
        >
          {checked ? <Check className="size-3.5" strokeWidth={3} /> : null}
        </span>
      </label>
      {reason && cut ? (
        <InfoTip label={`Why ${voice.label} cannot be chosen`} align="end">
          <p>{reason}</p>
        </InfoTip>
      ) : null}
      {children}
    </div>
  );
}

/** Each bar's height while the voice is heard, and its own pace, so they never move in step. */
const BARS = [
  [0.4, 620], [0.7, 480], [0.5, 700], [0.95, 540], [0.65, 660], [0.8, 500], [0.45, 720], [0.6, 580], [1, 520], [0.75, 640],
  [0.5, 460], [0.85, 690], [0.6, 560], [0.9, 610], [0.45, 490], [0.7, 670], [0.55, 530], [0.35, 600],
] as const;

/** A voice's line: flat while it is silent, moving while it is heard. On the narrowest phone the name
 *  needs its room, and the play button alone says it. */
function VoiceBars({ sounding }: { sounding: boolean }) {
  return (
    <span
      aria-hidden
      data-sounding={sounding || undefined}
      className="hidden h-8 shrink-0 items-center gap-[3px] @min-[13rem]:flex @sm:group-has-[[data-lead]_[aria-busy=true]]/voice:hidden"
    >
      {BARS.map(([height, pace], index) => (
        <span
          key={index}
          className={`w-[3px] rounded-full ${index > 4 ? "hidden @sm:block" : ""} ${sounding ? "stage-level bg-brand" : "h-[3px]! bg-ink/25"}`}
          style={{ height: `${height * 100}%`, animationDuration: `${pace}ms`, animationDelay: `${-index * 90}ms` }}
        />
      ))}
    </span>
  );
}

/** Saving the pick, on the row that was picked. It is the screen's filled button while it shows:
 *  the step's own waits for it, so a pick is never left behind by going on. */
function ConfirmVoice({
  control,
  locked,
  onCancel,
}: {
  control: SaveControl;
  locked: boolean;
  onCancel: () => void;
}) {
  const row = useRef<HTMLDivElement>(null);
  // The last rows of a phone lie under the pinned bar, and the confirm opens below its row.
  // In braces: newer browsers return a promise here, which React would call as the clean-up.
  useEffect(() => {
    row.current?.scrollIntoView?.({ block: "nearest" });
  }, []);
  const busy = control.status === "pending";
  return (
    <div ref={row} className="settings-enter basis-full scroll-mb-52 space-y-2 pt-2 pb-1 sm:pl-14 lg:scroll-mb-28">
      <div className="flex flex-wrap items-center gap-2">
        <ActionButton
          type="submit"
          variant="primary"
          status={control.status}
          retryable={retryCanCure(control.error)}
          pendingLabel="Saving…"
          successLabel="Saved"
          disabled={locked && !busy}
        >
          Use this voice
        </ActionButton>
        <ActionButton variant="secondary" disabled={busy} onClick={onCancel}>
          Cancel
        </ActionButton>
      </div>
      <p className="text-meta text-ink-muted">{NEXT_CALL_NOTE}</p>
      {control.error ? <ProblemNotice error={control.error} /> : null}
    </div>
  );
}
