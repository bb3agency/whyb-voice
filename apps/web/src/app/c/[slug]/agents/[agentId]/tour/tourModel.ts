/**
 * THE AGENT PAGE TOUR'S CONTENT, TARGETS AND GEOMETRY (D-855): kept apart from the React
 * component so each piece can be tested without a layout engine.
 *
 * Five steps at most. Tours longer than five finish under half the time and user-started
 * ones finish far more often than ones that start themselves (Chameleon's benchmarks,
 * VENDOR-PUBLISHED, docs/evidence/onboarding-vs-competitor-a-2026-10-23.md §4 item 4), so the
 * tour only ever opens because the owner asked for it.
 */

import { ASSISTANT_NAME } from "@/lib/copilot/assistantName";

import { AGENT_TABS, ROW_ID, type AgentRow } from "../sections/agentSections";

/**
 * `?tour=1` on the agent page opens the tour once; the parameter is then removed so a reload
 * does not reopen it. It is for what the owner presses ("Show me around" in the ⋯ menu, a link),
 * never for opening it unasked.
 */
export const TOUR_PARAM = "tour";

/** On a bar of tabs at the screen's foot: a sheet over it would cover what it points at. */
export const BOTTOM_TABS_ATTR = "data-bottom-tabs";

/** The "Try it" link in the agent header carries this, so the tour can point at it. */
export const TRY_IT_ANCHOR = "try-it";

/** One step of any owner-started tour: the agent page's here, the account's (W12.4). */
export type AnyTourStep = {
  id: string;
  title: string;
  body: string;
  target: (doc: Document) => HTMLElement | null;
  /** One more sentence for where the target is on this screen, or null. */
  note?: (doc: Document) => string | null;
};

export type TourStep = AnyTourStep & {
  id: "opening" | "pip" | "knowledge" | "voice" | "try";
  title: string;
  body: string;
  /** The element the step points at, or null when it is not on screen. */
  target: (doc: Document) => HTMLElement | null;
};

/** The line of a row of the agent page, not the row: open, the row is taller than the screen. */
function agentRow(row: AgentRow) {
  return (doc: Document) => doc.getElementById(ROW_ID[row])?.querySelector<HTMLElement>(":scope > :first-child") ?? null;
}

/**
 * Pip's launcher is in the console header (`CopilotDock`), on every screen of the client
 * realm; its accessible name is its stable handle. The tour points at it rather than at
 * anything inside a row because the tour never opens one.
 */
function pipLauncher(doc: Document) {
  return doc.querySelector<HTMLElement>(`button[aria-label="Ask ${ASSISTANT_NAME}"]`);
}

/**
 * Its words first, because that is what an owner came to check; Try it last, because it is
 * the next thing to do once the tour ends.
 */
export const TOUR_STEPS: readonly TourStep[] = [
  {
    id: "opening",
    title: AGENT_TABS.opening,
    body: "Its first words on each job, and where to change them.",
    target: agentRow("opening"),
  },
  {
    id: "pip",
    title: `Ask ${ASSISTANT_NAME} to change it`,
    body: "Say what to change. You check it before callers hear it.",
    target: pipLauncher,
  },
  {
    id: "knowledge",
    title: AGENT_TABS.knowledge,
    body: "Facts and answers callers need.",
    target: agentRow("knowledge"),
  },
  {
    id: "voice",
    title: AGENT_TABS.voice,
    body: "Play the voices. Each shows its price a minute.",
    target: agentRow("voice"),
  },
  {
    id: "try",
    title: "Try it before callers do",
    body: "Chat with it, or hear it on a real call.",
    target: (doc) => doc.querySelector<HTMLElement>(`[data-tour="${TRY_IT_ANCHOR}"]`),
  },
];

/** Below this width the card is a sheet on the bottom edge, where the thumb is (`sm`). */
export const SHEET_BELOW_PX = 640;
const GUTTER = 16;
const GAP = 12;

export type Box = { top: number; left: number; width: number; height: number };

export type Placement =
  | { mode: "sheet" }
  | { mode: "float"; top: number; left: number; origin: string };

/**
 * Where the card goes. On a phone it is always the sheet. On a wider screen it sits under
 * the target, or over it when there is no room below, clamped inside the viewport, and
 * scales in from the side that faces the target. With no target it is centred. `pageLeft` is
 * where the page begins for a target on it, so the card never opens over the side menu.
 */
export function placeCard(
  target: Box | null,
  card: { width: number; height: number },
  viewport: { width: number; height: number },
  pageLeft = 0,
): Placement {
  if (viewport.width < SHEET_BELOW_PX) return { mode: "sheet" };
  const maxLeft = Math.max(GUTTER, viewport.width - card.width - GUTTER);
  if (target === null) {
    return {
      mode: "float",
      top: Math.max(GUTTER, (viewport.height - card.height) / 2),
      left: Math.min(maxLeft, Math.max(GUTTER, (viewport.width - card.width) / 2)),
      origin: "center",
    };
  }
  const centre = target.left + target.width / 2;
  const left = Math.min(maxLeft, Math.max(pageLeft + GUTTER, centre - card.width / 2));
  const below = target.top + target.height + GAP;
  const above = target.top - GAP - card.height;
  const fitsBelow = below + card.height <= viewport.height - GUTTER;
  const top = fitsBelow || above < GUTTER ? Math.min(below, viewport.height - card.height - GUTTER) : above;
  const originX = Math.min(card.width, Math.max(0, centre - left));
  return { mode: "float", top: Math.max(GUTTER, top), left, origin: `${originX}px ${top >= target.top ? "0" : "100%"}` };
}
