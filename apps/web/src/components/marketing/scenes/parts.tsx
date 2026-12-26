import type { ReactNode } from "react";
import type { LucideIcon } from "lucide-react";

import { lightStill } from "@/lib/light/palettes";
import { HeroWave } from "@/components/marketing/home/mockups/heroWave";

/** The beats a part can enter on, spelled out because Tailwind and the stylesheet read literals. */
export type Beat = 0 | 1 | 2 | 3 | 4 | 5 | 6 | 7 | 8 | 9 | 10;

/** The class that brings a part in at its beat. Beat 0 is there from the start. */
export function enters(beat: Beat, how: "sc-in" | "sc-pop" | "sc-draw" = "sc-in"): string {
  return beat === 0 ? "" : `${how} sc-${beat}`;
}

/** The agent: our logo's bubble with its voice, in the light its picture stands on (`lightStage.tsx`). */
export function VoiceBubble({ className = "size-14" }: { className?: string }) {
  return (
    <span className={`relative block shrink-0 overflow-hidden rounded-[34%] rounded-br-none ${className}`}>
      <span
        className="mk-drift absolute -inset-1/4 bg-cover bg-center"
        style={{ backgroundImage: `var(--bubble, url(${lightStill("green")}))` }}
      />
      <HeroWave className="absolute inset-0 m-auto w-[56%] fill-white" />
    </span>
  );
}

const TONE = {
  plain: "bg-surface text-ink-muted",
  stop: "bg-chart-danger/10 text-chart-danger",
  go: "bg-brand-soft text-brand-strong dark:text-brand-bright",
} as const;

/** One step: a round mark and a few words, on a white strip. */
export function Step({
  icon: Icon,
  tone = "plain",
  title,
  note,
  end,
  beat = 0,
  className = "",
}: {
  icon?: LucideIcon;
  tone?: keyof typeof TONE;
  title: ReactNode;
  note?: ReactNode;
  end?: ReactNode;
  beat?: Beat;
  className?: string;
}) {
  return (
    <span
      className={`flex items-center gap-3 rounded-2xl border border-line bg-surface p-3 pr-4 ${enters(beat)} ${className}`}
    >
      {Icon ? (
        <span className={`flex size-10 shrink-0 items-center justify-center rounded-full ${TONE[tone]}`}>
          <Icon className="size-5" strokeWidth={1.75} />
        </span>
      ) : (
        <VoiceBubble className="size-10" />
      )}
      <span className="min-w-0 flex-1">
        <span className="block text-base leading-5 text-ink">{title}</span>
        {note ? <span className="mt-0.5 block text-sm leading-5 text-ink-muted">{note}</span> : null}
      </span>
      {end}
    </span>
  );
}

/** The line that leads from one step to the next, drawn as time passes. */
export function Then({ beat, words }: { beat: Beat; words?: string }) {
  return (
    <span className="flex h-9 items-center gap-3 pl-8">
      <span className={`h-full w-px bg-ink/40 ${enters(beat, "sc-draw")}`} />
      {words ? <span className={`rounded-full bg-surface px-3 py-1 text-sm text-ink-muted ${enters(beat)}`}>{words}</span> : null}
    </span>
  );
}

/** Two states in one place: the first gives way to the second at `beat`. */
export function Swap({ beat, from, to }: { beat: Beat; from: ReactNode; to: ReactNode }) {
  return (
    <span className="grid justify-items-end *:col-start-1 *:row-start-1">
      <span className={`sc-out sc-${beat}`}>{from}</span>
      <span className={enters(beat, "sc-pop")}>{to}</span>
    </span>
  );
}
