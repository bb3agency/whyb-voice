"use client";

import { AgentMark } from "@/components/console/agentMark";

import { useClientNames } from "../useClientNames";

/** An agent and whose it is, by the client's name where this operator may read it. */
export function AgentCell({ id, name, client }: { id: string; name: string | null; client: string }) {
  const nameOf = useClientNames();
  const shown = name || "An agent";
  return (
    <span className="flex min-w-0 items-start gap-2">
      <AgentMark id={id} name={shown} className="mt-0.5" />
      <span className="min-w-0 break-words sm:min-w-24">
        <span className="font-semibold text-ink">{shown}</span>
        <span className="block text-meta text-ink-muted">{nameOf(client) ?? client}</span>
      </span>
    </span>
  );
}
