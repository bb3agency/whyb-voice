"use client";

import { STATE_DOT, StatusPill } from "@/components/console/statusPill";
import type { InboundLine } from "@/lib/api/inboundLines";
import { usePhoneServiceDown } from "@/lib/api/phoneService";
import { useClientRealm } from "@/lib/api/session";

/**
 * A line's state in one word. Live: its script answers its numbers. Not live yet: a script
 * is saved but the platform step did not finish, so Put it live is the next move. Draft:
 * no script saved yet.
 */
export function lineState(line: Pick<InboundLine, "live" | "script">): "live" | "not_live" | "draft" {
  if (line.live) return "live";
  return line.script ? "not_live" : "draft";
}

export function LineStatusPill({ line }: { line: Pick<InboundLine, "live" | "script" | "awaits_put_live"> }) {
  const { session } = useClientRealm();
  const phoneDown = usePhoneServiceDown(session);
  const state = lineState(line);
  // The strip above says calls are paused, so a line taking none is not a green "Live".
  if (state === "live" && phoneDown) return <StatusPill tone="warn">Paused</StatusPill>;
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
