"use client";

import { use } from "react";

import { AgentsTab } from "../agents/AgentsTab";

/** The lead details address: its row of the tab, open and in view. */
export default function TenantLeadDetailsPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <AgentsTab tenantId={tenantId} at="/lead-details" />;
}
