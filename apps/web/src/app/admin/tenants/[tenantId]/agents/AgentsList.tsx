"use client";

import { EmptySketch } from "@/components/console/emptySketch";
import Link from "next/link";
import { ChevronRight } from "lucide-react";

import { EmptyState } from "@/components/console/emptyState";
import { AgentMark } from "@/components/console/agentMark";
import { Panel } from "@/components/console/panel";
import { ProblemNotice, SECONDARY_BUTTON, Skeleton } from "@/components/ui";
import { useTenant, useTenantAgents } from "@/lib/api/admin";
import { viewAsHref } from "@/lib/api/session";
import { languageName } from "@/lib/callReview";
import { lookup } from "@/lib/lookup";

import { StatusPill, sentenceCase } from "@/components/admin/kit";
import { AGENT_STATUS_TONE } from "../statePill";

const DIRECTION: Record<string, string> = {
  inbound: "Answers",
  outbound: "Calls",
  both: "Answers and calls",
};

/**
 * One client's agents, each a link to its own page (script, voice, call length, script test).
 *
 * Primary job: *find the agent to work on.* A row is one link (UX §4, one target per row);
 * there is no create action because agents are built from the client's intake, not here. The numbers
 * each one answers are in the list under this one, and the model each runs in the AI model row.
 *
 * A failed read and an empty roster are different answers: "this client has no agents" is
 * the more alarming of the two to be wrong about, so it is said only when the server said it.
 */
export function AgentsList({ tenantId }: { tenantId: string }) {
  const slug = useTenant(tenantId).data?.slug ?? "";
  const agents = useTenantAgents(slug);
  return (
    <>
      {agents.error ? (
        <Panel>
          <ProblemNotice what="The agents did not load." error={agents.error} onRetry={() => agents.refetch()} />
        </Panel>
      ) : agents.isLoading || !agents.data ? (
        <Panel>
          <Skeleton rows={3} />
        </Panel>
      ) : agents.data.length === 0 ? (
        <Panel>
        <EmptyState
          message="No agents yet. Nothing answers or dials for this client until one is built."
          illustration={
            <EmptySketch kind="actions" />
          }
          action={
            <Link href={viewAsHref(slug, "/agents")} className={SECONDARY_BUTTON}>
              Build one as the client
            </Link>
          }
        />
        </Panel>
      ) : (
        <Panel className="p-0!">
          <ul aria-label="Agents" className="divide-y divide-line">
            {agents.data.map((agent) => (
              <li key={agent.id}>
                <Link
                  href={`/admin/tenants/${tenantId}/agents/${agent.id}/prompt`}
                  className="flex min-h-14 flex-wrap items-center gap-x-3 gap-y-0.5 px-(--panel-x) py-2.5 transition-colors duration-(--duration-fast) hover:bg-ink/[0.03] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-brand sm:flex-nowrap"
                >
                  <AgentMark id={agent.id} name={agent.name} size="md" />
                  <span className="min-w-0 text-body font-semibold text-ink [overflow-wrap:anywhere] max-sm:flex-1 sm:w-36 sm:shrink-0">
                    {agent.name}
                  </span>
                  <span className="shrink-0 sm:w-20">
                    <StatusPill tone={lookup(AGENT_STATUS_TONE, agent.status) ?? "neutral"}>
                      {sentenceCase(agent.status)}
                    </StatusPill>
                  </span>
                  <span className="min-w-0 text-body text-ink-muted max-sm:order-last max-sm:w-full max-sm:pl-9.5 max-sm:text-meta sm:flex-1">
                    {lookup(DIRECTION, agent.direction) ?? agent.direction}, {languageName(agent.language_primary) ?? "no language set"}
                  </span>
                  <ChevronRight aria-hidden className="size-4 shrink-0 text-ink-faint" />
                </Link>
              </li>
            ))}
          </ul>
        </Panel>
      )}
    </>
  );
}
