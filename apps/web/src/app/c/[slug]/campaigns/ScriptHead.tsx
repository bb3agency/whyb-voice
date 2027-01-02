"use client";

/**
 * WHAT THE SAVED SCRIPT SAYS, AT A GLANCE, on a campaign and on an inbound line: the words a call
 * opens with, the three things the script is made of, and the goal. Each opens where it is changed;
 * a person who may not change the script reads the same card with nothing to press that would refuse.
 */

import { BookOpen, ChevronRight, Flag, ListChecks, MessageCircleQuestion, Pencil, type LucideIcon } from "lucide-react";
import Link from "next/link";
import { useId, useState, type ReactNode } from "react";

import { AgentMark } from "@/components/console/agentMark";
import { LightBand, LightTile, TintCard } from "@/components/console/lightCards";
import { TEXT_ACTION } from "@/components/console/section";
import type { CallScript } from "@/lib/api/script";
import type { HeardOpening } from "@/lib/api/scriptChecks";
import type { Place } from "@/lib/places";

import { sectionsOf } from "../agents/[agentId]/script/scriptModel";
import { placed, type OpeningKey } from "./scenarioModel";

export const NOT_WRITTEN = "Not written yet.";

const OPENING_LABEL: Record<OpeningKey, string> = {
  opening_line: "First thing it says",
  outbound_opening_line: "First thing it says when it calls",
};

/** Why an opening is heard in other words than were typed. */
function noticesSay({ ai, recording }: HeardOpening): string {
  if (ai && recording) return "Your notices are on, so it says it is an AI assistant and that the call is recorded.";
  return ai ? "Your AI notice is on, so it says it is an AI assistant." : "Your recording notice is on, so it says the call is recorded.";
}

/** How many steps the script has, by the numbers its boxes carry. */
export function stepCount(script: CallScript): number {
  const replies = placed(sectionsOf(script));
  // A script saved before steps had boxes holds them as a plain list.
  return replies.length > 0 ? Math.max(...replies.map((reply) => reply.step)) : (script.steps ?? []).length;
}

/** The steps by number and name, for a page that does not draw them. */
function stepNames(script: CallScript): { id: string; label: string; name: string }[] {
  const replies = placed(sectionsOf(script));
  if (replies.length > 0) return replies.map(({ section, label }) => ({ id: section.id, label, name: section.name.trim() || "Untitled" }));
  return (script.steps ?? []).map((step, i) => ({ id: String(i), label: String(i + 1), name: step.instruction }));
}

/** One of the three things it is made of: its figure, and the way to it, which is the whole tile. */
function Tile({
  place,
  icon: Icon,
  label,
  spoken,
  value,
  expanded,
  controls,
  onPress,
}: {
  place: Place;
  icon: LucideIcon;
  label: string;
  /** The tile read aloud, its figure and its word together. */
  spoken: string;
  value: number;
  /** It opens a list under the card rather than another place. */
  expanded?: boolean;
  controls?: string;
  onPress?: () => void;
}) {
  return (
    <LightTile className="group relative max-sm:px-3!">
      <div className="flex items-center justify-between gap-2">
        <span aria-hidden data-place={place} className="grid size-8 shrink-0 place-items-center rounded-[0.5625rem] bg-(--place-tint) text-(--place)">
          <Icon className="size-4.5" />
        </span>
        <span aria-hidden className="text-[1.75rem] leading-none font-semibold tracking-tight tabular-nums text-ink">{value}</span>
      </div>
      {onPress ? (
        <button
          type="button"
          aria-label={spoken}
          aria-expanded={expanded}
          aria-controls={expanded ? controls : undefined}
          onClick={onPress}
          className="mt-2 flex items-center gap-0.5 text-left text-body font-semibold text-ink after:absolute after:inset-0 after:rounded-[0.9375rem] focus-visible:outline-none focus-visible:after:ring-2 focus-visible:after:ring-brand"
        >
          <span className="min-w-0 truncate">{label}</span>
          <ChevronRight
            aria-hidden
            className={`size-4 shrink-0 text-ink-faint transition-transform motion-reduce:transition-none ${expanded ? "rotate-90" : expanded === undefined ? "group-hover:translate-x-0.5" : ""}`}
          />
        </button>
      ) : (
        <p className="mt-2 text-body font-semibold text-ink">
          <span aria-hidden>{label}</span>
          <span className="sr-only">{spoken}</span>
        </p>
      )}
    </LightTile>
  );
}

function Change({ label, onPress }: { label: string; onPress: () => void }) {
  return (
    <button
      type="button"
      onClick={onPress}
      aria-label={label}
      className="press -my-2 -mr-2 inline-flex size-9 shrink-0 items-center justify-center rounded-full text-ink-muted hover:bg-ink/[0.06] hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-brand touch:size-11"
    >
      <Pencil aria-hidden className="size-4" />
    </button>
  );
}

export function ScriptHead({
  agent,
  script,
  openings,
  heard,
  noticesHref,
  onOpening,
  onGoal,
  onSteps,
  onFacts,
  onAnswers,
  actions,
}: {
  /** Whose voice it is; null while that is not known, and where there is no agent. */
  agent: { id: string; name: string } | null;
  script: CallScript;
  /** The lines its calls open with, in the order they are shown. */
  openings: readonly OpeningKey[];
  /** The openings a caller hears in other words than were typed, a notice being on: those words are
   *  shown, and the pencil opens the line as it was typed. */
  heard?: readonly HeardOpening[];
  /** Where the notices are switched. */
  noticesHref: string;
  /** Each left out for a person who may not change that part. */
  onOpening?: (key: OpeningKey) => void;
  onGoal?: () => void;
  onFacts?: () => void;
  onAnswers?: () => void;
  /** Goes to the steps where they are drawn on the page. Without it the tile lists their names here. */
  onSteps?: () => void;
  /** The buttons under it: `SECONDARY_BUTTON_SM`, and a ⋯ last. */
  actions: ReactNode;
}) {
  const [listed, setListed] = useState(false);
  const listId = useId();
  const steps = stepCount(script);
  const facts = script.faqs.length;
  const answers = script.objections.length;
  // The flow has nothing to show of steps held as a plain list, so those are read here too.
  const goTo = sectionsOf(script).length > 0 || steps === 0 ? onSteps : undefined;
  const goal = script.goal.trim();
  return (
    <div className="space-y-3">
      <LightBand light="evening">
        {openings.map((key, at) => {
          const typed = (script[key] ?? "").trim();
          const spoken = typed ? heard?.find((each) => each.opening === key) : undefined;
          const line = spoken?.words ?? typed;
          const label = OPENING_LABEL[key];
          return (
            <LightTile key={key}>
              <section aria-label={label}>
                <div className="flex items-center gap-2.5">
                  {agent && at === 0 ? <AgentMark id={agent.id} name={agent.name} size="md" /> : null}
                  <p className="min-w-0 flex-1 text-meta font-semibold text-ink-muted">{label}</p>
                  {onOpening ? <Change label={`Change the ${label.charAt(0).toLowerCase()}${label.slice(1)}`} onPress={() => onOpening(key)} /> : null}
                </div>
                <p className={`mt-2.5 text-body leading-relaxed [overflow-wrap:anywhere] sm:text-[1.0625rem] ${line ? "text-ink" : "text-ink-muted"}`}>
                  {line || NOT_WRITTEN}
                </p>
                {spoken ? (
                  <p className="mt-3 flex flex-wrap items-baseline justify-between gap-x-4 gap-y-1 border-t border-line pt-2.5 text-meta text-ink-muted">
                    <span>{noticesSay(spoken)}</span>
                    <Link href={noticesHref} className={TEXT_ACTION}>
                      Notices
                    </Link>
                  </p>
                ) : null}
              </section>
            </LightTile>
          );
        })}
        <div className="grid grid-cols-3 gap-2">
          <Tile
            place="evening"
            icon={ListChecks}
            value={steps}
            label={steps === 1 ? "Step" : "Steps"}
            spoken={`${steps} ${steps === 1 ? "step" : "steps"}`}
            expanded={goTo || steps === 0 ? undefined : listed}
            controls={listId}
            onPress={goTo ?? (steps > 0 ? () => setListed((was) => !was) : undefined)}
          />
          <Tile
            place="sea"
            icon={BookOpen}
            value={facts}
            label={facts === 1 ? "Fact" : "Facts"}
            spoken={`${facts} quick ${facts === 1 ? "fact" : "facts"}`}
            onPress={onFacts}
          />
          <Tile
            place="rose"
            icon={MessageCircleQuestion}
            value={answers}
            label="If “no”"
            spoken={`${answers} ${answers === 1 ? "answer" : "answers"} if they say no or not now`}
            onPress={onAnswers}
          />
        </div>
      </LightBand>
      {listed && !goTo && steps > 0 ? (
        <ol id={listId} aria-label="Steps" className="space-y-1.5 rounded-[1.125rem] border border-line bg-surface p-4 text-body text-ink">
          {stepNames(script).map(({ id, label, name }) => (
            <li key={id} className="flex gap-3">
              <span className="w-8 shrink-0 tabular-nums text-ink-muted">{label}</span>
              <span className="min-w-0 [overflow-wrap:anywhere]">{name}</span>
            </li>
          ))}
        </ol>
      ) : null}
      <TintCard icon={Flag} place="green" title="The goal" end={onGoal ? <Change label="Change the goal" onPress={onGoal} /> : null}>
        {/* Under the name, past the mark. */}
        <p className={`pl-10.5 text-body [overflow-wrap:anywhere] ${goal ? "text-ink" : "text-ink-muted"}`}>{goal || NOT_WRITTEN}</p>
      </TintCard>
      {/* On a phone they share the width, so none falls to a line of its own. A ⋯ at the end keeps
          inside it: it stands on its own box here, not on a row's empty padding. */}
      <div className="flex flex-wrap items-stretch gap-2 max-sm:[&>button:not([aria-haspopup])]:flex-auto max-sm:[&>button:not([aria-haspopup])]:justify-center max-sm:[&>button:not([aria-haspopup])]:px-1! [&>button[aria-haspopup]]:mr-0!">
        {actions}
      </div>
    </div>
  );
}
