/**
 * "Show me around" for the whole account (W12.4): four steps, started by the owner from the
 * Help menu, under the agent tour's rules (`agents/[agentId]/tour/tourModel.ts`): never
 * opens by itself, under five steps, never moves to another screen.
 *
 * Each step points at a navigation entry marked `data-tour-account="<id>"`. The sidebar and
 * the phone bar both carry the marks, and the first one on the screen answers; an entry that is
 * inside the closed menu is stood in for by the button that opens it, and the step says so.
 */

import type { AnyTourStep } from "@/app/c/[slug]/agents/[agentId]/tour/tourModel";

export type AccountTourId = "dashboard" | "agents" | "leads" | "credits";

export const ACCOUNT_TOUR_ATTR = "data-tour-account";

/** The mark on whatever opens the menu: the phone bar's More, the top bar's menu button, a free
 *  trial's Show everything. */
export const ACCOUNT_TOUR_MENU = "menu";

/** `?tour=account` on the Dashboard opens the tour once (`AccountTour`). */
export const ACCOUNT_TOUR_VALUE = "account";

export function accountTourHref(slug: string): string {
  return `/c/${slug}?tour=${ACCOUNT_TOUR_VALUE}`;
}

/** The navigation path (under `/c/<slug>`) each step's entry opens. */
export const ACCOUNT_TOUR_PATHS: Readonly<Record<AccountTourId, string>> = {
  dashboard: "",
  agents: "/agents",
  leads: "/leads",
  credits: "/billing",
};

/** The step a navigation entry stands for, by its path under `/c/<slug>`, if any. */
export function accountTourIdOf(path: string): AccountTourId | undefined {
  return (Object.keys(ACCOUNT_TOUR_PATHS) as AccountTourId[]).find((id) => ACCOUNT_TOUR_PATHS[id] === path);
}

function marked(doc: Document, id: AccountTourId | typeof ACCOUNT_TOUR_MENU): HTMLElement | null {
  const marks = Array.from(doc.querySelectorAll<HTMLElement>(`[${ACCOUNT_TOUR_ATTR}="${id}"]`));
  return (
    marks.find((mark) => {
      // A folded part of the menu keeps its entries' places though none of them is drawn.
      if (mark.closest("[inert]")) return false;
      const box = mark.getBoundingClientRect();
      // The closed menu is laid out off the screen's left edge.
      return box.width > 0 && box.height > 0 && box.right > 0;
    }) ?? null
  );
}

function stop(id: AccountTourId, title: string, body: string): AnyTourStep {
  return {
    id,
    title,
    body,
    target: (doc) => marked(doc, id) ?? marked(doc, ACCOUNT_TOUR_MENU),
    note: (doc) => (marked(doc, id) === null && marked(doc, ACCOUNT_TOUR_MENU) !== null ? "It is in this menu." : null),
  };
}

export const ACCOUNT_TOUR_STEPS: readonly AnyTourStep[] = [
  stop("dashboard", "How today went", "Calls, new leads and credit, at a glance."),
  stop("agents", "Who works for you", "Each agent's words, voice and calls."),
  stop("leads", "Who to call back", "Everyone your agents spoke to, newest first."),
  stop("credits", "Credits", "What is left, and where to add more."),
];
