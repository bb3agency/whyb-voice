/**
 * ONE SET-UP, SEVERAL AGENTS (D-1155): the words and the small rules the agent page needs.
 *
 * The server owns what is shared, what an agent keeps for itself and what may be for every
 * agent (`apps/api/actions/setups.py`). This module only puts it into words, and pairs the two
 * calendar set-ups that are one booking job.
 */

import type { ActionSetup, ActionTool, AgentRef } from "@/lib/api/actions";

import type { CallHandlingScope } from "@/lib/api/callHandling";

import { bookingParts } from "./jobs";

/** "Varsha", "Varsha and Kiran", "Varsha, Kiran and 3 more". */
export function namesOf(agents: readonly (AgentRef | string)[]): string {
  const names = agents.map((a) => (typeof a === "string" ? a : a.name));
  if (names.length <= 1) return names[0] ?? "";
  if (names.length <= 3) return `${names.slice(0, -1).join(", ")} and ${names[names.length - 1]}`;
  return `${names[0]}, ${names[1]} and ${names.length - 2} more`;
}

/** The agents that share any of these actions (booking is two), each once. */
export function sharedWith(tools: readonly ActionTool[]): AgentRef[] {
  const seen = new Map<string, AgentRef>();
  for (const tool of tools) for (const agent of tool.shared_with) seen.set(agent.id, agent);
  return [...seen.values()];
}

/** Does another agent, or every new one, follow the same set-up? Then a save must ask for whom. */
export function isShared(tools: readonly ActionTool[]): boolean {
  return tools.some((t) => t.every_agent || t.shared_with.length > 0);
}

/** "Only this agent" when it keeps a setting of its own, "Same for all" when it shares, else nothing. */
export function shareLabel(tools: readonly ActionTool[]): "Only this agent" | "Same for all" | null {
  if (!isShared(tools)) return null;
  return tools.some((t) => t.own_settings.length > 0) ? "Only this agent" : "Same for all";
}

/** What "Just this agent" and "All my agents" each do, under their radio buttons. */
export function scopeHints(others: readonly AgentRef[], tools: readonly ActionTool[]): { agent: string; all: string } {
  const one = others.length === 1;
  return {
    agent: others.length > 0 ? `${namesOf(others)} ${one ? "keeps" : "keep"} it as it is.` : "New agents still start with the shared one.",
    all: [
      others.length > 0 ? `${namesOf(others)} ${one ? "changes" : "change"} too.` : null,
      tools.some((t) => t.every_agent) ? "New agents start with it." : null,
      "An agent with its own settings keeps those.",
    ]
      .filter(Boolean)
      .join(" "),
  };
}

/** The save button says how many agents it changes. */
export function scopeSaveLabel(scope: CallHandlingScope, others: readonly AgentRef[], agentName: string): string {
  if (scope === "agent") return `Save for ${agentName}`;
  return others.length > 0 ? `Save for ${others.length + 1} agents` : "Save for all agents";
}

/** Something already set up for the business, as one row: booking's two halves are one. */
export interface ReadyJob {
  key: string;
  setups: ActionSetup[];
  usedBy: AgentRef[];
}

/** What makes two calendar set-ups the same booking job: the same calendar, length and hours. */
function bookingKey(setup: ActionSetup): string {
  const c = setup.config;
  return JSON.stringify([setup.credential_id, c.calendar_id, c.duration_min, c.hours, c.opens, c.closes, c.open_days]);
}

/**
 * The set-ups this agent could switch on, as jobs. A booking job needs both halves, so half a
 * job is not offered; nor is a second booking or a second caller look-up beside the agent's
 * own, which the server refuses (`action_already_on_agent`).
 */
export function readyJobs(ready: readonly ActionSetup[], tools: readonly ActionTool[]): ReadyJob[] {
  const { check, book } = bookingParts(tools);
  const jobs: ReadyJob[] = [];
  const halves = new Map<string, ActionSetup[]>();
  for (const setup of ready) {
    if (setup.kind === "calendar") {
      if (!check && !book) halves.set(bookingKey(setup), [...(halves.get(bookingKey(setup)) ?? []), setup]);
    } else if (!(setup.kind === "caller_lookup" && tools.some((t) => t.kind === "caller_lookup"))) {
      jobs.push({ key: setup.id, setups: [setup], usedBy: setup.used_by });
    }
  }
  for (const group of halves.values()) {
    const first = group.find((s) => s.config.operation === "check");
    const second = group.find((s) => s.config.operation === "book");
    if (first && second) jobs.push({ key: second.id, setups: [first, second], usedBy: second.used_by });
  }
  return jobs;
}

/** What a save told us about the other agents, or null when there is nothing to say. */
export function savedNote(saved: { kept: string[]; switched_off: string[] }[]): string | null {
  const kept = [...new Set(saved.flatMap((s) => s.kept))];
  const off = [...new Set(saved.flatMap((s) => s.switched_off))];
  const parts = [
    kept.length ? `${namesOf(kept)} kept the old settings, because the new ones would not work there.` : null,
    off.length ? `It is now off for ${namesOf(off)}. Switch it on from each agent's own page.` : null,
  ].filter(Boolean);
  return parts.length ? parts.join(" ") : null;
}
