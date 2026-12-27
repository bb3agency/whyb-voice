"use client";

import { useId, useState } from "react";

import { Section, TEXT_ACTION_SM } from "@/components/console/section";
import { StatusPill } from "@/components/console/statusPill";
import { AskAssistant } from "@/components/copilot/AskAssistant";
import { MistakeAction } from "@/components/improvement/MistakeAction";
import { callMistakeFix, fixInScriptPrompt, type CallMistake } from "@/lib/api/callMistakes";
import type { components } from "@/lib/api/schema";
import { useClientRealm } from "@/lib/api/session";
import { useLook } from "@/lib/look";
import { say, sayGiven } from "@/lib/words/say";

type FixScript = components["schemas"]["CallFixScriptOut"];

/**
 * "What went wrong on this call" (D-949, D-1091): the few mistakes most worth the owner's
 * attention (the server's order and count: one a line of the call's script still causes
 * first, with "Fix in script", then the most serious and most frequent), the rest behind
 * "Show all". Every row says who has it now (D-1156). A row whose transcript line is on screen
 * jumps to it. Hidden when empty (the screen decides).
 */
export function CallMistakesCard({
  mistakes,
  shown,
  script,
  turnsOnScreen,
}: {
  mistakes: readonly CallMistake[];
  /** How many rows show before "Show all" (`CallDetailOut.mistakes_shown`). */
  shown: number;
  /** Where an `in_script` mistake is fixed (`CallDetailOut.mistakes_script`). */
  script: FixScript | null;
  /** The transcript turns being shown, by `idx`: a row can only jump to one of these. */
  turnsOnScreen: ReadonlySet<number>;
}) {
  const [all, setAll] = useState(false);
  const listId = useId();
  const look = useLook();
  const { session } = useClientRealm();
  const visible = all ? mistakes : mistakes.slice(0, Math.max(1, shown));
  const more = mistakes.length > visible.length || all;

  return (
    <Section title={say("What went wrong on this call")} panel={Boolean(look)}>
      <ul id={listId} className={`${look ? "" : "mt-1"} divide-y divide-line`} aria-label={say("What went wrong on this call")}>
        {visible.map((mistake) => {
          const fix = callMistakeFix(mistake.fix);
          return (
            <li
              key={`${mistake.kind}-${mistake.turn_idx}`}
              className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1.5 py-2.5 first:pt-0 last:pb-0"
            >
              <p className="min-w-0 flex-1 basis-48 text-body text-ink [overflow-wrap:anywhere]">
                {sayGiven(mistake.label)}
              </p>
              <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                {turnsOnScreen.has(mistake.turn_idx) ? (
                  <button
                    type="button"
                    className={`${TEXT_ACTION_SM} -mx-2`}
                    aria-label={say("Show where it happened: {label}", { label: sayGiven(mistake.label) })}
                    onClick={() => jumpToTurn(mistake.turn_idx)}
                  >
                    {say("Show where")}
                  </button>
                ) : null}
                {mistake.fix === "in_script" && script ? (
                  <AskAssistant
                    label={say("Fix in script")}
                    prompt={fixInScriptPrompt(script, mistake.label)}
                  />
                ) : (
                  <>
                    <StatusPill tone={fix.tone}>{fix.words}</StatusPill>
                    <MistakeAction need={mistake.fix} label={mistake.label} slug={session.orgSlug} />
                  </>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      <div className={`mt-2 flex flex-wrap items-center justify-end gap-x-3 gap-y-1 ${look && !more ? "hidden" : ""}`}>
        {more ? (
          <button
            type="button"
            className={`${TEXT_ACTION_SM} -mx-2`}
            aria-expanded={all}
            aria-controls={listId}
            onClick={() => setAll((current) => !current)}
          >
            {all ? say("Show fewer") : say("Show all {n}", { n: mistakes.length })}
          </button>
        ) : null}
      </div>
    </Section>
  );
}

const FOUND_MS = 2_000;

/**
 * Brings the transcript line into view and moves focus to it, so a keyboard or screen
 * reader user lands where a sighted one looks. `data-turn` is `TranscriptCard`'s own
 * anchor (its follow-along uses it); a line that is not rendered is left alone.
 */
export function jumpToTurn(idx: number) {
  const line = document.querySelector<HTMLElement>(`[data-turn="${idx}"]`);
  if (!line) return;
  const reduce =
    window.matchMedia?.("(prefers-reduced-motion: reduce)").matches ?? false;
  line.scrollIntoView?.({
    block: "center",
    behavior: reduce ? "auto" : "smooth",
  });
  line.focus({ preventScroll: true });
  // A press leaves no focus ring, so the line is marked for a moment for whoever looks.
  line.dataset.found = "";
  window.setTimeout(() => delete line.dataset.found, FOUND_MS);
}
