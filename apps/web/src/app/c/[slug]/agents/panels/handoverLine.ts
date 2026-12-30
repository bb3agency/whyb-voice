"use client";

import { useHandoff, type Agent } from "@/lib/api/agents";
import { useClientSession } from "@/lib/api/session";

import { NOT_LOADED } from "../../campaigns/FoldSection";

/** What the folded row says of the saved list, and what in it needs the owner. */
export function useHandoverLine(agent: Agent): { value?: string; chip?: string; done: boolean } {
  const session = useClientSession();
  const handoff = useHandoff(session, agent.id);
  if (!handoff.data) return { value: handoff.error ? NOT_LOADED() : undefined, done: false };
  const { enabled, members, urgent, unavailable_reason: why } = handoff.data;
  if (why === "platform_cannot_transfer") return { value: "Not available now", done: false };
  const urgentOn = urgent.available && urgent.enabled;
  const choose = urgent.suggested ? "Choose who we ring" : undefined;
  if (!enabled && !urgentOn) return { value: "Off, they get a call-back", chip: choose, done: false };
  const called = members.filter((member) => member.active && enabled && member.takes_calls);
  const rung = members.filter((member) => member.active && urgentOn && member.takes_urgent);
  const names = members.filter((member) => called.includes(member) || rung.includes(member)).map((member) => member.label);
  const chip =
    (enabled && called.length === 0) || (urgentOn && rung.length === 0)
      ? "Nobody chosen"
      : enabled && why === "hours_unknown"
        ? "Check the hours"
        : choose;
  const value = names.length > 0 ? names.join(", ") : "On";
  return { value: enabled ? value : `Urgent calls: ${value}`, chip, done: chip === undefined };
}
