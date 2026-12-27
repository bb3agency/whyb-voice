"use client";

import { useHandoff, type Agent } from "@/lib/api/agents";
import { useClientSession } from "@/lib/api/session";

import { NOT_LOADED } from "../../campaigns/FoldSection";

/** What the folded row says of the saved list, and what in it needs the owner. */
export function useHandoverLine(agent: Agent): { value?: string; chip?: string; done: boolean } {
  const session = useClientSession();
  const handoff = useHandoff(session, agent.id);
  if (!handoff.data) return { value: handoff.error ? NOT_LOADED() : undefined, done: false };
  const { enabled, members, unavailable_reason: why } = handoff.data;
  if (why === "platform_cannot_transfer") return { value: "Not available now", done: false };
  if (!enabled) return { value: "Off, they get a call-back", done: false };
  const chosen = members.filter((member) => member.active).map((member) => member.label);
  const chip = chosen.length === 0 ? "Nobody chosen" : why === "hours_unknown" ? "Check the hours" : undefined;
  return { value: chosen.length > 0 ? chosen.join(", ") : "On", chip, done: chip === undefined };
}
