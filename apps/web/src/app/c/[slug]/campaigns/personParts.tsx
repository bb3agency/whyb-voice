"use client";

import { useRef, useState, type ReactNode } from "react";
import { Ban, Check, MessageCircleQuestion, Pause, PhoneMissed, Play, Trophy, type LucideIcon } from "lucide-react";

import { useListenAccess, useRecordingLink } from "@/app/c/[slug]/calls/[callId]/transcriptAccess";
import { DatePicker } from "@/components/arc/calendar";
import { ChipGroup } from "@/components/arc/chip-group";
import { useActionFeedback } from "@/components/arc/feedback";
import { addDays, todayIST } from "@/components/arc/ist-dates";
import { useClientRealm } from "@/lib/api/session";
import type { OwnResult } from "@/lib/api/sortedPeople";
import { formatDayShort } from "@/lib/istTime";
import type { Place } from "@/lib/places";

export const SECTION = "text-body font-semibold text-ink";
/** A row of a person with no name is called by the number. */
export const calledName = (person: { name: string | null; phone_e164: string }) => person.name?.trim() || person.phone_e164;
export const firstName = (person: { name: string | null; phone_e164: string }) => calledName(person).split(" ")[0]!;

/** What a result does to the person, which is all we know of it: how many there are and what each is
 *  called is the business's own list. */
const DOES: Record<OwnResult["does"], { place: Place; icon: LucideIcon; words: string }> = {
  done: { place: "green", icon: Trophy, words: "Done" },
  again: { place: "festival", icon: MessageCircleQuestion, words: "Call again" },
  no_reply: { place: "sea", icon: PhoneMissed, words: "Stays on the list" },
  stop: { place: "rose", icon: Ban, words: "No more calls" },
};

export function ResultTiles({ results, chosen, disabled, onChoose }: { results: readonly OwnResult[]; chosen: string | null; disabled?: boolean; onChoose: (result: OwnResult) => void }) {
  return (
    <div role="group" aria-label="How did it go?" className="grid grid-cols-2 gap-2">
      {results.map((each) => {
        const { place, icon: Icon, words } = DOES[each.does];
        const on = chosen === each.key;
        return (
          <button
            key={each.key}
            type="button"
            aria-pressed={on}
            disabled={disabled}
            data-place={place}
            onClick={() => onChoose(each)}
            className={`press relative flex min-w-0 flex-col items-start gap-2.5 rounded-2xl p-3 text-left transition-colors ${on ? "bg-(--place-tint) ring-2 ring-(--place)" : "bg-surface ring-1 ring-line"}`}
          >
            <span aria-hidden className={`grid size-8.5 place-items-center rounded-[0.625rem] text-(--place) ${on ? "bg-surface" : "bg-(--place-tint)"}`}>
              <Icon className="size-4.5" />
            </span>
            <span className="min-w-0">
              <span className="block text-body font-semibold text-ink [text-wrap:balance]">{each.label}</span>
              <span className="block text-meta text-ink-muted">{words}</span>
            </span>
            {on ? (
              <span aria-hidden className="absolute top-3 right-3 grid size-5 place-items-center rounded-full bg-(--place) text-surface">
                <Check className="size-3.5" />
              </span>
            ) : null}
          </button>
        );
      })}
    </div>
  );
}

/** Days to call somebody again on: the day they named, the near ones, and any other from the calendar. */
export function AgainOn({ after, named, on, onDay }: { after?: string; named: string | null; on: string | null; onDay: (day: string | null) => void }) {
  const today = todayIST();
  const near = [...new Set([...(named && named > today ? [named] : []), addDays(today, 1), addDays(today, 3)])];
  const offered = on !== null && near.includes(on);
  return (
    <section>
      <h3 className={SECTION}>{after ? `${after}. Call again on` : "Call again on"}</h3>
      <div className="mt-2.5 flex flex-wrap items-center gap-2">
        <ChipGroup
          mode="single"
          label="Call again on"
          value={offered ? on : null}
          onChange={(next) => onDay(next)}
          chips={near.map((each) => ({ value: each, label: each === addDays(today, 1) ? "Tomorrow" : formatDayShort(each) }))}
        />
        <DatePicker label="Another day" hideLabel value={offered ? null : on} onChange={(next) => onDay(next)} min={today} placeholder="Another day" className="w-44" />
      </div>
    </section>
  );
}

/**
 * The recording of one call, played from where somebody pressed without leaving the list. The link is
 * asked for on the first press: each one is a read the audit log keeps.
 */
export function useHearing(callId: string | null): { may: boolean; playing: number | null; hear: (ms: number) => void; player: ReactNode } {
  const { session } = useClientRealm();
  const may = useListenAccess(session).allowed && callId !== null;
  const link = useRecordingLink(session, callId ?? "");
  const feedback = useActionFeedback(link, { errorTitle: "Could not play this call" });
  const audio = useRef<HTMLAudioElement>(null);
  const from = useRef(0);
  const [playing, setPlaying] = useState<number | null>(null);
  const start = () => {
    const player = audio.current;
    if (!player) return;
    player.currentTime = from.current / 1000;
    void player.play().catch(() => setPlaying(null));
  };
  return {
    may,
    playing,
    hear: (ms) => {
      if (playing === ms) return audio.current?.pause();
      from.current = ms;
      setPlaying(ms);
      if (link.data) start();
      else feedback.run();
    },
    player: link.data ? (
      // eslint-disable-next-line jsx-a11y/media-has-caption -- the words are written beside the button
      <audio ref={audio} src={link.data.url} preload="auto" onLoadedMetadata={start} onPause={() => setPlaying(null)} onEnded={() => setPlaying(null)} onError={() => setPlaying(null)} className="hidden" />
    ) : null,
  };
}

/** "0:42" into the call, and a press that plays it from there. */
export function HearAt({ ms, hearing }: { ms: number; hearing: ReturnType<typeof useHearing> }) {
  const seconds = Math.floor(ms / 1000);
  const at = `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;
  const on = hearing.playing === ms;
  const Icon = on ? Pause : Play;
  return (
    <button
      type="button"
      aria-label={on ? `Stop at ${at}` : `Hear it at ${at}`}
      onClick={() => hearing.hear(ms)}
      className="press flex h-11 shrink-0 items-center gap-1.5 rounded-xl bg-(--place-tint) px-3 text-meta font-semibold tabular-nums text-(--place)"
    >
      <Icon aria-hidden className="size-4" /> {at}
    </button>
  );
}

export function WideAction({ icon: Icon, label, main, disabled, onPress }: { icon: LucideIcon; label: string; main: boolean; disabled?: boolean; onPress: () => void }) {
  return (
    <button
      type="button"
      onClick={onPress}
      disabled={disabled}
      className={`press flex min-h-12 items-center justify-center gap-2 rounded-xl px-3 text-body font-semibold disabled:opacity-50 ${main ? "bg-brand-strong text-white" : "bg-brand-soft text-brand-strong"}`}
    >
      <Icon aria-hidden className="size-4.5 shrink-0" /> {label}
    </button>
  );
}
