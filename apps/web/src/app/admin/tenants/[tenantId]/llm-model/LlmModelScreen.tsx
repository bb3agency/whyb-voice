"use client";

import Link from "next/link";

import { Panel } from "@/components/console/panel";
import { Section } from "@/components/console/section";
import { ProblemNotice, SECONDARY_BUTTON, Skeleton } from "@/components/ui";
import { useTenant, useTenantAgents } from "@/lib/api/admin";
import { useAdminLlmDefaults } from "@/lib/api/llmDefaults";

import { RowParts } from "../clientRows";

/** Which language model this client's agents run. Nothing here is chosen: one model answers for
 *  every agent, set on the call loop (D-1411). */
export function LlmModelScreen({ tenantId }: { tenantId: string }) {
  const tenant = useTenant(tenantId).data;
  const models = useAdminLlmDefaults(tenantId);
  // The model's read names no agent.
  const agents = useTenantAgents(tenant?.slug ?? "");

  // The layout resolves the tenant before this page mounts; a render without it (a test
  // that mounts the page alone) paints nothing rather than a guess.
  if (!tenant) return null;

  return (
    <RowParts>
      <Panel className="space-y-3">
        <p className="max-w-prose text-body text-ink">One model for every agent, set on the call loop. No extra charge.</p>
        <Link className={SECONDARY_BUTTON} href="/admin/ops/call-loop?step=language_model">
          Open Call loop
        </Link>
      </Panel>
      {models.isLoading ? (
        <Panel>
          <Skeleton rows={5} />
        </Panel>
      ) : !models.data ? (
        <Panel>
          <ProblemNotice
            what="What each agent runs did not load."
            error={models.error ?? new Error("No answer came back.")}
            onRetry={() => models.refetch()}
          />
        </Panel>
      ) : (
        agents.data &&
        agents.data.length > 0 && (
          <Section headingLevel={3} title="What each agent runs">
            <dl className="grid grid-cols-1 gap-x-10 gap-y-2 text-body sm:grid-cols-2">
              {agents.data.map((agent) => (
                <div key={agent.id} className="flex flex-wrap justify-between gap-x-4">
                  <dt className="min-w-0 text-ink [overflow-wrap:anywhere]">{agent.name}</dt>
                  <dd className="text-ink-muted [overflow-wrap:anywhere]">
                    {models.data.agents.find((each) => each.agent_id === agent.id)?.llm_model_effective ?? "model not reported"}
                  </dd>
                </div>
              ))}
            </dl>
          </Section>
        )
      )}
    </RowParts>
  );
}
