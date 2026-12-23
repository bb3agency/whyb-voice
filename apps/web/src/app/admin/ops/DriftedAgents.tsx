"use client";

import Link from "next/link";

import { StatusPill } from "@/components/admin/kit";
import { TEXT_ACTION } from "@/components/console/section";
import { ProblemNotice, Skeleton, formatIST } from "@/components/ui";
import { useDriftedAgents, type DriftedAgent } from "@/lib/api/admin";

/**
 * Which agents the count is about, the longest wrong first, each leading to the page that says what
 * differs. Read only while something differs, so a healthy platform asks nothing more.
 */
export function DriftedAgents() {
  const agents = useDriftedAgents();
  if (!agents.data) {
    return agents.error ? (
      <ProblemNotice
        what="The list of agents did not load."
        error={agents.error}
        onRetry={() => void agents.refetch()}
      />
    ) : (
      <Skeleton rows={2} label="Loading the agents" />
    );
  }
  return (
    <ul aria-label="Agents running something else" className="divide-y divide-line">
      {agents.data.map((agent) => (
        <li
          key={`${agent.agent_id}:${agent.holder}:${agent.holder_name}`}
          className="flex min-w-0 flex-col items-start gap-1 py-2.5"
        >
          <div className="min-w-0">
            <p className="flex flex-wrap items-center gap-x-2 gap-y-1 text-body text-ink">
              <span className="font-semibold [overflow-wrap:anywhere]">{agent.agent_name}</span>
              <span className="text-ink-muted [overflow-wrap:anywhere]">{agent.tenant_name}</span>
              {agent.truthful_answer_missing ? <StatusPill tone="stop">Calls out stopped</StatusPill> : null}
            </p>
            <p className="text-meta text-ink-muted [overflow-wrap:anywhere]">
              {where(agent)}
              {agent.since ? `, since ${formatIST(agent.since)}` : ""}
            </p>
          </div>
          <Link
            href={`/admin/tenants/${agent.tenant_id}/agents/${agent.agent_id}/prompt?section=told`}
            className={TEXT_ACTION}
            aria-label={`See what differs on ${agent.agent_name}, ${agent.tenant_name}`}
          >
            See what differs
          </Link>
        </li>
      ))}
    </ul>
  );
}

function where(agent: DriftedAgent): string {
  if (agent.holder === "line") return `Inbound line ${agent.holder_name ?? "(deleted)"}`;
  if (agent.holder === "campaign") return `Campaign ${agent.holder_name ?? "(deleted)"}`;
  return "A copy of the agent";
}
