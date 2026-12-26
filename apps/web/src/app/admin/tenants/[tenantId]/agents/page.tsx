"use client";

import { use } from "react";

import { AgentsTab } from "./AgentsTab";

/** The agents address: its row of the tab, open and in view. */
export default function TenantAgentsPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <AgentsTab tenantId={tenantId} at="/agents" />;
}
