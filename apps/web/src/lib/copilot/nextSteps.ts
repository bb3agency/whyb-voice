/**
 * WHAT TO ASK NEXT, under an answer that is in (D-1318): the two or three questions and screens
 * the panel offers once Pip has finished.
 *
 * The server chooses them, by the lookup that made the answer or from the help article it used,
 * and leaves out what this person may not do (`apps/api/copilot/next_steps.py`). Here they are
 * put in order and what no longer makes sense is dropped: a question already asked in this
 * conversation, and the screen the person is looking at. An answer that looked nothing up was
 * about the screen, so it is followed by the screen's own questions, or by nothing on a screen
 * that has none of its own.
 */

import type { BusinessCapabilities } from "@/lib/businessCapabilities";

import { screenQuestions } from "./suggestions";
import type { CopilotCheckFix, CopilotStep } from "./types";

export type NextStep =
  | { kind: "ask"; label: string }
  | { kind: "open"; label: string; route: string; screen: string; where: string };

/** More than this is a menu, and on a phone it pushes the answer out of view. */
export const NEXT_STEPS_SHOWN = 3;
/** After an answer about the screen itself, which has the screen's questions and no screen to open. */
const SCREEN_QUESTIONS_SHOWN = 2;

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim();

function read(step: CopilotCheckFix): NextStep | null {
  if (step.ask) return { kind: "ask", label: step.ask };
  if (step.route && step.screen && step.where)
    return { kind: "open", label: step.label, route: step.route, screen: step.screen, where: step.where };
  return null;
}

/** The part of an address that names the screen: `/c/acme/campaigns/42` and `/c/{slug}/campaigns` agree. */
const place = (route: string) => route.split("/").filter(Boolean).slice(2).join("/");

function isOn(route: string, target: string): boolean {
  const [here, there] = [place(route), place(target)];
  return there === "" ? here === "" : here === there || here.startsWith(`${there}/`);
}

export function nextSteps({
  steps,
  asked,
  route,
  business,
}: {
  steps: readonly CopilotStep[];
  /** What the person has asked in this conversation. */
  asked: readonly string[];
  route: string;
  business?: BusinessCapabilities;
}): NextStep[] {
  const said = new Set(asked.map(plain));
  const done = steps.filter((step) => step.status === "done");
  // The last lookup is the one the answer ends on.
  const offered = done
    .slice()
    .reverse()
    .flatMap((step) => step.next ?? [])
    .map(read)
    .filter((step): step is NextStep => step !== null);
  const from: NextStep[] =
    steps.length > 0
      ? offered
      : screenQuestions(route, business)
          .slice(0, SCREEN_QUESTIONS_SHOWN)
          .map((label) => ({ kind: "ask", label }));
  const kept: NextStep[] = [];
  let opens = 0;
  for (const step of from) {
    if (step.kind === "ask" ? said.has(plain(step.label)) : opens > 0 || isOn(route, step.route)) continue;
    if (kept.some((one) => plain(one.label) === plain(step.label))) continue;
    if (step.kind === "open") opens += 1;
    kept.push(step);
    if (kept.length === NEXT_STEPS_SHOWN) break;
  }
  // Questions first, then the one screen: the row reads the same way every time.
  return [...kept.filter((step) => step.kind === "ask"), ...kept.filter((step) => step.kind === "open")];
}
