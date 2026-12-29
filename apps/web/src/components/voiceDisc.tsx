"use client";

import { Loader2, Pause, Play, VolumeOff } from "lucide-react";

import type { useVoiceClip } from "@/components/voicePreviewButton";
import type { EngineCatalogueVoice } from "@/lib/api/engineCatalogue";
import { LIGHT_NAMES, lightGround, type LightName } from "@/lib/light/palettes";

/** Clear starts on the warm lights and Studio on the greens, so the two kinds open differently. */
const FIRST_LIGHT = { clear: "sunrise", studio: "garden" } as const satisfies Record<string, LightName>;
const LIGHTS_IN_TURN: readonly LightName[] = ["sunrise", "evening", "rose", "festival", "plum", "garden", "sea", "night", "green"];

/**
 * A voice's own light: its place among the voices of its kind, so neighbours in the list never
 * share one and the card on the agent's page wears the same light as the row it was picked from.
 */
export function voiceLight(voice: EngineCatalogueVoice, voices: readonly EngineCatalogueVoice[]): LightName {
  const place = voices.filter((other) => other.rung === voice.rung).findIndex((other) => other.voice_id === voice.voice_id);
  const from = LIGHTS_IN_TURN.indexOf(FIRST_LIGHT[voice.rung]);
  return LIGHTS_IN_TURN[(from + Math.max(place, 0)) % LIGHT_NAMES.length]!;
}

type Clip = ReturnType<typeof useVoiceClip>;

/** The round play control of one voice, in its own light. */
export function VoiceDisc({ clip, light, label }: { clip: Clip; light: LightName; label: string }) {
  const Icon = clip.loading ? Loader2 : clip.isPlaying ? Pause : Play;
  return (
    <button
      type="button"
      onClick={clip.toggle}
      aria-busy={clip.loading || undefined}
      aria-label={`${clip.isPlaying ? "Pause" : "Play"} the preview of ${label}`}
      style={lightGround(light)}
      className="press grid size-[2.875rem] shrink-0 place-items-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand-strong focus-visible:ring-offset-2"
    >
      <span className="grid size-[1.875rem] place-items-center rounded-full bg-surface text-brand-strong">
        <Icon
          aria-hidden
          fill={clip.loading ? "none" : "currentColor"}
          className={`size-3.5 ${clip.loading ? "animate-spin motion-reduce:animate-none" : clip.isPlaying ? "" : "translate-x-px"}`}
        />
      </span>
    </button>
  );
}

/** The same disc for a voice we hold no sample of yet. */
export function SilentDisc({ light }: { light: LightName }) {
  return (
    <span aria-hidden style={lightGround(light)} className="grid size-[2.875rem] shrink-0 place-items-center rounded-full opacity-60">
      <span className="grid size-[1.875rem] place-items-center rounded-full bg-surface text-ink-muted">
        <VolumeOff className="size-3.5" />
      </span>
    </span>
  );
}

/** Each bar's height and its own pace, so they never move in step. */
const BARS = [
  [0.35, 620], [0.6, 480], [0.9, 700], [0.5, 540], [0.75, 660], [1, 500], [0.65, 720], [0.4, 580], [0.8, 520], [0.55, 640],
  [0.95, 460], [0.7, 690], [0.45, 560], [0.75, 610], [0.35, 490], [0.55, 670], [0.8, 530], [0.5, 600], [0.7, 510], [0.4, 650],
] as const;

/** The voice being heard, in the place of the words under its name. */
export function VoiceWave() {
  return (
    <span aria-hidden data-sounding="" className="flex h-5 items-center gap-[2.5px]">
      {BARS.map(([height, pace], index) => (
        <span
          key={index}
          className="stage-level w-[2.5px] rounded-full bg-brand"
          style={{ height: `${height * 100}%`, animationDuration: `${pace}ms`, animationDelay: `${-index * 90}ms` }}
        />
      ))}
    </span>
  );
}
