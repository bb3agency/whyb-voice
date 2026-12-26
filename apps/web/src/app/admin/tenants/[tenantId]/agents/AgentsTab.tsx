"use client";

import { Archive, BrainCircuit, ListChecks } from "lucide-react";

import { PanelBoundary } from "@/app/admin/PanelBoundary";
import { AgentRoster } from "@/components/console/agentMark";
import { useTenant, useTenantAgents } from "@/lib/api/admin";
import { useAdminLeadFields } from "@/lib/api/leadFields";
import { useAdminLlmDefaults } from "@/lib/api/llmDefaults";

import { ClientRow, ClientRows, ClientTab } from "../clientRows";
import { LeadDetailsScreen, notedWhere } from "../lead-details/LeadDetailsScreen";
import { LlmModelScreen } from "../llm-model/LlmModelScreen";
import { CallLinesRow } from "../numbers/CallLinesPanel";
import { ForwardingRow } from "../numbers/ForwardingCard";
import { NumbersList } from "../numbers/NumbersList";
import { ROW } from "../tenantSections";
import { AgentsList } from "./AgentsList";
import { EngineRetirementPanel } from "./EngineRetirementPanel";

const HEADING = "mb-2 px-0.5 text-body font-semibold text-ink-muted";

/** What answers and places this client's calls: its agents, its numbers, and what both follow. */
export function AgentsTab({ tenantId, at }: { tenantId: string; at: string }) {
  const tenant = useTenant(tenantId).data;
  const agents = useTenantAgents(tenant?.slug ?? "");
  if (!tenant) return null;
  return (
    <AgentRoster ids={agents.error ? null : agents.data?.map((agent) => agent.id)}>
    <ClientTab tenantId={tenantId} tab="Agents and numbers" at={at}>
      <section>
        <h2 className={HEADING}>Agents</h2>
        <PanelBoundary title="Agents">
          <AgentsList tenantId={tenantId} />
        </PanelBoundary>
      </section>
      <section id={ROW.numbers} className="scroll-mt-24">
        <h2 className={HEADING}>Numbers</h2>
        <PanelBoundary title="Numbers">
          <NumbersList tenantId={tenantId} />
        </PanelBoundary>
      </section>
      <ClientRows>
        <CallLinesRow tenantId={tenantId} />
        <ForwardingRow tenantId={tenantId} />
        <NotedRow tenantId={tenantId} />
        <ModelRow tenantId={tenantId} />
        <OldSetUpsRow tenantId={tenantId} slug={tenant.slug} />
      </ClientRows>
    </ClientTab>
    </AgentRoster>
  );
}

function NotedRow({ tenantId }: { tenantId: string }) {
  const fields = useAdminLeadFields(tenantId);
  const drafted = fields.data?.draft?.status === "done" && !fields.data.draft.reviewed;
  return (
    <ClientRow
      id={ROW.noted}
      title="What is noted"
      tone="task"
      icon={ListChecks}
      failed={fields.isError && !fields.data}
      value={fields.data ? notedWhere(fields.data) : null}
      chip={drafted ? "Draft waits for the owner" : undefined}
      chipTone="neutral"
      hint="What each call writes down, for every campaign and line."
    >
      <LeadDetailsScreen tenantId={tenantId} />
    </ClientRow>
  );
}

function ModelRow({ tenantId }: { tenantId: string }) {
  const defaults = useAdminLlmDefaults(tenantId);
  const data = defaults.data;
  return (
    <ClientRow
      id={ROW.model}
      title="AI model"
      tone="generate"
      icon={BrainCircuit}
      failed={defaults.isError && !data}
      value={
        data === undefined
          ? null
          : data.chosen_on === "engine"
            ? "One for every agent, set on the engine"
            : data.chosen_on === "account"
              ? data.effective_default
              : "Chosen on each agent"
      }
      hint="Which model this client's agents use."
    >
      <LlmModelScreen tenantId={tenantId} />
    </ClientRow>
  );
}

function OldSetUpsRow({ tenantId, slug }: { tenantId: string; slug: string }) {
  const agents = useTenantAgents(slug);
  return (
    <ClientRow
      id="old-set-ups"
      title="Agents set up the old way"
      tone="settings"
      icon={Archive}
      value="Check if any are left"
      info="Agents published before lines existed. A check changes nothing. Moving keeps the same numbers, and callers hear no gap."
    >
      <EngineRetirementPanel
        tenantId={tenantId}
        // A removed agent can still hold one, and is on no roster.
        nameOf={(id) => agents.data?.find((agent) => agent.id === id)?.name ?? "A removed agent"}
      />
    </ClientRow>
  );
}
