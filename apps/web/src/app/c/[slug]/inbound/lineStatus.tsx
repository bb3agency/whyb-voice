"use client";

import { STATE_DOT, StatusPill } from "@/components/console/statusPill";
import { useAgents, type Agent } from "@/lib/api/agents";
import type { InboundLine } from "@/lib/api/inboundLines";
import { usePhoneServiceDown } from "@/lib/api/phoneService";
import { useClientRealm } from "@/lib/api/session";

/**
 * A line's state in one word. Live: its script answers its numbers. Not answering: it is live and
 * its agent is not. Not live yet: a script is saved but the platform step did not finish, so Put
 * it live is the next move. Draft: no script saved yet.
 */
export function lineState(line: Pick<InboundLine, "live" | "script">): "live" | "not_live" | "draft" {
  if (line.live) return "live";
  return line.script ? "not_live" : "draft";
}

/** The agent of a live line that is switched off, or was never on: the line's numbers ring nobody
 * until it is (`agents/service.route_line_numbers`). Undefined while it answers, or is not known. */
export function useVoiceOff(line: Pick<InboundLine, "live" | "agent_id"> | undefined): Agent | undefined {
  const { session } = useClientRealm();
  const agents = useAgents(session).data;
  if (!line?.live) return undefined;
  return agents?.find((one) => one.id === line.agent_id && one.status !== "live");
}

export function LineStatusPill({ line }: { line: Pick<InboundLine, "live" | "script" | "awaits_put_live" | "agent_id"> }) {
  const { session } = useClientRealm();
  const phoneDown = usePhoneServiceDown(session);
  const agent = useAgents(session).data?.find((one) => one.id === line.agent_id);
  const state = lineState(line);
  // The strip above says calls are paused, so a line taking none is not a green "Live".
  if (state === "live" && phoneDown) return <StatusPill tone="warn">Paused</StatusPill>;
  // Its agent is off or was never switched on, so its numbers ring nobody
  // (`agents/service.route_line_numbers`); the Numbers row names the agent and opens it.
  if (state === "live" && agent && agent.status !== "live") return <StatusPill tone="warn">Not answering</StatusPill>;
  // Callers still hear what it said before: the header's Put it live is the way on.
  if (state === "live" && line.awaits_put_live) return <StatusPill tone="warn">Last change not live</StatusPill>;
  if (state === "live") return <StatusPill tone="ok">Live</StatusPill>;
  if (state === "not_live") return <StatusPill tone="warn">Not live yet</StatusPill>;
  return (
    <StatusPill tone="neutral" dot={STATE_DOT.draft}>
      Draft
    </StatusPill>
  );
}
