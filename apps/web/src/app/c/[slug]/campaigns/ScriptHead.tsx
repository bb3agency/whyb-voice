"use client";

/**
 * What the saved script says, at a glance: the words a caller hears first, then the goal and the
 * three things it is made of, on the light the campaign's other sections stand on. The steps
 * themselves are read on the flow under it.
 */

import { BookOpen, ChevronRight, Flag, ListChecks, MessageCircleQuestion, Pencil, type LucideIcon } from "lucide-react";
import type { ReactNode } from "react";

import { AgentMark } from "@/components/console/agentMark";
import { lightGround } from "@/lib/light/palettes";
import type { CallScript } from "@/lib/api/script";
import type { Place } from "@/lib/places";

function Tile({ place, icon: Icon, label, value, onPress }: { place: Place; icon: LucideIcon; label: string; value: string; onPress?: () => void }) {
  return (
    <button
      type="button"
      data-place={place}
      disabled={!onPress}
      onClick={onPress}
      className="press group flex min-w-0 flex-col rounded-[0.9375rem] bg-surface p-3 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand sm:px-4"
    >
      <span className="flex items-center justify-between gap-2">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.625rem] bg-(--place-tint) text-(--place)">
          <Icon className="size-4" />
        </span>
        <span className="text-[1.75rem] leading-none font-semibold tracking-tight tabular-nums text-ink">{value}</span>
      </span>
      <span className="mt-2 flex items-center gap-0.5 text-body font-semibold text-ink">
        <span className="min-w-0 truncate">{label}</span>
        <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-faint transition-transform group-hover:translate-x-0.5" />
      </span>
    </button>
  );
}

const Edit = ({ label, onPress }: { label: string; onPress: () => void }) => (
  <button type="button" onClick={onPress} aria-label={label} className="press -my-2 -mr-2 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-ink/[0.06] hover:text-ink touch:size-11">
    <Pencil aria-hidden className="size-4" />
  </button>
);

export function ScriptHead({
  agent,
  script,
  counts,
  onOpening,
  onGoal,
  onSteps,
  onFacts,
  onAnswers,
  actions,
}: {
  agent: { id: string | null; name: string | null };
  script: CallScript;
  counts: { steps: number; replies: number };
  onOpening?: () => void;
  onGoal?: () => void;
  onSteps: () => void;
  onFacts?: () => void;
  onAnswers?: () => void;
  actions: ReactNode;
}) {
  return (
    <div className="space-y-3">
      <div style={lightGround("evening")} className="space-y-2 rounded-[1.375rem] p-2 sm:p-2.5">
        <div className="rounded-[0.9375rem] bg-surface p-4 sm:px-5">
          <div className="flex items-center gap-2.5">
            <AgentMark id={agent.id} name={agent.name} size="md" />
            <p className="min-w-0 flex-1 text-meta font-semibold text-ink-muted">First thing it says</p>
            {onOpening ? <Edit label="Change the first thing it says" onPress={onOpening} /> : null}
          </div>
          <p className="mt-2.5 text-body leading-relaxed text-ink [overflow-wrap:anywhere] sm:text-[1.0625rem]">{script.opening_line}</p>
        </div>
        <div className="grid grid-cols-3 gap-2">
          <Tile place="evening" icon={ListChecks} value={String(counts.steps)} label="Steps" onPress={onSteps} />
          <Tile place="sea" icon={BookOpen} value={String(script.faqs.length)} label="Facts" onPress={onFacts} />
          <Tile place="rose" icon={MessageCircleQuestion} value={String(script.objections.length)} label="If “no”" onPress={onAnswers} />
        </div>
      </div>
      <div data-place="green" className="flex gap-3 rounded-[1.125rem] bg-(--place-tint) p-4">
        <span aria-hidden className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-surface text-(--place)">
          <Flag className="size-4.5" />
        </span>
        <div className="min-w-0 flex-1">
          <p className="text-body font-semibold text-(--place)">The goal</p>
          <p className="mt-0.5 text-body text-ink">{script.goal}</p>
        </div>
        {onGoal ? <Edit label="Change the goal" onPress={onGoal} /> : null}
      </div>
      {/* On a phone they share the width, so none falls to a line of its own. */}
      <div className="flex items-stretch gap-2 max-sm:[&>button:not([aria-haspopup])]:min-w-0! max-sm:[&>button:not([aria-haspopup])]:flex-1 max-sm:[&>button:not([aria-haspopup])]:justify-center max-sm:[&>button:not([aria-haspopup])]:px-0! max-sm:[&>button:not([aria-haspopup])]:text-meta!">{actions}</div>
    </div>
  );
}
