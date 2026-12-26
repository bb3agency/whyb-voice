"use client";

import { use } from "react";

import { AgentsTab } from "../agents/AgentsTab";

/** The numbers address: its row of the tab, open and in view. */
export default function TenantNumbersPage({ params }: { params: Promise<{ tenantId: string }> }) {
  const { tenantId } = use(params);
  return <AgentsTab tenantId={tenantId} at="/numbers" />;
}
