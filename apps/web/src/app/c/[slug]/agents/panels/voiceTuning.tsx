"use client";

/**
 * HOW IT SOUNDS — the agent's speed on any voice (D-884), and loudness and emotion on a
 * Studio voice (D-843).
 *
 * The sliders put Normal (1.0, the voice's own) in the MIDDLE although no range is centred
 * on it (speed 0.6-1.5 on Studio and 0.7-1.3 on Clear, loudness 0.5-2.0): each half of the
 * track is scaled to its own side, so "slower" and "faster" get the same travel. The range
 * and step are the server's for the voice in use (`options`). Normal is sent as null, which
 * is the voice's own setting rather than a value on top of it.
 *
 * One sentence (founder, 26 Dec 2026): each setting is a value in it, and a pressed value opens its
 * own control under the row. They share one draft, because a sample speaks all three and one save
 * sends them; a setting changed and not saved therefore stays in view beside the one opened next.
 *
 * "Hear it" (Studio only: there is no sample of a Clear voice at a chosen speed) speaks a
 * fixed sample line with the settings as they are on screen, unsaved; each press uses one of
 * the account's samples for the day, so it plays only on a press. A Studio voice that keeps
 * the pace it was recorded at refuses speed; that refusal is said as a sentence and the
 * other settings stay usable. Nothing here names the voice provider (D-679).
 */

import { useEffect, useId, useRef, useState } from "react";
import { Gauge } from "lucide-react";

import { ActionButton, useActionFeedback } from "@/components/arc/feedback";
import { ReadAgainFailed } from "@/components/readAgainFailed";
import { FIELD, FIELD_LABEL, NoticeBox, ProblemNotice, Skeleton } from "@/components/ui";
import { Slider as KitSlider } from "@/components/arc/slider";
import { OpenUnder, SentenceRow, ValueChip } from "@/components/callSentence";
import { InfoTip } from "@/components/console/infoTip";
import { TEXT_ACTION } from "@/components/console/section";
import { ApiProblem } from "@/lib/api/client";
import { useWriteAccess } from "@/lib/api/hooks";
import { useClientSession } from "@/lib/api/session";
import { useUnsavedGuard } from "@/lib/useUnsavedGuard";
import { quietOthers } from "@/lib/quietOthers";
import { callsFollow } from "@/lib/api/callHandling";
import { lookup } from "@/lib/lookup";
import {
  tuningNumber,
  useClientVoiceTuning,
  useClientVoiceTuningPreview,
  useSetClientVoiceTuning,
  type ClientVoiceTuning,
  type ClientVoiceTuningIn,
} from "@/lib/api/voiceTuning";

/** Slider positions either side of Normal. */
const HALF = 50;
const NORMAL = 1;

/** A value (min..max) as a slider position (0..2×HALF), Normal at HALF. */
export function positionOf(value: number, min: number, max: number): number {
  const clamped = Math.min(Math.max(value, min), max);
  const position =
    clamped <= NORMAL
      ? (HALF * (clamped - min)) / (NORMAL - min)
      : HALF + (HALF * (clamped - NORMAL)) / (max - NORMAL);
  return Math.round(position);
}

/** A slider position as a value on the voice's step (hundredths unless the server says). */
export function valueOf(position: number, min: number, max: number, step = 0.01): number {
  const raw =
    position <= HALF
      ? min + ((NORMAL - min) * position) / HALF
      : NORMAL + ((max - NORMAL) * (position - HALF)) / HALF;
  // Rounded to the step, then to hundredths, so 0.05 steps never come back as 1.1500000002.
  return Math.round(Math.round(raw / step) * step * 100) / 100;
}

/** Positions either side of Normal that land on it: a drag back to the middle stopped at
 *  0.98× or 1.02×, one position from Normal (founder, 3 Nov 2026). */
const NORMAL_DETENT = 2;

/** A dragged position, held on Normal when it lands within the detent. */
export function snapped(position: number): number {
  return Math.abs(position - HALF) <= NORMAL_DETENT ? HALF : position;
}

/** A key press as a value. It always moves at least one of the voice's own steps: several track
 *  positions can round to one step, and a press between two of them would change nothing. */
export function stepped(position: number, value: number, min: number, max: number, step = 0.01): number {
  const at = positionOf(value, min, max);
  const next = valueOf(position, min, max, step);
  if (position === at || next !== value) return next;
  const moved = value + (position > at ? step : -step);
  return Math.round(Math.min(Math.max(moved, min), max) * 100) / 100;
}

/** Hundredths with trailing zeros dropped: the slider steps in hundredths, so one decimal
 *  would make 1.05 and 1.1 read alike, while "1.10" breaks the no-needless-decimals rule. */
function trimmed(value: number): string {
  return String(Number(value.toFixed(2)));
}

export function multiplierLabel(value: number): string {
  return value === NORMAL ? "Normal" : `${trimmed(value)}×`;
}

const EMOTION_LABELS: Record<string, string> = {
  neutral: "Neutral",
  calm: "Calm",
  content: "Content",
  sad: "Sad",
  angry: "Angry",
  scared: "Scared",
  happy: "Happy",
  excited: "Excited",
};

function emotionLabel(emotion: string): string {
  return lookup(EMOTION_LABELS, emotion) ?? emotion.charAt(0).toUpperCase() + emotion.slice(1);
}

/** The settings one sentence holds. */
type Part = "speed" | "volume" | "emotion";

interface Draft {
  speed: number;
  volume: number;
  /** "" is none: the words decide. */
  emotion: string;
}

function draftOf(held: ClientVoiceTuning): Draft {
  return {
    speed: tuningNumber(held.speed) ?? NORMAL,
    volume: tuningNumber(held.volume) ?? NORMAL,
    emotion: held.emotion ?? "",
  };
}

/** Every field stated, Normal and none as null: a save sets the voice exactly as shown. */
function bodyOf(draft: Draft): ClientVoiceTuningIn {
  return {
    speed: draft.speed === NORMAL ? null : draft.speed,
    volume: draft.volume === NORMAL ? null : draft.volume,
    emotion: draft.emotion || null,
  };
}

function sameDraft(a: Draft, b: Draft): boolean {
  return a.speed === b.speed && a.volume === b.volume && a.emotion === b.emotion;
}

function codeOf(error: Error | null): string | null {
  return error instanceof ApiProblem ? error.code : null;
}

function Slider({
  id,
  label,
  slower,
  faster,
  value,
  min,
  max,
  step,
  disabled = false,
  onChange,
}: {
  id: string;
  label: string;
  slower: string;
  faster: string;
  value: number;
  min: number;
  max: number;
  step?: number;
  disabled?: boolean;
  onChange: (value: number) => void;
}) {
  // The track runs over positions, not values (each half is scaled to its own side), so the
  // words are read from `value` rather than from the position the slider hands back.
  // Only a finger or a mouse is held on Normal: held on it, an arrow key or a screen reader's
  // step could never leave it.
  const dragging = useRef(false);
  return (
    <div
      onPointerDownCapture={() => {
        dragging.current = true;
      }}
      onKeyDownCapture={() => {
        dragging.current = false;
      }}
    >
      <KitSlider
        id={id}
        label={label}
        min={0}
        max={2 * HALF}
        step={1}
        disabled={disabled}
        value={positionOf(value, min, max)}
        onChange={(position) =>
          onChange(
            dragging.current ? valueOf(snapped(position), min, max, step) : stepped(position, value, min, max, step),
          )
        }
        valueText={() => multiplierLabel(value)}
        spokenText={() => (value === NORMAL ? "Normal" : `${trimmed(value)} times normal`)}
        scale={[slower, "Normal", faster]}
        marks={[HALF]}
        // Shown only when there is something to reset: a greyed Reset beside "Normal" read
        // as broken (founder, 3 Nov 2026).
        labelAction={
          value === NORMAL || disabled ? undefined : (
            <button
              type="button"
              className={TEXT_ACTION}
              onClick={() => onChange(NORMAL)}
              aria-label={`Reset ${label.toLowerCase()} to normal`}
            >
              Reset
            </button>
          )
        }
      />
    </div>
  );
}

export function ClientVoiceTuning({ agentId, voiceId }: { agentId: string; voiceId: string | null }) {
  const session = useClientSession();
  const held = useClientVoiceTuning(session, agentId, voiceId);
  const save = useSetClientVoiceTuning(session, agentId, voiceId);
  const preview = useClientVoiceTuningPreview(session, agentId, voiceId);
  // Both refusals are drawn under the form (a used-up day and a voice that keeps its pace
  // each have their own sentence), so neither is toasted.
  const saveFeedback = useActionFeedback(save, { errorDisplay: "inline" });
  const previewFeedback = useActionFeedback(preview, { errorDisplay: "inline-only" });
  // Null follows the saved settings; set only by an edit, so a sample's refetch of the count
  // left today never throws away settings being tried.
  const [draft, setDraft] = useState<Draft | null>(null);
  const [open, setOpen] = useState<Part | null>(null);
  const [src, setSrc] = useState<string | null>(null);
  const audio = useRef<HTMLAudioElement>(null);
  const id = useId();

  // Saving is the owner's (`org:manage` on the route); anyone else reads what is set.
  const write = useWriteAccess(session, "org:manage", "change how this agent sounds");
  useUnsavedGuard(held.data !== undefined && draft !== null && !sameDraft(draft, draftOf(held.data)));

  // The voice is picked beside this panel and the panel stays mounted: settings tried on the
  // old voice, and its sample, must not be saved or played as the new one's.
  const resetPreview = preview.reset;
  useEffect(() => {
    setDraft(null);
    setSrc(null);
    resetPreview();
  }, [voiceId, resetPreview]);

  useEffect(() => {
    if (!preview.data) return;
    const url = URL.createObjectURL(preview.data);
    setSrc(url);
    return () => URL.revokeObjectURL(url);
  }, [preview.data]);

  useEffect(() => {
    if (!src) return;
    if (audio.current) quietOthers(audio.current);
    // A browser that refuses autoplay leaves the controls for a press.
    const started = audio.current?.play();
    if (started) void started.catch(() => undefined);
  }, [src]);

  if (!held.data) {
    return (
      <SentenceRow icon={Gauge} place="evening" plain>
        {held.isLoading ? (
          <Skeleton rows={1} />
        ) : (
          <ProblemNotice
            what="How it sounds did not load."
            error={held.error ?? new Error("Nothing came back.")}
            onRetry={() => void held.refetch()}
          />
        )}
      </SentenceRow>
    );
  }
  const data = held.data;
  const options = data.options;
  const studio = data.studio;
  const form = draft ?? draftOf(data);
  const dirty = !sameDraft(form, draftOf(data));
  const set = (patch: Partial<Draft>) => {
    setDraft({ ...form, ...patch });
  };
  const speedMin = tuningNumber(options.speed_min) ?? 0.6;
  const speedMax = tuningNumber(options.speed_max) ?? 1.5;
  const speedStep = tuningNumber(options.speed_step) ?? 0.01;
  // A Clear voice takes the speed alone, so a save leaves any Studio setting held unsent.
  // Nor does a Studio voice on calls that take no loudness or emotion: what is held stays held.
  const loudness = studio && callsFollow(options, "loudness");
  const emotion = studio && callsFollow(options, "emotion");
  const body = (): ClientVoiceTuningIn => {
    const full = bodyOf(form);
    return {
      speed: full.speed,
      ...(loudness ? { volume: full.volume } : {}),
      ...(emotion ? { emotion: full.emotion } : {}),
    };
  };
  const volumeMin = tuningNumber(options.volume_min) ?? 0.5;
  const volumeMax = tuningNumber(options.volume_max) ?? 2;
  const left = data.previews_left_today;
  const usedUp = left === 0;

  const now = draftOf(data);
  const shows = (part: Part) => open !== null && (open === part || form[part] !== now[part]);
  const chip = (part: Part, name: string, value: string) => (
    <ValueChip
      name={name}
      open={open === part}
      saved={open === null && saveFeedback.status === "success"}
      onPress={write.allowed ? () => setOpen(open === part ? (dirty ? part : null) : part) : undefined}
    >
      {value}
    </ValueChip>
  );
  const times = (value: number, of: string) => (value === NORMAL ? `normal ${of}` : `${multiplierLabel(value)} ${of}`);

  return (
    <SentenceRow icon={Gauge} place="evening">
      <ReadAgainFailed what="How it sounds did not load again." read={held} />
      Speaks at {chip("speed", "Speed", times(now.speed, "speed"))}
      {loudness ? (
        <>
          {emotion ? ", " : " and "}
          {chip("volume", "Loudness", times(now.volume, "loudness"))}
        </>
      ) : null}
      {emotion ? (
        <>
          {now.emotion ? " and sounds " : " with "}
          {chip("emotion", "Emotion", now.emotion ? emotionLabel(now.emotion).toLowerCase() : "no set emotion")}
        </>
      ) : null}
      <OpenUnder open={open !== null}>
        <form
          className="grid gap-5"
          noValidate
          onSubmit={(event) => {
            event.preventDefault();
            if (!write.allowed || !dirty || save.isPending) return;
            const sent = form;
            // A slider moved while it was saving is the next change, not part of this one.
            save.mutate(body(), {
              onSuccess: () =>
                setDraft((held) => {
                  if (held && !sameDraft(held, sent)) return held;
                  setOpen(null);
                  return null;
                }),
            });
          }}
        >
          <p className="text-meta text-ink-muted">
            {studio ? "For this agent, from its next call. Hear it first." : "For this agent only. Speed applies from the next call."}
            <InfoTip label="how it sounds" afterWords>
              <p>
                {studio
                  ? "Normal is the voice as made. These are guidance only, so listen first."
                  : callsFollow(options, "loudness")
                    ? "Normal is the voice's own pace. Loudness and emotion need a Studio voice."
                    : "Normal is the voice's own pace."}
              </p>
            </InfoTip>
          </p>
          {shows("speed") && (
            <Slider
              id={`${id}-speed`}
              label="Speed"
              slower="Slower"
              faster="Faster"
              value={form.speed}
              min={speedMin}
              max={speedMax}
              step={speedStep}
              onChange={(speed) => set({ speed })}
            />
          )}
          {loudness && shows("volume") && (
            <Slider
              id={`${id}-volume`}
              label="Loudness"
              slower="Quieter"
              faster="Louder"
              value={form.volume}
              min={volumeMin}
              max={volumeMax}
              onChange={(volume) => set({ volume })}
            />
          )}
          {emotion && shows("emotion") && (
            <div>
              <label htmlFor={`${id}-emotion`} className={FIELD_LABEL}>
                Emotion
              </label>
              <select
                id={`${id}-emotion`}
                className={FIELD}
                value={form.emotion}
                onChange={(event) => set({ emotion: event.target.value })}
              >
                <option value="">None (the words decide)</option>
                {options.emotions.map((emotion) => (
                  <option key={emotion} value={emotion}>
                    {emotionLabel(emotion)}
                  </option>
                ))}
              </select>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2 empty:hidden">
            {dirty || save.isPending ? (
              <ActionButton type="submit" variant="primary-sm" status={saveFeedback.status} pendingLabel="Saving…" successLabel="Saved">
                Save
              </ActionButton>
            ) : null}
            {studio && (
              <ActionButton
                variant="secondary-sm"
                status={previewFeedback.status}
                pendingLabel="Getting it…"
                successLabel="Playing"
                disabled={usedUp}
                onClick={() => previewFeedback.run(body())}
              >
                Hear it
              </ActionButton>
            )}
            {dirty || save.isPending ? (
              <ActionButton
                variant="secondary-sm"
                disabled={save.isPending}
                onClick={() => {
                  setDraft(null);
                  setOpen(null);
                }}
              >
                Cancel
              </ActionButton>
            ) : null}
            {studio && left !== null && (
              <span className="text-meta text-ink-muted">
                {left} of {options.previews_per_day} samples left today
              </span>
            )}
          </div>
        </form>
        {src && (
          <audio ref={audio} src={src} controls className="mt-4 w-full">
            <track kind="captions" />
          </audio>
        )}
        {!studio ? null : usedUp || codeOf(preview.error) === "voice_preview_daily_cap" ? (
          <NoticeBox tone="neutral" role="status">
            All {options.previews_per_day} samples used today. Saving still works.
          </NoticeBox>
        ) : (
          preview.error && <ProblemNotice error={preview.error} />
        )}
        {save.error && <ProblemNotice error={save.error} />}
      </OpenUnder>
    </SentenceRow>
  );
}
