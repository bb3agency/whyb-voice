"use client";

/**
 * THE AGENT PAGE'S ROWS (founder, 26 Dec 2026; six tabs before that). Its jobs come first, each a
 * row that opens the job. Under them, one row for each part of the agent, in the order an owner
 * sets one up: Opening · Voice · What it knows · Actions · Transfer to a
 * person · Settings.
 *
 * The agent is the staff member with no script of its own (D-997): what a call says is written on
 * its job, a campaign or an Inbound line. Opening lists the first words of each job with the way to
 * where they are changed, so an agent's words are found on the agent without being stored twice.
 * What a call notes and how it can end belong to the job too (founder, 26 Dec 2026), and are on it.
 *
 * `rowFor` keeps every older address working: a bookmark, a link Pip, an email or the server builds
 * (`agents/readiness.py` `?section=training`, `crm/attention.py` `?section=settings#call-handling`)
 * opens the row that holds it now.
 */

import type { Agent } from "@/lib/api/agents";
import { lookup } from "@/lib/lookup";

/** The rows' names. `apps/api/copilot/screens.py` tells Pip the same list, and its test reads it here. */
export const AGENT_TABS = {
  opening: "Opening",
  voice: "Voice",
  knowledge: "What it knows",
  actions: "Actions",
  handover: "Transfer to a person",
  settings: "Settings",
} as const;

export type AgentRow = keyof typeof AGENT_TABS;

/** Who takes a call. Its row opens a page of its own, and so does an address that names the row. */
export const TRANSFER_ANCHOR = "transfer";
export const transferPath = (slug: string, agentId: string) => `/c/${slug}/agents/${agentId}/transfer`;

/** Each row's element id. The page tour points at them. */
export const ROW_ID: Readonly<Record<AgentRow, string>> = {
  opening: "agent-opening",
  voice: "agent-voice",
  knowledge: "agent-knowledge",
  actions: "agent-actions",
  handover: TRANSFER_ANCHOR,
  settings: "agent-settings",
};

/** `?section=` values the page no longer has, and the row that holds what they held. */
const LEGACY_SECTIONS: Readonly<Record<string, AgentRow>> = {
  // The tabs called What it says, and Overview before it.
  script: "opening",
  overview: "opening",
  // The Calls section was call handling (D-751); the latest calls stand beside the rows.
  calls: "settings",
  training: "knowledge",
  test: "knowledge",
  model: "settings",
  advanced: "settings",
};

/** `?section=` values for what its calls note: each job's own, all together on What is noted. */
export const NOTED_SECTIONS: readonly string[] = ["captured", "notes"];

/** In Settings: What it is (name, direction, languages), and how it handles calls. */
export const WHAT_IT_IS_ANCHOR = "what-it-is";
export const CALL_HANDLING_ANCHOR = "call-handling";

/** In What it knows: Try it, which stands below two longer parts. */
export const TRY_PANEL_ANCHOR = "try-it";

/** The row that holds a place inside it. Written out, not imported from the rows' own code, which
 *  is not in the page's first load; `agentDetail.test.tsx` holds the two together. */
const ANCHOR_ROW: Readonly<Record<string, AgentRow>> = {
  [TRANSFER_ANCHOR]: "handover",
  [CALL_HANDLING_ANCHOR]: "settings",
  [WHAT_IT_IS_ANCHOR]: "settings",
  "team-alerts": "settings",
  "how-it-thinks": "settings",
  [TRY_PANEL_ANCHOR]: "knowledge",
  "practice-callers": "knowledge",
};

/** The row an address names. The anchor decides where it names one: it is the more exact of the two. */
export function rowFor(section: string | null, anchor: string): AgentRow | null {
  const named = lookup(ANCHOR_ROW, anchor);
  if (named) return named;
  if (section === null) return null;
  return lookup(LEGACY_SECTIONS, section) ?? (Object.hasOwn(AGENT_TABS, section) ? (section as AgentRow) : null);
}

/** Where an agent's words are written: its inbound line, or the campaigns that call. */
export function scriptsHome(slug: string, direction: Agent["direction"]): string {
  return direction === "outbound" ? `/c/${slug}/campaigns` : `/c/${slug}/inbound`;
}
